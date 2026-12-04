import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CreatePricingTables1796256000001 implements MigrationInterface {
  name = 'CreatePricingTables1796256000001';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS btree_gist`);
    await queryRunner.query(`
      CREATE TYPE public.pricing_unit_enum AS ENUM (
        'FIXED', 'PER_UNIT', 'PER_DAY', 'PER_PERIOD', 'PER_UNIT_DAY',
        'PER_KM', 'PER_TRIP', 'PER_HOUR', 'PER_SQUARE_METER'
      );
      CREATE TABLE public.price_rates (
        id uuid CONSTRAINT "PK_price_rates" PRIMARY KEY DEFAULT gen_random_uuid(),
        rate_type varchar(50) NOT NULL,
        component_id integer,
        service_id integer,
        package_id integer,
        delivery_zone_id integer,
        amount numeric(19,4) NOT NULL,
        currency_code char(3) NOT NULL,
        pricing_unit public.pricing_unit_enum NOT NULL,
        effective_from timestamptz NOT NULL,
        effective_to timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "CHK_price_rates_scope_ids" CHECK (
          (component_id IS NULL OR component_id > 0)
          AND (service_id IS NULL OR service_id > 0)
          AND (package_id IS NULL OR package_id > 0)
          AND (delivery_zone_id IS NULL OR delivery_zone_id > 0)
        ),
        CONSTRAINT "CHK_price_rates_rate_type" CHECK (rate_type ~ '^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$'),
        CONSTRAINT "CHK_price_rates_amount" CHECK (amount >= 0 AND amount < 'Infinity'::numeric),
        CONSTRAINT "CHK_price_rates_currency" CHECK (currency_code = 'SYP'),
        CONSTRAINT "CHK_price_rates_scope" CHECK (service_id IS NULL OR package_id IS NULL),
        CONSTRAINT "CHK_price_rates_package_base" CHECK (
          rate_type <> 'PACKAGE_BASE' OR (
            package_id IS NOT NULL AND service_id IS NULL
            AND component_id IS NULL AND pricing_unit = 'FIXED'
          )
        ),
        CONSTRAINT "CHK_price_rates_effective_period" CHECK (
          isfinite(effective_from)
          AND (effective_to IS NULL OR (isfinite(effective_to) AND effective_to > effective_from))
        ),
        CONSTRAINT "CHK_price_rates_timestamps" CHECK (updated_at >= created_at),
        CONSTRAINT "FK_price_rates_component_id"
          FOREIGN KEY (component_id) REFERENCES public.service_components(id)
          ON DELETE RESTRICT ON UPDATE RESTRICT,
        CONSTRAINT "FK_price_rates_service_id"
          FOREIGN KEY (service_id) REFERENCES public.services(id)
          ON DELETE RESTRICT ON UPDATE RESTRICT,
        CONSTRAINT "FK_price_rates_package_id"
          FOREIGN KEY (package_id) REFERENCES public.packages(id)
          ON DELETE RESTRICT ON UPDATE RESTRICT,
        CONSTRAINT "FK_price_rates_delivery_zone_id"
          FOREIGN KEY (delivery_zone_id) REFERENCES public.delivery_zones(id)
          ON DELETE RESTRICT ON UPDATE RESTRICT,
        CONSTRAINT "EX_price_rates_effective_period" EXCLUDE USING gist (
          rate_type WITH =,
          currency_code WITH =,
          (COALESCE(component_id, 0)) WITH =,
          (COALESCE(service_id, 0)) WITH =,
          (COALESCE(package_id, 0)) WITH =,
          (COALESCE(delivery_zone_id, 0)) WITH =,
          tstzrange(effective_from, effective_to, '[)') WITH &&
        )
      );
      CREATE TABLE public.tax_rates (
        id uuid CONSTRAINT "PK_tax_rates" PRIMARY KEY DEFAULT gen_random_uuid(),
        code varchar(50) NOT NULL,
        name varchar(150) NOT NULL,
        rate_percent numeric(7,4) NOT NULL,
        effective_from timestamptz NOT NULL,
        effective_to timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "CHK_tax_rates_code" CHECK (code ~ '[^[:space:]]'),
        CONSTRAINT "CHK_tax_rates_name" CHECK (name ~ '[^[:space:]]'),
        CONSTRAINT "CHK_tax_rates_percent" CHECK (rate_percent BETWEEN 0 AND 100),
        CONSTRAINT "CHK_tax_rates_effective_period" CHECK (
          isfinite(effective_from)
          AND (effective_to IS NULL OR (isfinite(effective_to) AND effective_to > effective_from))
        ),
        CONSTRAINT "CHK_tax_rates_timestamps" CHECK (updated_at >= created_at),
        CONSTRAINT "EX_tax_rates_effective_period" EXCLUDE USING gist (
          code WITH =,
          tstzrange(effective_from, effective_to, '[)') WITH &&
        )
      );
      CREATE INDEX "IDX_price_rates_lookup" ON public.price_rates (
        rate_type, currency_code, component_id, service_id, package_id,
        delivery_zone_id, effective_from
      );
      CREATE INDEX "IDX_price_rates_component_id" ON public.price_rates (component_id);
      CREATE INDEX "IDX_price_rates_service_id" ON public.price_rates (service_id);
      CREATE INDEX "IDX_price_rates_package_id" ON public.price_rates (package_id);
      CREATE INDEX "IDX_price_rates_delivery_zone_id" ON public.price_rates (delivery_zone_id);
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DROP TABLE public.tax_rates;
      DROP TABLE public.price_rates;
      DROP TYPE public.pricing_unit_enum;
    `);
    // btree_gist may be shared by other schema objects.
  }
}
