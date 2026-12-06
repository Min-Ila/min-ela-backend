import { randomBytes, randomUUID } from 'node:crypto';
import type { EntityManager } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';

import { IdempotencyService } from '../../../project/src/idempotency/idempotency.service.js';
import { InternalStaffReceipts } from '../../../project/src/idempotency/internal-staff-receipts.js';
import { StaffFactorEnvelopes } from '../../../project/src/auth/staff-security/staff-factor-envelopes.js';
import {
  matchesSessionDigest,
  sessionIsLive,
  staffSessionDigest,
} from '../../../project/src/auth/staff-security/staff-session-records.service.js';
import type { AuthSessionEntity } from '../../../project/src/auth/staff-security/auth-session.entity.js';
import type { AuthAccountSecurityEntity } from '../../../project/src/auth/staff-security/auth-account-security.entity.js';

describe('Staff security persistence boundaries', () => {
  it('binds MFA envelopes to exact owner type, entity identity and lossless generation', () => {
    const key = randomBytes(32);
    const envelopes = new StaffFactorEnvelopes({
      current: () => ({ version: 2, key }),
      find: (number) => (number === 2 ? key : undefined),
    });
    const binding = {
      owner: 'onboarding',
      onboardingId: randomUUID(),
      onboardingGeneration: '1',
      factorId: randomUUID(),
      factorGeneration: '9007199254740993',
    } as const;
    const secret = randomBytes(20);
    const { secretEnvelope, keyVersion } = envelopes.encrypt(binding, secret);
    expect(secretEnvelope.includes(secret)).toBe(false);
    expect(envelopes.decrypt(binding, keyVersion, secretEnvelope)).toEqual(
      secret,
    );
    expect(() =>
      envelopes.decrypt(
        { ...binding, factorGeneration: '9007199254740992' },
        2,
        secretEnvelope,
      ),
    ).toThrow('Invalid MFA envelope');
    expect(() =>
      envelopes.decrypt(
        { ...binding, owner: 'user', userId: randomUUID() },
        2,
        secretEnvelope,
      ),
    ).toThrow('Invalid MFA envelope');
    expect(() =>
      new StaffFactorEnvelopes().decrypt(binding, 2, secretEnvelope),
    ).toThrow('Staff MFA key is unavailable');
  });

  it('derives a selector-bound digest and checks the earliest deadline, generations and recovery hold', () => {
    const userId = randomUUID();
    const selector = randomUUID();
    const secret = randomBytes(32);
    const digest = staffSessionDigest(selector, secret);
    expect(
      matchesSessionDigest(
        digest,
        staffSessionDigest(selector.toUpperCase(), secret),
      ),
    ).toBe(true);
    expect(
      matchesSessionDigest(digest, staffSessionDigest(randomUUID(), secret)),
    ).toBe(false);
    expect(matchesSessionDigest(digest, Buffer.from('short'))).toBe(false);
    const start = Date.parse('2026-01-01T00:00:00Z');
    const session = {
      userId,
      securityGeneration: '1',
      factorGeneration: '2',
      revokedAt: null,
      lastActivityAt: new Date(start),
      expiresAt: new Date(start + 60 * 60_000),
      assuranceExpiresAt: new Date(start + 45 * 60_000),
    } as AuthSessionEntity;
    const security = {
      userId,
      securityGeneration: '1',
      factorGeneration: '2',
      recoveryMarkerId: null,
      providerState: 'ELIGIBLE',
    } as AuthAccountSecurityEntity;
    expect(
      sessionIsLive(session, security, new Date(start + 30 * 60_000 - 1)),
    ).toBe(true);
    expect(
      sessionIsLive(session, security, new Date(start + 30 * 60_000)),
    ).toBe(false);
    expect(
      sessionIsLive(
        session,
        { ...security, factorGeneration: '3' },
        new Date(start),
      ),
    ).toBe(false);
    expect(
      sessionIsLive(
        session,
        { ...security, recoveryMarkerId: randomUUID() },
        new Date(start),
      ),
    ).toBe(false);
  });

  it('consumes a recovery receipt once and checks its fingerprint on readback outside public replay', async () => {
    const receipt = new InternalStaffReceipts();
    const actor = randomUUID();
    const id = randomUUID();
    const intent = {
      kind: 'recovery',
      issuer: 'fixture-issuer',
      authorizationId: 'approval-1',
      userId: actor,
      fingerprint: 'a'.repeat(64),
    } as const;
    const query = vi
      .fn()
      .mockResolvedValueOnce([{ id }])
      .mockResolvedValueOnce([]);
    const findOneBy = vi.fn().mockResolvedValue({
      id,
      responseBody: null,
      userId: actor,
      requestHash: intent.fingerprint,
    });
    const manager = {
      query,
      findOneBy,
      queryRunner: { isTransactionActive: true },
    } as unknown as EntityManager;
    await expect(receipt.consume(manager, intent)).resolves.toBe(id);
    expect(query.mock.calls[0][1]).toEqual([
      'system:staff-receipts',
      'internal.staff.recovery',
      expect.stringMatching(/^[a-f0-9]{64}$/),
      intent.fingerprint,
      actor,
      null,
      'infinity',
    ]);
    await expect(receipt.consume(manager, intent)).rejects.toMatchObject({
      status: 409,
    });
    await expect(receipt.readCommitted(manager, intent)).resolves.toEqual({
      id,
    });
    await expect(
      receipt.readCommitted(manager, {
        ...intent,
        fingerprint: 'b'.repeat(64),
      }),
    ).rejects.toMatchObject({ status: 409 });
    expect(() =>
      new IdempotencyService().response({
        scope: 'internal.staff.recovery',
      } as never),
    ).toThrow('Internal receipts');
  });
});
