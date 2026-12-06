import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateAuthSessions1796219017820 implements MigrationInterface {
  name = 'CreateAuthSessions1796219017820';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
CREATE TABLE auth_sessions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL,
 token_hash bytea NOT NULL UNIQUE, security_generation bigint NOT NULL, factor_generation bigint NOT NULL,
 provider_client_id varchar(255) NOT NULL, provider_connection varchar(255) NOT NULL,
 admitted_at timestamptz NOT NULL, assured_at timestamptz NOT NULL, assurance_expires_at timestamptz NOT NULL,
 last_activity_at timestamptz NOT NULL, expires_at timestamptz NOT NULL,
 revoked_at timestamptz, revoke_reason_code varchar(50),
 CONSTRAINT fk_auth_sessions_security FOREIGN KEY (user_id) REFERENCES auth_account_security(user_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
 CONSTRAINT chk_auth_sessions_1 CHECK (octet_length(token_hash) = 32 AND security_generation > 0 AND factor_generation > 0
        AND btrim(provider_client_id) <> '' AND btrim(provider_connection) <> ''),
 CONSTRAINT chk_auth_sessions_2 CHECK (assured_at <= admitted_at AND admitted_at <= last_activity_at
        AND admitted_at < assurance_expires_at AND assurance_expires_at <= assured_at + interval '8 hours'
        AND admitted_at < expires_at AND expires_at <= admitted_at + interval '8 hours'
        AND last_activity_at < least(assurance_expires_at, expires_at)),
 CONSTRAINT chk_auth_sessions_3 CHECK ((revoked_at IS NULL AND revoke_reason_code IS NULL) OR
        (revoked_at IS NOT NULL AND revoke_reason_code IS NOT NULL AND revoked_at >= admitted_at
         AND revoke_reason_code IN ('LOGOUT','SECURITY_RISK','POLICY_VIOLATION','EMPLOYMENT_ENDED',
           'ROLE_CHANGE','ASSIGNMENT_CHANGE','PROVIDER_DRIFT','EMERGENCY_RECOVERY','FACTOR_REPLACED','ACCOUNT_CHANGED')))
);
CREATE INDEX idx_auth_sessions_live ON auth_sessions(user_id,id) WHERE revoked_at IS NULL;
CREATE FUNCTION guard_auth_session_identity() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (NEW.id,NEW.user_id,NEW.token_hash,NEW.security_generation,NEW.factor_generation,
     NEW.provider_client_id,NEW.provider_connection,NEW.admitted_at,NEW.assured_at,
     NEW.assurance_expires_at,NEW.expires_at) IS DISTINCT FROM
    (OLD.id,OLD.user_id,OLD.token_hash,OLD.security_generation,OLD.factor_generation,
     OLD.provider_client_id,OLD.provider_connection,OLD.admitted_at,OLD.assured_at,
     OLD.assurance_expires_at,OLD.expires_at)
    OR NEW.last_activity_at < OLD.last_activity_at
    OR (NEW.last_activity_at > OLD.last_activity_at AND
        NEW.last_activity_at >= OLD.last_activity_at + interval '30 minutes')
    OR (OLD.revoked_at IS NOT NULL AND NEW IS DISTINCT FROM OLD) THEN
   RAISE EXCEPTION 'Invalid Auth session transition' USING ERRCODE = '23514';
 END IF;
 RETURN NEW;
END;
$$;
CREATE TRIGGER guard_auth_session_identity BEFORE UPDATE ON auth_sessions
 FOR EACH ROW EXECUTE FUNCTION guard_auth_session_identity();
    `);
  }

  down(): Promise<void> {
    throw new Error('Retain durable state during containment');
  }
}
