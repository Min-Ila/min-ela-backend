import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateAuthAccountSecurity1796219017819 implements MigrationInterface {
  name = 'CreateAuthAccountSecurity1796219017819';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
CREATE TABLE auth_account_security (
 user_id uuid PRIMARY KEY, security_generation bigint NOT NULL DEFAULT 1, factor_generation bigint NOT NULL DEFAULT 1,
 email_verified_at timestamptz, phone_verified_at timestamptz, mfa_enrolled_at timestamptz NOT NULL,
 provider_state varchar(16) NOT NULL DEFAULT 'UNCONFIRMED', provider_checked_at timestamptz,
 recovery_marker_id uuid UNIQUE, recovery_started_at timestamptz, recovery_expires_at timestamptz,
 updated_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT fk_auth_security_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 CONSTRAINT fk_auth_security_receipt FOREIGN KEY (recovery_marker_id) REFERENCES idempotency_keys(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 CONSTRAINT chk_auth_account_security_1 CHECK (security_generation > 0 AND factor_generation > 0),
 CONSTRAINT chk_auth_account_security_2 CHECK (provider_state IN ('UNCONFIRMED','ELIGIBLE','BLOCKED')
        AND (provider_state = 'UNCONFIRMED' OR provider_checked_at IS NOT NULL)),
 CONSTRAINT chk_auth_account_security_3 CHECK ((recovery_marker_id IS NULL AND recovery_started_at IS NULL AND recovery_expires_at IS NULL)
        OR (recovery_marker_id IS NOT NULL AND recovery_started_at IS NOT NULL AND recovery_expires_at IS NOT NULL
         AND recovery_started_at <= updated_at AND recovery_expires_at > recovery_started_at)),
 CONSTRAINT chk_auth_account_security_4 CHECK (mfa_enrolled_at <= updated_at AND (email_verified_at IS NULL OR email_verified_at <= updated_at)
        AND (phone_verified_at IS NULL OR phone_verified_at <= updated_at)
        AND (provider_checked_at IS NULL OR provider_checked_at <= updated_at))
);
CREATE FUNCTION guard_auth_security_fence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (NEW.user_id, NEW.mfa_enrolled_at) IS DISTINCT FROM (OLD.user_id, OLD.mfa_enrolled_at)
    OR NEW.security_generation < OLD.security_generation OR NEW.factor_generation < OLD.factor_generation
    OR NEW.updated_at < OLD.updated_at OR (NEW IS DISTINCT FROM OLD AND NEW.updated_at = OLD.updated_at) THEN
   RAISE EXCEPTION 'Invalid account security fence transition' USING ERRCODE = '23514';
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER guard_auth_security_fence BEFORE UPDATE ON auth_account_security
 FOR EACH ROW EXECUTE FUNCTION guard_auth_security_fence();
    `);
  }

  down(): Promise<void> {
    throw new Error('Retain durable state during containment');
  }
}
