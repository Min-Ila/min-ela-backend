import type { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * M11 database foundation. Requires the existing Users, Catalog,
 * Geography, Audit and Warehouses migrations. Quotes owns the later
 * accepted-quote foreign key; no dependency table is created here.
 */
export class CreateOrders1796256000000 implements MigrationInterface {
  name = 'CreateOrders1796256000000';

  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      DO $$
      BEGIN
        IF to_regclass('public.users') IS NULL
          OR to_regclass('public.services') IS NULL
          OR to_regclass('public.packages') IS NULL
          OR to_regclass('public.warehouses') IS NULL
          OR to_regclass('public.addresses') IS NULL
          OR to_regclass('public.audit_logs') IS NULL
          OR to_regtype('public.workflow_actor_type_enum') IS NULL THEN
          RAISE EXCEPTION 'Orders requires the existing Users, Catalog, Warehouse, Geography and Audit migrations';
        END IF;
        IF NOT EXISTS (
          SELECT 1 FROM pg_enum
          WHERE enumtypid = 'public.workflow_actor_type_enum'::regtype
          HAVING array_agg(enumlabel::text ORDER BY enumsortorder) IN (
            ARRAY['USER','SYSTEM']::text[],
            ARRAY['USER','SYSTEM','WORKER','BOOTSTRAP']::text[]
          )
        ) THEN
          RAISE EXCEPTION 'Unexpected shared workflow actor enum';
        END IF;
      END $$;
    `);
    await queryRunner.query(`
      CREATE TYPE order_status_enum AS ENUM (
        'DRAFT','AWAITING_INSPECTION','AWAITING_APPROVAL','CONFIRMED',
        'SCHEDULED','IN_PROGRESS','RETURN_INSPECTION','COMPLETED','CLOSED','CANCELLED'
      );
      CREATE TYPE order_stop_type_enum AS ENUM ('BOX_DELIVERY','BOX_RETURN_PICKUP','PICKUP','DROPOFF');
      CREATE TYPE transport_mode_enum AS ENUM ('TRIP_BASED','STANDARD');
      CREATE SEQUENCE orders_order_number_seq AS bigint START WITH 1 MINVALUE 1 NO CYCLE;

      CREATE TABLE orders (
        id uuid CONSTRAINT "PK_710e2d4957aa5878dfe94e4ac2f" PRIMARY KEY DEFAULT gen_random_uuid(),
        order_number varchar(30) NOT NULL CONSTRAINT "UQ_75eba1c6b1a66b09f2a97e6927b" UNIQUE,
        customer_id uuid NOT NULL CONSTRAINT "FK_772d0ce0473ac2ccfa26060dbe9" REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
        created_by uuid NOT NULL CONSTRAINT "FK_574a2f0932043d4e4baf188ee05" REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
        service_id integer NOT NULL CONSTRAINT "FK_orders_service" REFERENCES services(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
        package_id integer,
        warehouse_id uuid CONSTRAINT "FK_orders_warehouse" REFERENCES warehouses(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
        status order_status_enum NOT NULL DEFAULT 'DRAFT',
        accepted_quote_id uuid,
        request_config jsonb NOT NULL DEFAULT '{}'::jsonb,
        customer_notes text,
        internal_notes text,
        confirmed_at timestamptz,
        completed_at timestamptz,
        closed_at timestamptz,
        cancelled_at timestamptz,
        storage_completed_at timestamptz,
        storage_completed_by uuid CONSTRAINT "FK_808027ef9ec0d3bad2ddc60e712" REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
        version integer NOT NULL DEFAULT 1,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "CHK_orders_version" CHECK(version >= 1),
        CONSTRAINT "CHK_orders_creator_is_customer" CHECK(created_by = customer_id),
        CONSTRAINT "CHK_orders_updated_at" CHECK(updated_at >= created_at),
        CONSTRAINT "FK_orders_package_service" FOREIGN KEY (package_id, service_id)
          REFERENCES packages(id, service_id) ON DELETE RESTRICT ON UPDATE RESTRICT
      );
      CREATE UNIQUE INDEX "UQ_orders_customer_service_draft" ON orders(customer_id,service_id)
        WHERE status = 'DRAFT';
      CREATE INDEX "IDX_orders_customer_status" ON orders(customer_id,status);
      CREATE INDEX "IDX_orders_warehouse_status" ON orders(warehouse_id,status);
      CREATE INDEX "IDX_orders_status" ON orders(status);
      CREATE INDEX "IDX_orders_created_by" ON orders(created_by);
      CREATE INDEX "IDX_orders_service_id" ON orders(service_id);
      CREATE INDEX "IDX_orders_package_service" ON orders(package_id,service_id);
      CREATE INDEX "IDX_orders_accepted_quote_id" ON orders(accepted_quote_id);
      CREATE INDEX "IDX_orders_storage_completed_by" ON orders(storage_completed_by);

      CREATE TABLE order_stops (
        id uuid CONSTRAINT "PK_b5a540c6fda83d3b9d0a4084e3e" PRIMARY KEY DEFAULT gen_random_uuid(),
        order_id uuid NOT NULL CONSTRAINT "FK_4d32c98ac915751c6aaa12cd1ce" REFERENCES orders(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
        address_id uuid CONSTRAINT "FK_order_stops_address" REFERENCES addresses(id) ON DELETE SET NULL ON UPDATE RESTRICT,
        sequence_no integer NOT NULL,
        stop_type order_stop_type_enum NOT NULL,
        address_snapshot jsonb NOT NULL,
        contact_name varchar(200),
        contact_phone varchar(16),
        window_start_at timestamptz,
        window_end_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "UQ_order_stops_id_order_id" UNIQUE(id,order_id),
        CONSTRAINT "UQ_order_stops_order_sequence" UNIQUE(order_id,sequence_no),
        CONSTRAINT "CHK_order_stops_sequence" CHECK(sequence_no >= 1),
        CONSTRAINT "CHK_order_stops_contact_name" CHECK(contact_name IS NULL OR contact_name ~ '[^[:space:]]'),
        CONSTRAINT "CHK_order_stops_contact_phone" CHECK(contact_phone IS NULL OR contact_phone ~ '^[+][1-9][0-9]{1,14}$'),
        CONSTRAINT "CHK_order_stops_window" CHECK (
          (window_start_at IS NULL AND window_end_at IS NULL) OR
          (window_start_at IS NOT NULL AND window_end_at IS NOT NULL AND window_end_at > window_start_at)
        ),
        CONSTRAINT "CHK_order_stops_updated_at" CHECK(updated_at >= created_at)
      );
      CREATE INDEX "IDX_order_stops_address_id" ON order_stops(address_id);
      CREATE INDEX "IDX_order_stops_order_type" ON order_stops(order_id,stop_type);

      CREATE TABLE order_box_details (
        order_id uuid CONSTRAINT "PK_10590d33ad78441dc6c716ce182" PRIMARY KEY CONSTRAINT "FK_10590d33ad78441dc6c716ce182" REFERENCES orders(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
        quantity integer NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "CHK_order_box_details_quantity" CHECK(quantity >= 1),
        CONSTRAINT "CHK_order_box_details_updated_at" CHECK(updated_at >= created_at)
      );
      CREATE TABLE order_property_details (
        order_id uuid CONSTRAINT "PK_7ade24dab8a446ba8c319f488c2" PRIMARY KEY CONSTRAINT "FK_7ade24dab8a446ba8c319f488c2" REFERENCES orders(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
        area_m2 decimal(10,2),
        rooms_count integer,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "CHK_order_property_details_required" CHECK(area_m2 IS NOT NULL OR rooms_count IS NOT NULL),
        CONSTRAINT "CHK_order_property_details_area" CHECK(area_m2 IS NULL OR (area_m2 > 0 AND area_m2 <> 'NaN'::numeric)),
        CONSTRAINT "CHK_order_property_details_rooms" CHECK(rooms_count IS NULL OR rooms_count >= 0),
        CONSTRAINT "CHK_order_property_details_updated_at" CHECK(updated_at >= created_at)
      );
      CREATE TABLE order_transport_details (
        order_id uuid CONSTRAINT "PK_69047a0c49e8160100535c83787" PRIMARY KEY CONSTRAINT "FK_69047a0c49e8160100535c83787" REFERENCES orders(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
        transport_mode transport_mode_enum NOT NULL,
        trip_count integer,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "CHK_order_transport_details_count" CHECK(trip_count IS NULL OR trip_count >= 1),
        CONSTRAINT "CHK_order_transport_details_standard" CHECK(transport_mode <> 'STANDARD' OR trip_count IS NULL),
        CONSTRAINT "CHK_order_transport_details_updated_at" CHECK(updated_at >= created_at)
      );

      CREATE TABLE order_status_history (
        id uuid CONSTRAINT "PK_e6c66d853f155531985fc4f6ec8" PRIMARY KEY DEFAULT gen_random_uuid(),
        order_id uuid NOT NULL CONSTRAINT "FK_1ca7d5228cf9dc589b60243933c" REFERENCES orders(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
        from_status order_status_enum NOT NULL,
        to_status order_status_enum NOT NULL,
        action_code varchar(50) NOT NULL,
        changed_by uuid CONSTRAINT "FK_de5bb51ff61072261b6b3419f83" REFERENCES users(id) ON DELETE RESTRICT ON UPDATE RESTRICT,
        actor_type public.workflow_actor_type_enum NOT NULL,
        reason text,
        order_version integer NOT NULL,
        changed_at timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT "UQ_order_status_history_order_version" UNIQUE(order_id,order_version),
        CONSTRAINT "CHK_order_status_history_version" CHECK(order_version >= 2),
        CONSTRAINT "CHK_order_status_history_transition" CHECK(from_status <> to_status),
        CONSTRAINT "CHK_order_status_history_actor" CHECK (
          (actor_type = 'USER' AND changed_by IS NOT NULL) OR
          (actor_type = 'SYSTEM' AND changed_by IS NULL)
        ),
        CONSTRAINT "CHK_order_status_history_reason" CHECK(reason IS NULL OR char_length(btrim(reason)) BETWEEN 1 AND 2000)
      );
      CREATE INDEX "IDX_order_status_history_changed_by" ON order_status_history(changed_by);
      CREATE FUNCTION reject_order_status_history_mutation() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
          RAISE EXCEPTION 'Order status history is append-only';
        END; $$;
      CREATE TRIGGER order_status_history_append_only
        BEFORE UPDATE OR DELETE ON order_status_history
        FOR EACH ROW EXECUTE FUNCTION reject_order_status_history_mutation();
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    // Down removes only M11 objects. Never cascade into another module.
    // Quotes or other later referencing migrations must be reverted first.
    await queryRunner.query(`
      DROP TABLE order_status_history;
      DROP FUNCTION reject_order_status_history_mutation();
      DROP TABLE order_transport_details;
      DROP TABLE order_property_details;
      DROP TABLE order_box_details;
      DROP TABLE order_stops;
      DROP TABLE orders;
      DROP SEQUENCE orders_order_number_seq;
      DROP TYPE transport_mode_enum;
      DROP TYPE order_stop_type_enum;
      DROP TYPE order_status_enum;
    `);
  }
}
