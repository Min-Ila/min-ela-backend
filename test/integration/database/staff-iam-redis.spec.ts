import { randomBytes, randomUUID } from 'node:crypto';
import type { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { StaffBrowserFlows } from '../../../project/src/auth/staff-browser-flows.js';
import { staffFlowCookie } from '../../../project/src/auth/staff-browser.js';
import {
  OtpService,
  type StaffContactOtp,
} from '../../../project/src/otp/otp.service.js';
import type { RedisService } from '../../../project/src/redis/redis.service.js';
import type { SmsProvider } from '../../../project/src/sms/sms-provider.interface.js';

describe.skipIf(process.env.STAFF_TEST_REDIS_PORT === undefined)(
  'Staff IAM isolated Redis',
  () => {
    let redis: Redis;
    const fixtureKey = randomBytes(32).toString('hex');
    const portalOrigin = 'https://staff.example.test';

    beforeAll(async () => {
      const port = Number(process.env.STAFF_TEST_REDIS_PORT);
      if (
        !Number.isInteger(port) ||
        port <= 1024 ||
        port > 65535 ||
        port === 6379
      )
        throw new Error('Staff tests require a dedicated loopback Redis port');
      redis = new Redis({
        host: '127.0.0.1',
        port,
        db: 15,
        password: process.env.STAFF_TEST_REDIS_PASSWORD,
        lazyConnect: true,
        maxRetriesPerRequest: 0,
        retryStrategy: () => null,
      });
      await redis.connect();
    });
    afterAll(() => {
      redis?.disconnect();
    });

    const request = (headers: Request['headers'] = {}) =>
      ({ headers, protocol: 'https', host: 'staff.example.test' }) as Request;
    const redisService = { getClient: () => redis } as unknown as RedisService;

    it('atomically rotates exactly one state and rejects callback after removal of its browser context', async () => {
      const flows = new StaffBrowserFlows(redisService, {
        portalOrigin,
        csrfKey: randomBytes(32),
      });
      const response = { set: vi.fn(), cookie: vi.fn() } as unknown as Response;
      const first = await flows.browser(request(), response, 'context');
      const key = `min-ila:staff:flow:v1:${first.state.id}`;
      try {
        const attempts = await Promise.allSettled([
          flows.change(first, {}, true),
          flows.change(first, {}, true),
        ]);
        const successes = attempts.filter(
          (outcome) => outcome.status === 'fulfilled',
        );
        expect(successes).toHaveLength(1);
        const current = successes[0].value;
        const headers = { cookie: `${staffFlowCookie}=${current.credential}` };
        await expect(
          flows.browser(request(headers), response, 'callback'),
        ).resolves.toEqual(current);
        await redis.del(key);
        await expect(
          flows.browser(request(headers), response, 'callback'),
        ).rejects.toMatchObject({ status: 401 });
      } finally {
        await redis.del(key);
      }
    });

    it('consumes exact browser-bound codes once and isolates phone proof from email proof', async () => {
      const config = {
        getOrThrow: () => fixtureKey,
      } as unknown as ConfigService;
      const sms = { sendOtp: vi.fn() } as unknown as SmsProvider;
      const email = vi.fn<(contact: string, code: string) => Promise<void>>();
      const otp = new OtpService(config, redisService, sms);
      const binding: StaffContactOtp = {
        purpose: 'EMAIL',
        onboardingId: randomUUID(),
        generation: '1',
        browserId: randomUUID(),
        contact: 'fixture@example.test',
        subject: 'auth0|staff-fixture',
        loginAttemptId: randomUUID(),
        expiresAt: Date.now() + 60_000,
      };
      await otp.sendStaffContactOtp(binding, email);
      const [, code] = email.mock.calls[0];
      await expect(
        otp.verifyStaffContactOtp(
          { ...binding, browserId: randomUUID() },
          code,
        ),
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        otp.verifyStaffContactOtp(
          { ...binding, purpose: 'PHONE', contact: '+963941234898' },
          code,
        ),
      ).rejects.toMatchObject({ status: 400 });
      const results = await Promise.allSettled([
        otp.verifyStaffContactOtp(binding, code),
        otp.verifyStaffContactOtp(binding, code),
      ]);
      expect(
        results.filter((result) => result.status === 'fulfilled'),
      ).toHaveLength(1);
    });
  },
);
