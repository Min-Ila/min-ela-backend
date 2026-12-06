import type { MigrationInterface, QueryRunner } from 'typeorm';

export class EnforceAuditWrites1796219017812 implements MigrationInterface {
  name = 'EnforceAuditWrites1796219017812';

  async up(runner: QueryRunner): Promise<void> {
    if (!runner.isTransactionActive) {
      throw new Error('Audit write enforcement requires a transaction');
    }

    await runner.query(`
      CREATE FUNCTION "public"."validate_audit_insert"()
      RETURNS trigger
      LANGUAGE plpgsql
      SECURITY INVOKER
      SET search_path = pg_catalog
      AS $$
      DECLARE
        expected_purpose text;
      BEGIN
        IF NEW.action IS NULL OR NEW.action !~ '[^[:space:]]'
          OR NEW.entity_type IS NULL OR NEW.entity_type !~ '[^[:space:]]'
          OR NEW.event_category IS NULL OR NEW.event_category NOT IN ('BUSINESS', 'SECURITY')
          OR NEW.event_version IS NULL OR NEW.event_version <= 0
        THEN
          RAISE EXCEPTION 'Invalid audit event fields' USING ERRCODE = '23514';
        END IF;

        IF (NEW.request_id IS NULL AND NEW.operation_id IS NULL)
          OR (NEW.request_id IS NOT NULL AND NEW.request_id COLLATE "C"
            !~* '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')
          OR (NEW.operation_id IS NOT NULL AND NEW.operation_id::text COLLATE "C"
            !~ '^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$')
        THEN
          RAISE EXCEPTION 'Invalid audit correlation' USING ERRCODE = '23514';
        END IF;

        -- Compare enum labels as text so fresh installs can create the trigger
        -- in the same migration transaction that adds the two new enum labels.
        CASE NEW.actor_type::text
          WHEN 'USER' THEN
            IF NEW.actor_id IS NULL OR NEW.actor_ref IS NOT NULL THEN
              RAISE EXCEPTION 'Invalid audit actor' USING ERRCODE = '23514';
            END IF;
          WHEN 'SYSTEM', 'WORKER', 'BOOTSTRAP' THEN
            IF NEW.actor_id IS NOT NULL OR NEW.actor_ref IS NULL
              OR NEW.actor_ref COLLATE "C" !~ '^[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}$'
            THEN
              RAISE EXCEPTION 'Invalid audit actor' USING ERRCODE = '23514';
            END IF;
            IF NEW.actor_type::text IN ('WORKER', 'BOOTSTRAP') AND NEW.operation_id IS NULL THEN
              RAISE EXCEPTION 'Invalid audit correlation' USING ERRCODE = '23514';
            END IF;
          ELSE
            RAISE EXCEPTION 'Invalid audit actor' USING ERRCODE = '23514';
        END CASE;

        IF NEW.action IN ('ADMIN_RECOVERY_APPROVED', 'ADMIN_RECOVERY_EXECUTED') THEN
          IF NEW.actor_type::text <> 'SYSTEM' OR NEW.event_category <> 'SECURITY'
            OR NEW.operation_id IS NULL
          THEN
            RAISE EXCEPTION 'Invalid audit recovery attribution' USING ERRCODE = '23514';
          END IF;
        ELSIF NEW.action = 'ADMIN_RECOVERY_REENROLLED' THEN
          IF NEW.actor_type::text <> 'USER' OR NEW.event_category <> 'SECURITY'
            OR NEW.operation_id IS NULL
          THEN
            RAISE EXCEPTION 'Invalid audit recovery attribution' USING ERRCODE = '23514';
          END IF;
        END IF;

        expected_purpose := CASE NEW.action
          WHEN 'CUSTOMER_CONTACT_SEARCHED' THEN 'CUSTOMER_CONTACT_SEARCH'
          WHEN 'CUSTOMER_CONTACT_REVEALED' THEN 'CUSTOMER_CONTACT_REVEAL'
          WHEN 'CUSTOMER_ADDRESSES_DISCLOSED' THEN 'CUSTOMER_ADDRESS_READ'
          WHEN 'AUDIT_DETAILS_DISCLOSED' THEN 'AUDIT_DETAIL_READ'
        END;
        IF expected_purpose IS NOT NULL AND NEW.purpose_code IS DISTINCT FROM expected_purpose THEN
          RAISE EXCEPTION 'Invalid audit disclosure purpose' USING ERRCODE = '23514';
        END IF;

        RETURN NEW;
      END;
      $$;

      CREATE TRIGGER "trg_validate_audit_insert"
      BEFORE INSERT ON "public"."audit_logs"
      FOR EACH ROW EXECUTE FUNCTION "public"."validate_audit_insert"();

      CREATE INDEX "idx_audit_logs_created_at_id"
      ON "public"."audit_logs" USING btree ("created_at" DESC, "id" DESC);
    `);
  }

  async down(_runner: QueryRunner): Promise<void> {
    throw new Error('Audit enforcement removal requires operational approval');
  }
}
