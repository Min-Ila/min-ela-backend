import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateAuthMfaFactors1796219017821 implements MigrationInterface {
  name = 'CreateAuthMfaFactors1796219017821';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
CREATE TABLE auth_mfa_factors (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid, onboarding_id uuid, onboarding_generation bigint,
 factor_generation bigint NOT NULL, secret_envelope bytea, key_version smallint, last_accepted_step bigint,
 status varchar(16) NOT NULL DEFAULT 'PENDING', enrolled_at timestamptz, revoked_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT fk_auth_factors_security FOREIGN KEY (user_id) REFERENCES auth_account_security(user_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 CONSTRAINT fk_auth_factors_onboarding FOREIGN KEY (onboarding_id) REFERENCES staff_onboardings(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 CONSTRAINT chk_auth_mfa_factors_1 CHECK ((user_id IS NOT NULL) <> (onboarding_id IS NOT NULL)),
 CONSTRAINT chk_auth_mfa_factors_2 CHECK ((onboarding_id IS NOT NULL) = (onboarding_generation IS NOT NULL)
        AND (onboarding_generation IS NULL OR onboarding_generation > 0)
        AND factor_generation > 0 AND (last_accepted_step IS NULL OR last_accepted_step >= 0)),
 CONSTRAINT chk_auth_mfa_factors_3 CHECK (status IN ('PENDING','VERIFIED','ACTIVE','REVOKED')
        AND (status NOT IN ('PENDING','VERIFIED') OR onboarding_id IS NOT NULL)
        AND (status <> 'ACTIVE' OR user_id IS NOT NULL)
        AND ((status = 'REVOKED' AND revoked_at IS NOT NULL AND secret_envelope IS NULL AND key_version IS NULL)
             OR (status <> 'REVOKED' AND revoked_at IS NULL AND secret_envelope IS NOT NULL
                 AND octet_length(secret_envelope) > 0 AND key_version IS NOT NULL AND key_version > 0))),
 CONSTRAINT chk_auth_mfa_factors_4 CHECK ((enrolled_at IS NOT NULL) = (last_accepted_step IS NOT NULL)
        AND (status <> 'PENDING' OR enrolled_at IS NULL)
        AND (status NOT IN ('VERIFIED','ACTIVE') OR enrolled_at IS NOT NULL)
        AND (enrolled_at IS NULL OR enrolled_at >= created_at)
        AND (revoked_at IS NULL OR revoked_at >= coalesce(enrolled_at,created_at)))
);
CREATE UNIQUE INDEX uq_auth_factors_onboarding_generation ON auth_mfa_factors(onboarding_id,onboarding_generation) WHERE onboarding_id IS NOT NULL;
CREATE UNIQUE INDEX uq_auth_factors_user_generation ON auth_mfa_factors(user_id,factor_generation) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX uq_auth_factors_user_active ON auth_mfa_factors(user_id) WHERE status = 'ACTIVE';
    `);
  }

  down(): Promise<void> {
    throw new Error('Retain durable state during containment');
  }
}
