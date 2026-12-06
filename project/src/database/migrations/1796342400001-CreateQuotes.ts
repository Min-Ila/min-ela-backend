import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreateQuotes1796342400001 implements MigrationInterface {
  name = 'CreateQuotes1796342400001';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TYPE public.quote_type_enum AS ENUM ('ESTIMATE', 'FINAL');
      CREATE TYPE public.quote_status_enum AS ENUM ('ACTIVE', 'ACCEPTED', 'REJECTED', 'EXPIRED', 'SUPERSEDED');
      CREATE TYPE public.quote_line_type_enum AS ENUM ('BASE', 'SURCHARGE', 'DISCOUNT', 'TAX', 'DEPOSIT');
      CREATE TYPE public.quote_line_source_enum AS ENUM ('RATE', 'CODE', 'MANUAL', 'TAX');

      CREATE TABLE public.quotes (
        id uuid CONSTRAINT "PK_quotes" PRIMARY KEY DEFAULT gen_random_uuid(),
        order_id uuid NOT NULL,
        quote_no integer NOT NULL,
        service_id integer NOT NULL,
        package_id integer,
        base_order_version integer NOT NULL,
        quote_type quote_type_enum NOT NULL,
        status quote_status_enum NOT NULL DEFAULT 'ACTIVE',
        request_snapshot jsonb NOT NULL,
        request_hash char(64) NOT NULL,
        package_snapshot jsonb,
        components_snapshot jsonb NOT NULL,
        pricing_engine_version varchar(50) NOT NULL,
        currency_code char(3) NOT NULL,
        subtotal numeric(19,4) NOT NULL,
        surcharge_total numeric(19,4) NOT NULL,
        discount_total numeric(19,4) NOT NULL,
        tax_total numeric(19,4) NOT NULL,
        service_total numeric(19,4) NOT NULL,
        deposit_total numeric(19,4) NOT NULL,
        grand_total numeric(19,4) NOT NULL,
        expires_at timestamptz NOT NULL,
        accepted_at timestamptz,
        accepted_by uuid,
        acceptance_snapshot jsonb,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "UQ_quotes_order_no" UNIQUE (order_id, quote_no),
        CONSTRAINT "UQ_quotes_id_order" UNIQUE (id, order_id),
        CONSTRAINT "FK_quotes_order" FOREIGN KEY (order_id)
        REFERENCES public.orders(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
        CONSTRAINT "FK_quotes_service" FOREIGN KEY (service_id)
        REFERENCES public.services(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
        CONSTRAINT "FK_quotes_package_service" FOREIGN KEY (package_id, service_id)
        REFERENCES public.packages(id, service_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
        CONSTRAINT "FK_quotes_accepted_by" FOREIGN KEY (accepted_by)
        REFERENCES public.users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
        CONSTRAINT "CHK_quotes_sequence" CHECK (quote_no >= 1 AND base_order_version >= 1),
        CONSTRAINT "CHK_quotes_currency" CHECK (currency_code = 'SYP'),
        CONSTRAINT "CHK_quotes_snapshots" CHECK (jsonb_typeof(request_snapshot) = 'object'
          AND jsonb_typeof(components_snapshot) = 'object'
          AND (package_snapshot IS NULL OR jsonb_typeof(package_snapshot) = 'object')
          AND request_hash ~ '^[0-9A-Fa-f]{64}$'
          AND pricing_engine_version ~ '[^[:space:]]'),
        CONSTRAINT "CHK_quotes_amounts" CHECK ((subtotal >= 0 AND subtotal < 'Infinity'::numeric)
          AND (surcharge_total >= 0 AND surcharge_total < 'Infinity'::numeric)
          AND (discount_total >= 0 AND discount_total < 'Infinity'::numeric)
          AND (tax_total >= 0 AND tax_total < 'Infinity'::numeric)
          AND (service_total >= 0 AND service_total < 'Infinity'::numeric)
          AND (deposit_total >= 0 AND deposit_total < 'Infinity'::numeric)
          AND (grand_total >= 0 AND grand_total < 'Infinity'::numeric)),
        CONSTRAINT "CHK_quotes_totals" CHECK (service_total = subtotal + surcharge_total - discount_total + tax_total
          AND grand_total = service_total + deposit_total),
        CONSTRAINT "CHK_quotes_timestamps" CHECK (isfinite(created_at) AND isfinite(updated_at) AND isfinite(expires_at)
          AND updated_at >= created_at AND expires_at > created_at),
        CONSTRAINT "CHK_quotes_acceptance" CHECK ((status = 'ACCEPTED' AND quote_type = 'FINAL' AND accepted_at IS NOT NULL
            AND isfinite(accepted_at) AND accepted_at >= created_at AND accepted_at < expires_at
            AND accepted_by IS NOT NULL AND acceptance_snapshot IS NOT NULL
            AND jsonb_typeof(acceptance_snapshot) = 'object')
          OR (status <> 'ACCEPTED' AND accepted_at IS NULL AND accepted_by IS NULL
            AND acceptance_snapshot IS NULL))
      );
      CREATE INDEX "IDX_quotes_service" ON public.quotes (service_id);
      CREATE INDEX "IDX_quotes_package_service" ON public.quotes (package_id, service_id);
      CREATE INDEX "IDX_quotes_accepted_by" ON public.quotes (accepted_by);
      CREATE UNIQUE INDEX "UQ_quotes_active_order" ON public.quotes (order_id) WHERE "status" = 'ACTIVE';

      CREATE TABLE public.quote_lines (
        id uuid CONSTRAINT "PK_quote_lines" PRIMARY KEY DEFAULT gen_random_uuid(),
        quote_id uuid NOT NULL,
        line_no integer NOT NULL,
        line_type quote_line_type_enum NOT NULL,
        source_type quote_line_source_enum NOT NULL,
        rate_type varchar(50),
        price_rate_id uuid,
        tax_rate_id uuid,
        target_line_id uuid,
        description_snapshot text NOT NULL,
        pricing_unit pricing_unit_enum,
        quantity numeric(19,4),
        unit_price numeric(19,4),
        line_total numeric(19,4) NOT NULL,
        calculation_snapshot jsonb NOT NULL,
        CONSTRAINT "UQ_quote_lines_quote_line_no" UNIQUE (quote_id, line_no),
        CONSTRAINT "UQ_quote_lines_id_quote" UNIQUE (id, quote_id),
        CONSTRAINT "FK_quote_lines_quote" FOREIGN KEY (quote_id)
        REFERENCES public.quotes(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
        CONSTRAINT "FK_quote_lines_price_rate" FOREIGN KEY (price_rate_id)
        REFERENCES public.price_rates(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
        CONSTRAINT "FK_quote_lines_tax_rate" FOREIGN KEY (tax_rate_id)
        REFERENCES public.tax_rates(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
        CONSTRAINT "FK_quote_lines_target_quote" FOREIGN KEY (target_line_id, quote_id)
        REFERENCES public.quote_lines(id, quote_id) ON DELETE RESTRICT ON UPDATE RESTRICT,
        CONSTRAINT "CHK_quote_lines_line_no" CHECK (line_no >= 1),
        CONSTRAINT "CHK_quote_lines_snapshot" CHECK (description_snapshot ~ '[^[:space:]]' AND jsonb_typeof(calculation_snapshot) = 'object'),
        CONSTRAINT "CHK_quote_lines_amounts" CHECK (line_total >= 0 AND line_total < 'Infinity'::numeric
          AND (line_type <> 'DISCOUNT' OR line_total > 0)
          AND (quantity IS NULL OR (quantity >= 0 AND quantity < 'Infinity'::numeric))
          AND (unit_price IS NULL OR (unit_price >= 0 AND unit_price < 'Infinity'::numeric))),
        CONSTRAINT "CHK_quote_lines_target" CHECK ((line_type IN ('SURCHARGE', 'DISCOUNT', 'TAX') AND target_line_id IS NOT NULL AND target_line_id <> id)
          OR (line_type IN ('BASE', 'DEPOSIT') AND target_line_id IS NULL)),
        CONSTRAINT "CHK_quote_lines_sources" CHECK ((source_type = 'RATE' AND line_type IN ('BASE', 'DEPOSIT')
            AND price_rate_id IS NOT NULL AND rate_type IS NOT NULL AND tax_rate_id IS NULL)
          OR (source_type = 'CODE' AND line_type IN ('BASE', 'SURCHARGE', 'DISCOUNT')
            AND tax_rate_id IS NULL)
          OR (source_type = 'MANUAL' AND line_type IN ('BASE', 'SURCHARGE', 'DISCOUNT')
            AND price_rate_id IS NULL AND tax_rate_id IS NULL AND rate_type IS NULL)
          OR (source_type = 'TAX' AND line_type = 'TAX'
            AND tax_rate_id IS NOT NULL AND price_rate_id IS NULL AND rate_type IS NULL)),
        CONSTRAINT "CHK_quote_lines_rate_type" CHECK (rate_type IS NULL OR rate_type ~ '^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$')
      );
      CREATE INDEX "IDX_quote_lines_price_rate" ON public.quote_lines (price_rate_id);
      CREATE INDEX "IDX_quote_lines_tax_rate" ON public.quote_lines (tax_rate_id);
      CREATE INDEX "IDX_quote_lines_target_quote" ON public.quote_lines (target_line_id, quote_id);
      CREATE UNIQUE INDEX "UQ_quote_lines_tax_target" ON public.quote_lines (target_line_id, quote_id) WHERE "line_type" = 'TAX';

      ALTER TABLE public.orders ADD CONSTRAINT "FK_orders_accepted_quote"
        FOREIGN KEY (accepted_quote_id, id) REFERENCES public.quotes(id, order_id)
        ON DELETE RESTRICT ON UPDATE RESTRICT;

      CREATE FUNCTION public.guard_quote_lifecycle() RETURNS trigger
      LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
      BEGIN
        IF TG_OP = 'INSERT' THEN
          IF NEW.status <> 'ACTIVE' THEN
            RAISE EXCEPTION 'A quote must be issued as ACTIVE' USING ERRCODE = '23514';
          END IF;
          RETURN NEW;
        END IF;
        IF TG_OP IN ('DELETE', 'TRUNCATE') THEN
          RAISE EXCEPTION 'Issued quotes cannot be deleted' USING ERRCODE = '23514';
        END IF;
        IF OLD.status <> 'ACTIVE' OR NEW.status = 'ACTIVE' THEN
          RAISE EXCEPTION 'Only an ACTIVE quote may transition to a terminal state' USING ERRCODE = '23514';
        END IF;
        IF (to_jsonb(NEW) - '{status,updated_at,accepted_at,accepted_by,acceptance_snapshot}'::text[])
            IS DISTINCT FROM
           (to_jsonb(OLD) - '{status,updated_at,accepted_at,accepted_by,acceptance_snapshot}'::text[]) THEN
          RAISE EXCEPTION 'Issued quote content is immutable' USING ERRCODE = '23514';
        END IF;
        IF NEW.status = 'ACCEPTED' AND (
          statement_timestamp() >= OLD.expires_at
          OR NOT EXISTS (
            SELECT FROM public.orders WHERE id = NEW.order_id AND customer_id = NEW.accepted_by
          )
        ) THEN
          RAISE EXCEPTION 'An expired quote or a quote accepted by a non-owner is invalid'
            USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
      END;
      $$;
      CREATE TRIGGER "TR_quotes_lifecycle"
        BEFORE INSERT OR UPDATE OR DELETE ON public.quotes
        FOR EACH ROW EXECUTE FUNCTION public.guard_quote_lifecycle();
      CREATE TRIGGER "TR_quotes_no_truncate"
        BEFORE TRUNCATE ON public.quotes
        FOR EACH STATEMENT EXECUTE FUNCTION public.guard_quote_lifecycle();

      CREATE FUNCTION public.guard_quote_lines_issuance() RETURNS trigger
      LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
      BEGIN
        IF TG_OP <> 'INSERT' THEN
          RAISE EXCEPTION 'Issued quote lines are immutable' USING ERRCODE = '23514';
        END IF;
        -- A writer holds an exclusive transaction-ID lock on a quote version
        -- it inserted. An ACTIVE quote cannot acquire a new version by update.
        -- This keeps parent and lines in one issuance transaction without a draft field.
        IF NOT EXISTS (
          SELECT FROM public.quotes q
          JOIN pg_catalog.pg_locks locks ON locks.transactionid = q.xmin
          WHERE q.id = NEW.quote_id AND q.status = 'ACTIVE'
            AND locks.locktype = 'transactionid' AND locks.pid = pg_backend_pid()
            AND locks.mode = 'ExclusiveLock' AND locks.granted
        ) THEN
          RAISE EXCEPTION 'Quote lines must be inserted in the quote issuance transaction'
            USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
      END;
      $$;
      CREATE TRIGGER "TR_quote_lines_issuance"
        BEFORE INSERT OR UPDATE OR DELETE ON public.quote_lines
        FOR EACH ROW EXECUTE FUNCTION public.guard_quote_lines_issuance();
      CREATE TRIGGER "TR_quote_lines_no_truncate"
        BEFORE TRUNCATE ON public.quote_lines
        FOR EACH STATEMENT EXECUTE FUNCTION public.guard_quote_lines_issuance();

      CREATE FUNCTION public.check_quote_issuance_totals() RETURNS trigger
      LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
      DECLARE
        issued public.quotes%ROWTYPE;
      BEGIN
        IF TG_TABLE_NAME = 'quotes' THEN
          issued := NEW;
        ELSE
          SELECT * INTO STRICT issued FROM public.quotes WHERE id = NEW.quote_id;
        END IF;
        IF NOT EXISTS (
          SELECT FROM public.quote_lines
          WHERE quote_id = issued.id
          GROUP BY quote_id
          HAVING coalesce(sum(line_total) FILTER (WHERE line_type = 'BASE'), 0) = issued.subtotal
             AND coalesce(sum(line_total) FILTER (WHERE line_type = 'SURCHARGE'), 0) = issued.surcharge_total
             AND coalesce(sum(line_total) FILTER (WHERE line_type = 'DISCOUNT'), 0) = issued.discount_total
             AND coalesce(sum(line_total) FILTER (WHERE line_type = 'TAX'), 0) = issued.tax_total
             AND coalesce(sum(line_total) FILTER (WHERE line_type = 'DEPOSIT'), 0) = issued.deposit_total
        ) THEN
          RAISE EXCEPTION 'Issued quote lines must reconcile with the quote totals'
            USING ERRCODE = '23514';
        END IF;
        IF EXISTS (
          SELECT FROM public.quote_lines line
          JOIN public.quote_lines target ON (target.id, target.quote_id) = (line.target_line_id, line.quote_id)
          WHERE line.quote_id = issued.id AND target.line_type <> 'BASE'
        ) THEN
          RAISE EXCEPTION 'Quote adjustments and tax must target a BASE line'
            USING ERRCODE = '23514';
        END IF;
        RETURN NULL;
      END;
      $$;
      CREATE CONSTRAINT TRIGGER "TR_quotes_issuance_totals"
        AFTER INSERT ON public.quotes DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW EXECUTE FUNCTION public.check_quote_issuance_totals();

      -- Keep reconciliation enforced if a caller checks deferred constraints
      -- early and then appends more lines within the issuance transaction.
      CREATE CONSTRAINT TRIGGER "TR_quote_lines_issuance_totals"
        AFTER INSERT ON public.quote_lines DEFERRABLE INITIALLY DEFERRED
        FOR EACH ROW EXECUTE FUNCTION public.check_quote_issuance_totals();

      CREATE FUNCTION public.guard_order_accepted_quote() RETURNS trigger
      LANGUAGE plpgsql SET search_path = pg_catalog, public AS $$
      BEGIN
        IF EXISTS (
          SELECT FROM public.quotes
          WHERE id = NEW.accepted_quote_id AND order_id = NEW.id AND status <> 'ACCEPTED'
        ) THEN
          RAISE EXCEPTION 'An order may point only to an accepted quote' USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
      END;
      $$;
      CREATE TRIGGER "TR_orders_accepted_quote"
        BEFORE INSERT OR UPDATE OF accepted_quote_id ON public.orders
        FOR EACH ROW EXECUTE FUNCTION public.guard_order_accepted_quote();
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TRIGGER "TR_orders_accepted_quote" ON public.orders;
      ALTER TABLE public.orders DROP CONSTRAINT "FK_orders_accepted_quote";
      -- The dropped quotes cannot remain as accepted agreement references.
      UPDATE public.orders SET accepted_quote_id = NULL WHERE accepted_quote_id IS NOT NULL;
      DROP TABLE public.quote_lines;
      DROP TABLE public.quotes;
      DROP FUNCTION public.guard_order_accepted_quote();
      DROP FUNCTION public.check_quote_issuance_totals();
      DROP FUNCTION public.guard_quote_lines_issuance();
      DROP FUNCTION public.guard_quote_lifecycle();
      DROP TYPE public.quote_line_source_enum;
      DROP TYPE public.quote_line_type_enum;
      DROP TYPE public.quote_status_enum;
      DROP TYPE public.quote_type_enum;
    `);
  }
}
