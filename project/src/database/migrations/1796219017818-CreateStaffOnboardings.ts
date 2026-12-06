import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateStaffOnboardings1796219017818 implements MigrationInterface {
  name = 'CreateStaffOnboardings1796219017818';

  async up(queryRunner: QueryRunner): Promise<void> {
    // SCHEMA-R01 adopts all 25 fields enumerated in Phase 8.
    await queryRunner.query(`
CREATE TABLE staff_onboardings (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 kind varchar(16) NOT NULL,
 state varchar(16) NOT NULL DEFAULT 'OPEN',
 generation bigint NOT NULL DEFAULT 1,
 target_email varchar(254), target_phone varchar(16), intended_role_id integer NOT NULL,
 warehouse_id uuid, issued_by_user_id uuid, bootstrap_operator_ref varchar(200),
 issued_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
 verifier_digest bytea, verifier_key_version smallint, accepted_at timestamptz,
 provider_subject varchar(255), provider_client_id varchar(255), provider_connection varchar(255),
 email_verified_at timestamptz, phone_verified_at timestamptz,
 activated_user_id uuid UNIQUE, activated_at timestamptz, revoked_at timestamptz,
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 CONSTRAINT fk_staff_onboardings_role FOREIGN KEY (intended_role_id) REFERENCES roles(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 CONSTRAINT fk_staff_onboardings_warehouse FOREIGN KEY (warehouse_id) REFERENCES warehouses(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 CONSTRAINT fk_staff_onboardings_issuer FOREIGN KEY (issued_by_user_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 CONSTRAINT fk_staff_onboardings_activated FOREIGN KEY (activated_user_id) REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 CONSTRAINT chk_staff_onboardings_1 CHECK (state IN ('OPEN','REVOKED','ACTIVATED') AND generation > 0),
 CONSTRAINT chk_staff_onboardings_2 CHECK ((kind = 'BOOTSTRAP' AND issued_by_user_id IS NULL AND warehouse_id IS NULL
          AND bootstrap_operator_ref IS NOT NULL AND btrim(bootstrap_operator_ref) <> '')
        OR (kind = 'INVITATION' AND issued_by_user_id IS NOT NULL AND bootstrap_operator_ref IS NULL)),
 CONSTRAINT chk_staff_onboardings_3 CHECK ((provider_subject IS NULL AND provider_client_id IS NULL AND provider_connection IS NULL)
        OR (provider_subject IS NOT NULL AND btrim(provider_subject) <> ''
         AND provider_client_id IS NOT NULL AND btrim(provider_client_id) <> ''
         AND provider_connection IS NOT NULL AND btrim(provider_connection) <> '')),
 CONSTRAINT chk_staff_onboardings_4 CHECK ((state = 'OPEN' AND target_email IS NOT NULL AND target_email = lower(btrim(target_email))
         AND target_email ~ '^[^[:space:]@]+@[^[:space:]@]+$'
         AND target_phone IS NOT NULL AND target_phone ~ '^[+][1-9][0-9]{1,14}$')
        OR (state <> 'OPEN' AND target_email IS NULL AND target_phone IS NULL
         AND provider_subject IS NULL AND email_verified_at IS NULL AND phone_verified_at IS NULL)),
 CONSTRAINT chk_staff_onboardings_5 CHECK ((state = 'OPEN' AND accepted_at IS NULL AND verifier_digest IS NOT NULL
         AND octet_length(verifier_digest) = 32 AND verifier_key_version IS NOT NULL AND verifier_key_version > 0)
        OR ((state <> 'OPEN' OR accepted_at IS NOT NULL) AND verifier_digest IS NULL AND verifier_key_version IS NULL)),
 CONSTRAINT chk_staff_onboardings_6 CHECK (expires_at > issued_at AND issued_at >= created_at AND updated_at >= issued_at),
 CONSTRAINT chk_staff_onboardings_7 CHECK (accepted_at IS NULL OR (accepted_at >= issued_at AND accepted_at < expires_at AND accepted_at <= updated_at)),
 CONSTRAINT chk_staff_onboardings_8 CHECK (email_verified_at IS NULL OR (accepted_at IS NOT NULL AND provider_subject IS NOT NULL
        AND email_verified_at >= accepted_at AND email_verified_at < expires_at AND email_verified_at <= updated_at)),
 CONSTRAINT chk_staff_onboardings_9 CHECK (phone_verified_at IS NULL OR (accepted_at IS NOT NULL AND provider_subject IS NOT NULL
        AND phone_verified_at >= accepted_at AND phone_verified_at < expires_at AND phone_verified_at <= updated_at)),
 CONSTRAINT chk_staff_onboardings_10 CHECK ((state = 'ACTIVATED') = (activated_at IS NOT NULL)
        AND (state = 'ACTIVATED') = (activated_user_id IS NOT NULL)
        AND (state = 'REVOKED') = (revoked_at IS NOT NULL)),
 CONSTRAINT chk_staff_onboardings_11 CHECK (activated_at IS NULL OR (accepted_at IS NOT NULL AND activated_at >= accepted_at
        AND activated_at < expires_at AND activated_at <= updated_at)),
 CONSTRAINT chk_staff_onboardings_12 CHECK (revoked_at IS NULL OR (revoked_at >= coalesce(accepted_at, issued_at) AND revoked_at <= updated_at))
);
CREATE UNIQUE INDEX uq_staff_onboardings_bootstrap ON staff_onboardings(kind) WHERE kind = 'BOOTSTRAP';
CREATE UNIQUE INDEX uq_staff_onboardings_email ON staff_onboardings(target_email) WHERE state = 'OPEN' AND target_email IS NOT NULL;
CREATE UNIQUE INDEX uq_staff_onboardings_phone ON staff_onboardings(target_phone) WHERE state = 'OPEN' AND target_phone IS NOT NULL;
CREATE UNIQUE INDEX uq_staff_onboardings_subject ON staff_onboardings(provider_subject) WHERE state = 'OPEN' AND provider_subject IS NOT NULL;
CREATE INDEX idx_staff_onboardings_expiry ON staff_onboardings(expires_at,id) WHERE state = 'OPEN';
CREATE FUNCTION guard_staff_onboarding_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP = 'DELETE' THEN
   IF OLD.kind = 'BOOTSTRAP' THEN
     RAISE EXCEPTION 'Bootstrap reservation is permanent' USING ERRCODE = '23514';
   END IF;
   RETURN OLD;
 END IF;
 IF (NEW.id, NEW.kind, NEW.created_at) IS DISTINCT FROM (OLD.id, OLD.kind, OLD.created_at)
    OR NEW.generation < OLD.generation OR NEW.updated_at < OLD.updated_at OR OLD.state <> 'OPEN'
    OR (NEW.generation > OLD.generation AND
        (NEW.generation - OLD.generation <> 1 OR NEW.state <> 'OPEN' OR NEW.issued_at <= OLD.issued_at
         OR NEW.accepted_at IS NOT NULL OR NEW.provider_subject IS NOT NULL))
    OR (NEW.generation = OLD.generation AND
        ((NEW.intended_role_id, NEW.warehouse_id, NEW.issued_by_user_id, NEW.bootstrap_operator_ref,
          NEW.issued_at, NEW.expires_at) IS DISTINCT FROM
         (OLD.intended_role_id, OLD.warehouse_id, OLD.issued_by_user_id, OLD.bootstrap_operator_ref,
          OLD.issued_at, OLD.expires_at)
         OR (NEW.state = 'OPEN' AND
             (NEW.target_email, NEW.target_phone) IS DISTINCT FROM (OLD.target_email, OLD.target_phone))
         OR (OLD.accepted_at IS NOT NULL AND NEW.accepted_at IS DISTINCT FROM OLD.accepted_at)
         OR (NEW.state = 'OPEN' AND OLD.provider_subject IS NOT NULL AND
             (NEW.provider_subject, NEW.provider_client_id, NEW.provider_connection) IS DISTINCT FROM
             (OLD.provider_subject, OLD.provider_client_id, OLD.provider_connection)))) THEN
   RAISE EXCEPTION 'Invalid onboarding transition' USING ERRCODE = '23514';
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER guard_staff_onboarding_transition BEFORE UPDATE OR DELETE ON staff_onboardings
 FOR EACH ROW EXECUTE FUNCTION guard_staff_onboarding_transition();
    `);
  }

  down(): Promise<void> {
    throw new Error('Retain durable state during containment');
  }
}
