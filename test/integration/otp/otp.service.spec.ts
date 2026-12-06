import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpRateLimiter } from '../../../project/src/auth/http-rate-limiter.js';
import type { Environment } from '../../../project/src/config/env.validation.js';
import {
  OtpService,
  type ContactOtpBinding,
} from '../../../project/src/otp/otp.service.js';
import { RedisService } from '../../../project/src/redis/redis.service.js';

// Real Redis, fake SMS only. Never uses the production SMS provider.
describe('OTP integration', () => {
  let redis: RedisService;
  let service: OtpService;
  let limiter: HttpRateLimiter;
  let prefix: string;
  const subject = 'auth0|otp-test';
  const phone = '+963944123456';
  const sendOtp = vi.fn(async (_phone: string, _code: string) => ({
    messageId: 'test',
  }));

  beforeEach(async () => {
    const secret = randomBytes(32).toString('hex');
    prefix =
      'min-ela:otp:registration:v1:' +
      createHmac('sha256', Buffer.from(secret, 'hex'))
        .update(JSON.stringify(['namespace']))
        .digest('hex');
    const redisUrl = new URL(
      process.env.OTP_TEST_REDIS_URL ?? 'redis://127.0.0.1:6379/15',
    );
    if (
      redisUrl.protocol !== 'redis:' ||
      !['127.0.0.1', '[::1]'].includes(redisUrl.hostname) ||
      redisUrl.pathname !== '/15'
    ) {
      throw new Error('Tests require loopback Redis on database 15');
    }
    const environment = {
      OTP_HMAC_SECRET: secret,
      REDIS_URL: redisUrl.href,
      HTTP_RATE_LIMIT_WINDOW_SECONDS: 1,
    };
    const config = new ConfigService(environment);
    redis = new RedisService(config);
    await redis.onModuleInit();
    sendOtp.mockClear();
    service = new OtpService(config, redis, { sendOtp });
    limiter = new HttpRateLimiter(
      new ConfigService<Environment, true>(environment),
      redis,
    );
  });

  async function keys(pattern = '*'): Promise<string[]> {
    const found: string[] = [];
    let cursor = '0';
    do {
      const [next, batch] = await redis
        .getClient()
        .scan(cursor, 'MATCH', `${prefix}:${pattern}`, 'COUNT', 100);
      cursor = next;
      found.push(...batch);
    } while (cursor !== '0');
    return found;
  }

  async function remove(pattern: string) {
    const found = await keys(pattern);
    if (found.length) await redis.getClient().del(...found);
  }

  afterEach(async () => {
    if (!redis) return;
    try {
      if (redis.getClient().status === 'ready') await remove('*');
    } finally {
      redis.onModuleDestroy();
    }
  });

  function lastCode() {
    return sendOtp.mock.calls.at(-1)![1];
  }

  function wrongCode(code: string) {
    return code === '000000' ? '000001' : '000000';
  }

  function operation(
    purpose: Exclude<ContactOtpBinding['purpose'], 'EMAIL_SYNC_CURRENT'>,
  ) {
    return {
      purpose,
      userId: randomUUID(),
      operationId: randomUUID(),
      currentPhone: phone,
      newPhone: '+963955123456',
      accountRevision: '1234',
    };
  }

  it.each([900, 45])(
    'caps a social proof by verification time and token expiry (%ss token)',
    async (seconds) => {
      const binding = {
        ...operation('PHONE_CHANGE_CURRENT'),
        social: {
          tokenBinding: 'a'.repeat(64),
          tokenExpiresAt: Date.now() / 1000 + seconds,
        },
      };
      const client = redis.getClient();
      await service.send(subject, phone, binding);
      const code = lastCode();
      const [challenge] = await keys('challenge:*');
      expect(await client.pttl(challenge)).toBeGreaterThan(298_000);
      expect(await client.pttl(challenge)).toBeLessThanOrEqual(300_000);
      const otherToken = {
        ...binding,
        social: { ...binding.social, tokenBinding: 'b'.repeat(64) },
      };
      await expect(
        service.verify(subject, phone, code, otherToken),
      ).rejects.toMatchObject({
        code: 'INVALID_OR_EXPIRED_OTP',
      });
      await service.verify(subject, phone, code, binding);
      const [proof] = await keys('proof:*');
      const ceiling = Math.min(600, seconds) * 1000;
      expect(await client.pttl(proof)).toBeGreaterThan(ceiling - 2000);
      expect(await client.pttl(proof)).toBeLessThanOrEqual(ceiling);
      await client.del(proof);
      await expect(
        service.claim(subject, phone, randomUUID(), binding),
      ).rejects.toMatchObject({
        code: 'PHONE_VERIFICATION_REQUIRED',
      });
    },
  );

  it('isolates email proofs and retries the original verification without issuing or extending proof', async () => {
    const phoneChange = operation('PHONE_CHANGE_CURRENT');
    const { userId, operationId, currentPhone, accountRevision } = phoneChange;
    const social = {
      tokenBinding: 'a'.repeat(64),
      tokenExpiresAt: Date.now() / 1000 + 900,
    };
    const email = {
      purpose: 'EMAIL_SYNC_CURRENT',
      userId,
      operationId,
      currentPhone,
      accountRevision,
      social,
      targetEmail: 'new@example.invalid',
    } as const;
    await service.send(subject, phone, email);
    const code = lastCode();
    for (const binding of [
      { ...email, targetEmail: 'other@example.invalid' },
      { ...email, operationId: randomUUID() },
      { ...email, userId: randomUUID() },
      { ...email, accountRevision: '9999' },
      { ...phoneChange, social },
    ]) {
      await expect(
        service.verify(subject, phone, code, binding),
      ).rejects.toMatchObject({
        code: 'INVALID_OR_EXPIRED_OTP',
      });
    }
    await expect(
      service.verify('google-oauth2|other', phone, code, email),
    ).rejects.toMatchObject({
      code: 'INVALID_OR_EXPIRED_OTP',
    });
    await service.verify(subject, phone, code, email);
    expect(await keys('challenge:*')).toEqual([]);
    const client = redis.getClient();
    const [proofKey] = await keys('proof:*');
    const original = await client.get(proofKey);
    await client.pexpire(proofKey, 30_000);
    await expect(
      service.verify(subject, phone, wrongCode(code), email),
    ).rejects.toMatchObject({
      code: 'INVALID_OR_EXPIRED_OTP',
    });
    await service.verify(subject, phone, code, email);
    expect(await client.get(proofKey)).toBe(original);
    expect(await client.pttl(proofKey)).toBeLessThanOrEqual(30_000);
    const attempt = randomUUID();
    const claim = await service.claim(subject, phone, attempt, email);
    await service.finishClaim(subject, phone, attempt, claim, 'consume', email);
    await expect(
      service.verify(subject, phone, code, email),
    ).rejects.toMatchObject({
      code: 'INVALID_OR_EXPIRED_OTP',
    });
    await expect(
      service.claim(subject, phone, randomUUID(), email),
    ).rejects.toMatchObject({
      code: 'PHONE_VERIFICATION_REQUIRED',
    });
  });

  it.each([
    'PHONE_CHANGE_CURRENT',
    'PHONE_CHANGE_NEW',
    'PHONE_RECOVERY_NEW',
  ] as const)(
    'binds %s OTP and proof to purpose, account, operation and contact snapshot',
    async (purpose) => {
      const binding = operation(purpose);
      const target =
        purpose === 'PHONE_CHANGE_CURRENT'
          ? binding.currentPhone
          : binding.newPhone;
      await service.send(subject, target, binding);
      const code = lastCode();
      await expect(
        service.verifyRegistrationOtp(subject, target, code),
      ).rejects.toMatchObject({ code: 'INVALID_OR_EXPIRED_OTP' });
      const mismatches = [
        {
          ...binding,
          purpose:
            purpose === 'PHONE_CHANGE_CURRENT'
              ? 'PHONE_CHANGE_NEW'
              : 'PHONE_CHANGE_CURRENT',
        } as const,
        { ...binding, operationId: randomUUID() },
        { ...binding, userId: randomUUID() },
        { ...binding, currentPhone: '+963966123456' },
        { ...binding, newPhone: '+963977123456' },
        { ...binding, accountRevision: '1235' },
      ];
      for (const other of mismatches) {
        await expect(
          service.verify(subject, target, code, other),
        ).rejects.toMatchObject({ code: 'INVALID_OR_EXPIRED_OTP' });
      }
      await expect(
        service.verify('auth0|different', target, code, binding),
      ).rejects.toMatchObject({ code: 'INVALID_OR_EXPIRED_OTP' });
      await expect(
        service.verify(subject, '+963977123456', code, binding),
      ).rejects.toMatchObject({ code: 'INVALID_OR_EXPIRED_OTP' });
      await service.verify(subject, target, code, binding);
      for (const other of mismatches) {
        await expect(
          service.claim(subject, target, randomUUID(), other),
        ).rejects.toMatchObject({ code: 'PHONE_VERIFICATION_REQUIRED' });
      }
      await expect(
        service.claimRegistrationPhone(subject, target, randomUUID()),
      ).rejects.toMatchObject({ code: 'PHONE_VERIFICATION_REQUIRED' });
      expect(await service.hasProof(subject, target, binding)).toBe(true);
    },
  );

  it('shares resend, subject, phone, global and failed-verification budgets across purposes', async () => {
    const current = operation('PHONE_CHANGE_CURRENT');
    const candidates = await Promise.allSettled([
      service.sendRegistrationOtp(subject, phone),
      service.send(subject, phone, current),
    ]);
    expect(candidates.map(({ status }) => status).sort()).toEqual([
      'fulfilled',
      'rejected',
    ]);
    expect(sendOtp).toHaveBeenCalledTimes(1);
    await expect(
      service.send(subject, current.newPhone, {
        ...current,
        purpose: 'PHONE_CHANGE_NEW',
      }),
    ).rejects.toMatchObject({ code: 'OTP_RESEND_COOLDOWN' });
    await expect(
      service.send('auth0|different', phone, current),
    ).rejects.toMatchObject({ code: 'OTP_RESEND_COOLDOWN' });
    await remove('cooldown:*');
    const client = redis.getClient();
    const [subjectBudget] = await keys('sends:subject:*');
    const [phoneBudget] = await keys('sends:phone:*');
    const recovery = { ...current, purpose: 'PHONE_RECOVERY_NEW' } as const;
    await client.set(subjectBudget, '5', 'EX', 3600);
    await expect(
      service.send(subject, recovery.newPhone, recovery),
    ).rejects.toMatchObject({ code: 'OTP_RATE_LIMIT_EXCEEDED' });
    await client.del(subjectBudget);
    await client.set(phoneBudget, '5', 'EX', 3600);
    await expect(
      service.send('auth0|different', phone, current),
    ).rejects.toMatchObject({ code: 'OTP_RATE_LIMIT_EXCEEDED' });
    await client.del(phoneBudget);
    await client.set(`${prefix}:sends:global`, '100', 'EX', 3600);
    await expect(
      service.send('auth0|different', recovery.newPhone, recovery),
    ).rejects.toMatchObject({ code: 'OTP_RATE_LIMIT_EXCEEDED' });
    await client.del(`${prefix}:sends:global`);
    await service.send(subject, phone, current);
    const currentCode = lastCode();
    await remove('cooldown:*');
    await service.send(subject, recovery.newPhone, recovery);
    const recoveryCode = lastCode();
    for (let attempt = 0; attempt < 4; attempt++) {
      await expect(
        service.verify(subject, phone, wrongCode(currentCode), current),
      ).rejects.toMatchObject({ code: 'INVALID_OR_EXPIRED_OTP' });
    }
    await expect(
      service.verify(
        subject,
        recovery.newPhone,
        wrongCode(recoveryCode),
        recovery,
      ),
    ).rejects.toMatchObject({ code: 'OTP_RATE_LIMIT_EXCEEDED' });
    await expect(
      service.verify(subject, phone, currentCode, current),
    ).rejects.toMatchObject({ code: 'OTP_RATE_LIMIT_EXCEEDED' });
  });

  it('expires contact challenges and proofs and rejects a stale claim in a multi-proof check', async () => {
    const current = operation('PHONE_CHANGE_CURRENT');
    const next = { ...current, purpose: 'PHONE_CHANGE_NEW' } as const;
    const client = redis.getClient();
    await service.send(subject, phone, current);
    const firstCode = lastCode();
    const [challenge] = await keys('challenge:*');
    expect(await client.pttl(challenge)).toBeGreaterThan(298_000);
    expect(await client.pttl(challenge)).toBeLessThanOrEqual(300_000);
    await client.pexpire(challenge, 1);
    await vi.waitFor(
      async () => expect(await client.exists(challenge)).toBe(0),
      { interval: 5 },
    );
    await expect(
      service.verify(subject, phone, firstCode, current),
    ).rejects.toMatchObject({ code: 'INVALID_OR_EXPIRED_OTP' });
    await remove('cooldown:*');
    await service.send(subject, phone, current);
    await service.verify(subject, phone, lastCode(), current);
    const [firstProof] = await keys('proof:*');
    expect(await client.pttl(firstProof)).toBeGreaterThan(898_000);
    expect(await client.pttl(firstProof)).toBeLessThanOrEqual(900_000);
    await remove('cooldown:*');
    await service.send(subject, next.newPhone, next);
    await service.verify(subject, next.newPhone, lastCode(), next);
    const attemptId = randomUUID();
    const claims = [
      {
        binding: current,
        phone,
        claim: await service.claim(subject, phone, attemptId, current),
      },
      {
        binding: next,
        phone: next.newPhone,
        claim: await service.claim(subject, next.newPhone, attemptId, next),
      },
    ];
    await service.assertClaims(subject, attemptId, claims);
    await client.pexpire(firstProof, 1);
    await vi.waitFor(
      async () => expect(await client.exists(firstProof)).toBe(0),
      { interval: 5 },
    );
    await expect(
      service.assertClaims(subject, attemptId, claims),
    ).rejects.toMatchObject({ code: 'PHONE_VERIFICATION_REQUIRED' });
    expect(
      await service.finishClaim(
        subject,
        phone,
        attemptId,
        claims[0].claim,
        'release',
        current,
      ),
    ).toBe(false);
    expect(
      await service.finishClaim(
        subject,
        next.newPhone,
        attemptId,
        claims[1].claim,
        'release',
        next,
      ),
    ).toBe(true);
  });

  it('normalizes, hashes, expires, verifies once and binds proof to identity and phone', async () => {
    await service.sendRegistrationOtp(subject, '0944 123 456');
    const code = lastCode();
    expect(sendOtp).toHaveBeenCalledWith(
      phone,
      expect.stringMatching(/^\d{6}$/),
    );
    const [challenge] = await keys('challenge:*');
    const stored = await redis.getClient().hgetall(challenge);
    expect(stored.digest).toMatch(/^[a-f0-9]{64}$/);
    expect(stored.digest).not.toBe(code);
    expect(stored.phone).not.toBe(phone);
    const ttl = await redis.getClient().ttl(challenge);
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(300);
    await expect(
      service.verifyRegistrationOtp('auth0|other', phone, code),
    ).rejects.toMatchObject({ code: 'INVALID_OR_EXPIRED_OTP' });
    await expect(
      service.verifyRegistrationOtp(subject, '+963955123456', code),
    ).rejects.toMatchObject({ code: 'INVALID_OR_EXPIRED_OTP' });
    const results = await Promise.allSettled([
      service.verifyRegistrationOtp(subject, phone, code),
      service.verifyRegistrationOtp(subject, phone, code),
    ]);
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(await service.hasVerifiedRegistrationPhone(subject, phone)).toBe(
      true,
    );
    expect(
      await service.hasVerifiedRegistrationPhone('auth0|other', phone),
    ).toBe(false);
    expect(
      await service.hasVerifiedRegistrationPhone(subject, '+963955123456'),
    ).toBe(false);
    expect(await service.sendRegistrationOtp(subject, phone)).toEqual({
      status: 'already_verified',
    });
    expect(sendOtp).toHaveBeenCalledTimes(1);
    await remove('proof:*');
    expect(await service.hasVerifiedRegistrationPhone(subject, phone)).toBe(
      false,
    );
  });

  it('allows a single attempt to claim a proof and consumes it atomically', async () => {
    await service.sendRegistrationOtp(subject, phone);
    await service.verifyRegistrationOtp(subject, phone, lastCode());
    const sameAttempt = randomUUID();
    const otherAttempt = randomUUID();
    const first = service.claimRegistrationPhone(subject, phone, sameAttempt);
    const second = service.claimRegistrationPhone(subject, phone, otherAttempt);
    const [claimed, busy] = await Promise.allSettled([first, second]);
    expect(claimed.status).toBe('fulfilled');
    expect(busy).toMatchObject({
      status: 'rejected',
      reason: { code: 'PHONE_VERIFICATION_IN_USE' },
    });
    const claim = await first;
    await expect(
      service.claimRegistrationPhone(subject, '0944123456', sameAttempt),
    ).resolves.toEqual(claim);
    await expect(
      service.claimRegistrationPhone('auth0|other', phone, sameAttempt),
    ).rejects.toMatchObject({
      code: 'PHONE_VERIFICATION_REQUIRED',
    });
    await expect(
      service.claimRegistrationPhone(subject, '+963955123456', sameAttempt),
    ).rejects.toMatchObject({
      code: 'PHONE_VERIFICATION_REQUIRED',
    });
    await remove('cooldown:*');
    await expect(
      service.sendRegistrationOtp(subject, '+963955123456'),
    ).rejects.toMatchObject({
      code: 'OTP_RESEND_COOLDOWN',
    });
    await expect(
      service.finishRegistrationPhoneClaim(
        subject,
        phone,
        sameAttempt,
        claim,
        'consume',
      ),
    ).resolves.toBe(true);
    await expect(
      service.finishRegistrationPhoneClaim(
        subject,
        phone,
        sameAttempt,
        claim,
        'consume',
      ),
    ).resolves.toBe(false);
    await expect(
      service.claimRegistrationPhone(subject, phone, otherAttempt),
    ).rejects.toMatchObject({
      code: 'PHONE_VERIFICATION_REQUIRED',
    });
  });

  it('makes a proof available after rollback or lease expiry and rejects stale cleanup', async () => {
    await service.sendRegistrationOtp(subject, phone);
    await service.verifyRegistrationOtp(subject, phone, lastCode());
    const attempt = randomUUID();
    const initial = await service.claimRegistrationPhone(
      subject,
      phone,
      attempt,
    );
    await expect(
      service.finishRegistrationPhoneClaim(
        subject,
        phone,
        attempt,
        initial,
        'release',
      ),
    ).resolves.toBe(true);
    const retried = await service.claimRegistrationPhone(
      subject,
      phone,
      attempt,
    );
    expect(retried.proofId).toBe(initial.proofId);
    expect(retried.token).not.toBe(initial.token);
    await expect(
      service.finishRegistrationPhoneClaim(
        subject,
        phone,
        attempt,
        initial,
        'consume',
      ),
    ).resolves.toBe(false);

    const [claimKey] = await keys('claim:*');
    const [proofKey] = await keys('proof:*');
    await redis.getClient().pexpire(claimKey, 0);
    const anotherAttempt = randomUUID();
    const reclaimed = await service.claimRegistrationPhone(
      subject,
      phone,
      anotherAttempt,
    );
    expect(reclaimed.proofId).toBe(initial.proofId);
    await expect(
      service.finishRegistrationPhoneClaim(
        subject,
        phone,
        attempt,
        retried,
        'consume',
      ),
    ).resolves.toBe(false);

    await redis.getClient().pexpire(proofKey, 0);
    await expect(
      service.claimRegistrationPhone(subject, phone, anotherAttempt),
    ).rejects.toMatchObject({
      code: 'PHONE_VERIFICATION_REQUIRED',
    });
    await expect(
      service.finishRegistrationPhoneClaim(
        subject,
        phone,
        anotherAttempt,
        reclaimed,
        'consume',
      ),
    ).resolves.toBe(false);
  });

  it('preserves the original TTL when claiming a proof created by older code', async () => {
    await service.sendRegistrationOtp(subject, phone);
    await service.verifyRegistrationOtp(subject, phone, lastCode());
    const [proofKey] = await keys('proof:*');
    const value = await redis.getClient().get(proofKey);
    await redis.getClient().set(proofKey, value!.slice(0, 64), 'PX', 10_000);
    const attempt = randomUUID();
    const claim = await service.claimRegistrationPhone(subject, phone, attempt);
    const ttl = await redis.getClient().pttl(proofKey);
    const [claimKey] = await keys('claim:*');
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(10_000);
    expect(await redis.getClient().pttl(claimKey)).toBeLessThanOrEqual(10_000);
    await expect(
      service.finishRegistrationPhoneClaim(
        subject,
        phone,
        attempt,
        claim,
        'consume',
      ),
    ).resolves.toBe(true);
  });

  it('enforces Redis HTTP quotas atomically and supplies a bounded retry delay', async () => {
    const response = { setHeader: vi.fn() };
    const res = response as unknown as Response;
    const ip = { ip: '192.0.2.1' } as Request;
    const network = await Promise.allSettled(
      Array.from({ length: 20 }, () =>
        limiter.checkNetwork('otp-send', ip, res),
      ),
    );
    expect(network.filter(({ status }) => status === 'fulfilled')).toHaveLength(
      15,
    );
    expect(network.filter(({ status }) => status === 'rejected')).toHaveLength(
      5,
    );
    expect(response.setHeader).toHaveBeenCalledWith('Retry-After', 1);

    const identity = await Promise.allSettled(
      Array.from({ length: 10 }, () =>
        limiter.checkIdentity('otp-send', subject, res),
      ),
    );
    expect(
      identity.filter(({ status }) => status === 'fulfilled'),
    ).toHaveLength(8);
    await expect(
      limiter.checkIdentity('otp-send', subject, res),
    ).rejects.toMatchObject({ status: 429 });
    await expect(
      limiter.checkIdentity('otp-verify', subject, res),
    ).resolves.toBeUndefined();
    await expect
      .poll(
        async () => {
          try {
            await limiter.checkIdentity('otp-send', subject, res);
            return true;
          } catch {
            return false;
          }
        },
        { timeout: 3000 },
      )
      .toBe(true);
  });

  it('allows only one concurrent send and applies cooldown across identities', async () => {
    const results = await Promise.allSettled([
      service.sendRegistrationOtp(subject, phone),
      service.sendRegistrationOtp('auth0|other', '0944123456'),
    ]);
    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    expect(sendOtp).toHaveBeenCalledTimes(1);
  });

  it('does not reset failed attempts when a code is resent', async () => {
    await service.sendRegistrationOtp(subject, phone);
    for (let i = 0; i < 4; i++) {
      await expect(
        service.verifyRegistrationOtp(subject, phone, wrongCode(lastCode())),
      ).rejects.toMatchObject({ code: 'INVALID_OR_EXPIRED_OTP' });
    }
    await remove('cooldown:*'); // simulate elapsed cooldown without sleeping
    await service.sendRegistrationOtp(subject, phone);
    await expect(
      service.verifyRegistrationOtp(subject, phone, wrongCode(lastCode())),
    ).rejects.toMatchObject({ code: 'OTP_RATE_LIMIT_EXCEEDED' });
    await expect(
      service.verifyRegistrationOtp(subject, phone, lastCode()),
    ).rejects.toMatchObject({ code: 'OTP_RATE_LIMIT_EXCEEDED' });
    await remove('cooldown:*');
    await expect(
      service.sendRegistrationOtp(subject, '+963955123456'),
    ).rejects.toMatchObject({ code: 'OTP_RATE_LIMIT_EXCEEDED' });
    expect(sendOtp).toHaveBeenCalledTimes(2);
  });

  it('enforces the hourly send quota even after cooldown expires', async () => {
    for (let i = 0; i < 5; i++) {
      await service.sendRegistrationOtp(subject, phone);
      await remove('cooldown:*');
    }
    await expect(
      service.sendRegistrationOtp(subject, phone),
    ).rejects.toMatchObject({ code: 'OTP_RATE_LIMIT_EXCEEDED' });
    expect(sendOtp).toHaveBeenCalledTimes(5);
  });

  it('rejects expired challenges', async () => {
    await service.sendRegistrationOtp(subject, phone);
    const [challenge] = await keys('challenge:*');
    await redis.getClient().pexpire(challenge, 0);
    await expect(
      service.verifyRegistrationOtp(subject, phone, lastCode()),
    ).rejects.toMatchObject({ code: 'INVALID_OR_EXPIRED_OTP' });
    expect(await service.hasVerifiedRegistrationPhone(subject, phone)).toBe(
      false,
    );
  });

  it('keeps cooldown and the challenge on ambiguous provider failure without retrying', async () => {
    sendOtp.mockRejectedValueOnce(new Error('simulated timeout'));
    await expect(
      service.sendRegistrationOtp(subject, phone),
    ).rejects.toMatchObject({ code: 'OTP_SERVICE_UNAVAILABLE' });
    await expect(
      service.sendRegistrationOtp(subject, phone),
    ).rejects.toMatchObject({ code: 'OTP_RESEND_COOLDOWN' });
    expect(sendOtp).toHaveBeenCalledTimes(1);
    // A code might have arrived even though the provider response was lost.
    await service.verifyRegistrationOtp(subject, phone, lastCode());
    expect(await service.hasVerifiedRegistrationPhone(subject, phone)).toBe(
      true,
    );
  });

  it('fails closed when Redis is unavailable, without sending SMS', async () => {
    const client = redis.getClient();

    await new Promise<void>((resolve) => {
      client.once('end', () => resolve());
      client.disconnect();
    });

    await expect(
      service.sendRegistrationOtp(subject, phone),
    ).rejects.toMatchObject({
      code: 'OTP_SERVICE_UNAVAILABLE',
    });

    expect(sendOtp).not.toHaveBeenCalled();
    await expect(
      service.claimRegistrationPhone(subject, phone, randomUUID()),
    ).rejects.toMatchObject({ status: 503, code: 'OTP_SERVICE_UNAVAILABLE' });
    await expect(
      limiter.checkIdentity('registration', subject, {} as Response),
    ).rejects.toMatchObject({
      status: 503,
      code: 'RATE_LIMIT_SERVICE_UNAVAILABLE',
    });
  });
});
