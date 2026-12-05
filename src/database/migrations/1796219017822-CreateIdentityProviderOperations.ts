import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateIdentityProviderOperations1796219017822 implements MigrationInterface {
  name = 'CreateIdentityProviderOperations1796219017822';

  async up(queryRunner: QueryRunner): Promise<void> {
    // SCHEMA-R01 adopts all 14 fields enumerated in Phase 8.
    await queryRunner.query(`
CREATE TABLE identity_provider_operations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), onboarding_id uuid, user_id uuid, kind varchar(40) NOT NULL,
 generation bigint NOT NULL, status varchar(16) NOT NULL DEFAULT 'PENDING', provider_correlation varchar(200),
 attempt_count integer NOT NULL DEFAULT 0, next_attempt_at timestamptz, lease_token uuid, lease_expires_at timestamptz,
 outcome_code varchar(50), created_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz,
 CONSTRAINT fk_provider_operations_onboarding FOREIGN KEY (onboarding_id) REFERENCES staff_onboardings(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 CONSTRAINT fk_provider_operations_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 CONSTRAINT chk_identity_provider_operations_1 CHECK ((onboarding_id IS NOT NULL AND user_id IS NULL AND kind IN ('PROVISION_STAFF','SEND_INVITATION','RECONCILE_CANCELLATION'))
        OR (user_id IS NOT NULL AND onboarding_id IS NULL AND kind IN ('BLOCK_ACCOUNT','UNBLOCK_STAFF','REVOKE_PROVIDER_GRANTS'))),
 CONSTRAINT chk_identity_provider_operations_2 CHECK (generation > 0 AND attempt_count BETWEEN 0 AND 5),
 CONSTRAINT chk_identity_provider_operations_3 CHECK (provider_correlation IS NULL OR btrim(provider_correlation) <> ''),
 CONSTRAINT chk_identity_provider_operations_4 CHECK (status IN ('PENDING','RUNNING','SUCCEEDED','SUPERSEDED','REVIEW')
        AND (status = 'PENDING') = (next_attempt_at IS NOT NULL)
        AND (status = 'RUNNING') = (lease_token IS NOT NULL)
        AND (status = 'RUNNING') = (lease_expires_at IS NOT NULL)
        AND (status <> 'RUNNING' OR attempt_count > 0)
        AND (status <> 'PENDING' OR attempt_count < 5)
        AND (status IN ('SUCCEEDED','SUPERSEDED','REVIEW')) = (finished_at IS NOT NULL)
        AND (status IN ('SUCCEEDED','SUPERSEDED','REVIEW')) = (outcome_code IS NOT NULL)
        AND (outcome_code IS NULL OR outcome_code IN
              ('CONFIRMED','STALE_INTENT','AMBIGUOUS','ATTEMPTS_EXHAUSTED','LEASE_EXPIRED','UNSAFE_PREDECESSOR'))
        AND (status <> 'SUCCEEDED' OR outcome_code = 'CONFIRMED')
        AND (status <> 'SUPERSEDED' OR outcome_code = 'STALE_INTENT')
        AND (status <> 'REVIEW' OR outcome_code IN ('AMBIGUOUS','ATTEMPTS_EXHAUSTED','LEASE_EXPIRED','UNSAFE_PREDECESSOR'))
        AND (finished_at IS NULL OR finished_at >= created_at))
);
CREATE UNIQUE INDEX uq_provider_operations_onboarding_intent ON identity_provider_operations(onboarding_id,kind,generation) WHERE onboarding_id IS NOT NULL;
CREATE UNIQUE INDEX uq_provider_operations_user_intent ON identity_provider_operations(user_id,kind,generation) WHERE user_id IS NOT NULL;
CREATE UNIQUE INDEX uq_provider_operations_onboarding_running ON identity_provider_operations(onboarding_id) WHERE status = 'RUNNING' AND onboarding_id IS NOT NULL;
CREATE UNIQUE INDEX uq_provider_operations_user_running ON identity_provider_operations(user_id) WHERE status = 'RUNNING' AND user_id IS NOT NULL;
CREATE INDEX idx_provider_operations_due ON identity_provider_operations(next_attempt_at,id) WHERE status = 'PENDING';
CREATE INDEX idx_provider_operations_expired ON identity_provider_operations(lease_expires_at,id) WHERE status = 'RUNNING';
CREATE FUNCTION guard_provider_operation_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (NEW.id, NEW.onboarding_id, NEW.user_id, NEW.kind, NEW.generation, NEW.created_at) IS DISTINCT FROM
    (OLD.id, OLD.onboarding_id, OLD.user_id, OLD.kind, OLD.generation, OLD.created_at)
    OR NEW.attempt_count < OLD.attempt_count
    OR (OLD.status IN ('SUCCEEDED','SUPERSEDED','REVIEW') AND NEW IS DISTINCT FROM OLD)
    OR (OLD.status = 'PENDING' AND NEW.status NOT IN ('PENDING','RUNNING','SUPERSEDED','REVIEW'))
    OR (OLD.status = 'RUNNING' AND NEW.status = 'RUNNING' AND NEW IS DISTINCT FROM OLD) THEN
   RAISE EXCEPTION 'Invalid provider operation transition' USING ERRCODE = '23514';
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER guard_provider_operation_identity BEFORE UPDATE ON identity_provider_operations
 FOR EACH ROW EXECUTE FUNCTION guard_provider_operation_identity();
    `);
  }

  down(): Promise<void> {
    throw new Error('Retain durable state during containment');
  }
}
