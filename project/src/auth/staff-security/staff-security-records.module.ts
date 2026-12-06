import { Injectable, Module } from '@nestjs/common';
import { LessThan } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { AuthMfaFactorEntity } from './auth-mfa-factor.entity.js';
import { StaffAccountSecurity } from './staff-account-security.service.js';
import { StaffSessionRecords } from './staff-session-records.service.js';
import { StaffFactorEnvelopes } from './staff-factor-envelopes.js';

@Injectable()
export class StaffFactorRecords {
  // Account security or current onboarding is locked by the caller.
  async advanceAcceptedStep(
    manager: EntityManager,
    owner:
      | { userId: string; factorGeneration: string }
      | {
          onboardingId: string;
          onboardingGeneration: string;
          factorGeneration: string;
        },
    id: string,
    step: string,
  ) {
    if (
      !manager.queryRunner?.isTransactionActive ||
      !/^\d{1,19}$/.test(step) ||
      BigInt(step) > 9223372036854775807n
    )
      throw new Error('Invalid factor checkpoint write');
    const result = await manager.update(
      AuthMfaFactorEntity,
      {
        ...owner,
        id,
        status: 'userId' in owner ? 'ACTIVE' : 'VERIFIED',
        lastAcceptedStep: LessThan(step),
      },
      { lastAcceptedStep: step },
    );
    return result.affected === 1;
  }

  async revoke(manager: EntityManager, id: string): Promise<void> {
    if (!manager.queryRunner?.isTransactionActive)
      throw new Error('Factor revocation requires an active transaction');
    await manager
      .createQueryBuilder()
      .update(AuthMfaFactorEntity)
      .set({
        status: 'REVOKED',
        secretEnvelope: null,
        keyVersion: null,
        revokedAt: () =>
          'greatest(clock_timestamp(), coalesce(enrolled_at, created_at))',
      })
      .where('id = :id AND status <> :revoked', { id, revoked: 'REVOKED' })
      .execute();
  }
}

@Module({
  providers: [
    StaffAccountSecurity,
    StaffSessionRecords,
    StaffFactorRecords,
    StaffFactorEnvelopes,
  ],
  exports: [
    StaffAccountSecurity,
    StaffSessionRecords,
    StaffFactorRecords,
    StaffFactorEnvelopes,
  ],
})
export class StaffSecurityRecordsModule {}
