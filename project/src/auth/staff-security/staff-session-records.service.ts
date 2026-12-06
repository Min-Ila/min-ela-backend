import { createHash, timingSafeEqual } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { AuthSessionEntity } from './auth-session.entity.js';
import type { AuthAccountSecurityEntity } from './auth-account-security.entity.js';

const HALF_HOUR_MS = 30 * 60 * 1000;
export const sessionRevocationReasons = [
  'LOGOUT',
  'SECURITY_RISK',
  'POLICY_VIOLATION',
  'EMPLOYMENT_ENDED',
  'ROLE_CHANGE',
  'ASSIGNMENT_CHANGE',
  'PROVIDER_DRIFT',
  'EMERGENCY_RECOVERY',
  'FACTOR_REPLACED',
  'ACCOUNT_CHANGED',
] as const;
type RevokeReason = (typeof sessionRevocationReasons)[number];

export function staffSessionDigest(sessionId: string, secret: Buffer): Buffer {
  if (
    secret.length !== 32 ||
    !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(sessionId)
  )
    throw new Error('Invalid Staff session credential shape');
  return createHash('sha256')
    .update('min-ila.staff-session.v1\0')
    .update(sessionId.toLowerCase())
    .update('\0')
    .update(secret)
    .digest();
}

export function matchesSessionDigest(
  candidate: Buffer,
  stored: Buffer,
): boolean {
  return (
    candidate.length === 32 &&
    stored.length === 32 &&
    timingSafeEqual(candidate, stored)
  );
}

export function sessionIsLive(
  session: AuthSessionEntity,
  security: AuthAccountSecurityEntity,
  now: Date,
) {
  return (
    session.userId === security.userId &&
    session.securityGeneration === security.securityGeneration &&
    session.factorGeneration === security.factorGeneration &&
    security.recoveryMarkerId === null &&
    security.providerState === 'ELIGIBLE' &&
    session.revokedAt === null &&
    now >= session.lastActivityAt &&
    now.getTime() <
      Math.min(
        session.expiresAt.getTime(),
        session.assuranceExpiresAt.getTime(),
        session.lastActivityAt.getTime() + HALF_HOUR_MS,
      )
  );
}

@Injectable()
export class StaffSessionRecords {
  // The caller has locked the owning account, security and factor in that order.
  lock(manager: EntityManager, id: string, userId: string) {
    return manager.findOne(AuthSessionEntity, {
      where: { id, userId },
      lock: { mode: 'pessimistic_write' },
    });
  }

  async persist(
    manager: EntityManager,
    session: Pick<
      AuthSessionEntity,
      | 'id'
      | 'userId'
      | 'securityGeneration'
      | 'factorGeneration'
      | 'providerClientId'
      | 'providerConnection'
      | 'admittedAt'
      | 'assuredAt'
      | 'assuranceExpiresAt'
      | 'expiresAt'
    >,
    secret: Buffer,
  ) {
    this.requireTransaction(manager);
    await manager.insert(AuthSessionEntity, {
      ...session,
      tokenHash: staffSessionDigest(session.id, secret),
      lastActivityAt: session.admittedAt,
    });
  }

  async recordActivity(
    manager: EntityManager,
    locked: AuthSessionEntity,
    security: AuthAccountSecurityEntity,
  ) {
    this.requireTransaction(manager);
    const [sample]: { now: Date }[] = await manager.query(
      'SELECT clock_timestamp() AS now',
    );
    if (!sessionIsLive(locked, security, sample.now)) return false;
    const result = await manager.update(AuthSessionEntity, locked.id, {
      lastActivityAt: sample.now,
    });
    return result.affected === 1;
  }

  async revoke(
    manager: EntityManager,
    userId: string,
    reason: RevokeReason,
    sessionId?: string,
  ) {
    this.requireTransaction(manager);
    // Lock by UUID before updating so this composes with individual session operations.
    const ids: { id: string }[] = await manager.query(
      `SELECT id FROM auth_sessions WHERE user_id = $1 AND revoked_at IS NULL
       AND ($2::uuid IS NULL OR id = $2) ORDER BY id FOR UPDATE`,
      [userId, sessionId ?? null],
    );
    for (const { id } of ids) {
      await manager.update(AuthSessionEntity, id, {
        revokedAt: () => 'greatest(clock_timestamp(), admitted_at)',
        revokeReasonCode: reason,
      });
    }
    return ids.length;
  }

  private requireTransaction(manager: EntityManager) {
    if (!manager.queryRunner?.isTransactionActive)
      throw new Error('Session persistence requires an active transaction');
  }
}
