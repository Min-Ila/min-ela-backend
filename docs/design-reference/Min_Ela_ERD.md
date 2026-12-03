# Naqlah Sahlah — Entity Relationship Diagram (ERD)

## 1. مرجعية المخطط | Schema baseline

- **Source:** `ERDMINELAFINAL.puml` (نسخة محدثة من آخر ملف مرفق `ERDMINELAFINAL(1).puml`).
- **Revision:** V38 RC4 corrected + five-role documentation delta (2026-11-30).
- **Status:** Release Candidate — NOT production-ready، وفق وصف الملف الأصلي.
- هذا المستند نسخة Markdown كاملة من المخطط المحدث؛ التغيير في ملاحظات RBAC فقط، وليس إعادة تصميم أو Migration. الأدوار خمسة؛ منح الصلاحيات المالية لأدوار قائمة لا يزال قيد الاعتماد. عند وجود تعارض مع وثائق أقدم، يُرجع إلى المخطط الحالي والقرارات الأحدث المعتمدة.

## 2. إحصائيات المخطط | Schema inventory

| Metric | Count |
|---|---:|
| Entities / Tables | 49 |
| Entity Fields | 528 |
| ENUM Definitions | 41 |
| ENUM Values | 178 |
| Relationship Declarations | 170 |
| Entity Associations | 122 |
| ENUM Dependencies | 48 |

تمت مطابقة الأعداد بالعدّ الساكن للمصدر. عدد تعريفات العلاقات لا يعني عدد قيود FK الفعلية في PostgreSQL.

## 3. طريقة الاستخدام | Usage

- اقرأ هذا المستند مع `Naqlah_Sahlah_System_Handbook.md` لفهم النظام ومنطق الأعمال.
- يحتوي القسم التالي على كامل مصدر PlantUML، بما فيه الجداول والحقول والأنواع والمفاتيح والعلاقات وENUMs وملاحظات القيود والقرارات المفتوحة.
- لعرض الرسم، استخدم عارض Markdown يدعم PlantUML أو انسخ محتوى كتلة الكود إلى ملف `.puml` واعرضه بأداة PlantUML. لا تدعم جميع عارضات Markdown تصيير PlantUML مباشرة.
- القيود المذكورة في المخطط وثائق تصميمية؛ يلزم تنفيذها والتحقق منها في migrations والـBackend. لم يُنفذ هنا تصيير PlantUML أو SQL أو اختبار PostgreSQL.

**Source SHA-256:** `9317d9bde7c4e6e7c1c3b656140580eef9160bd63d054d614cda578260e6de6c`

## 4. Full ERD — PlantUML source

المصدر التالي مطابق بالكامل لملف PUML المحدث. مقارنةً بالأصل، تغيرت التعليقات فقط؛ جميع التعريفات البنيوية محفوظة.

**Original source SHA-256:** `489cb1c707a4b360896ad2826c9e70317ccc2fef089e54bad279e4f397202a95`

```plantuml
@startuml
hide circle
skinparam linetype ortho
skinparam shadowing false

' Naqlah Sahlah - MVP ERD, V38 RC4 corrected + five-role documentation delta (2026-11-30; NOT production-ready)
' Latest role set: ADMIN, CUSTOMER, OPERATIONS, INVENTORY, FIELD_TEAM_LEADER. No FINANCE role.
' Financial permission reassignment is OPEN; no automatic grants. All finance tables, permissions and independent-review rules retained.
' Documentation/comment-only delta; entity, enum and relationship declarations unchanged.
' Baseline: user-edited naqlah_sahlah_erd_mvp_v38_rc2(1).puml; preserves RC2 and subsequent approved manual decisions.
' Lineage: V37 (66 tables), MVP Feature Decisions 01-27 Rev.3, ADR-MVP-01..06 and Impact Analysis Rev.2;
' latest user decisions supersede conflicting older decisions.
' Verified static counts (no PlantUML render or SQL execution):
'   49 entities, 528 entity fields, 41 ENUM definitions, 178 ENUM values.
'   170 relationship declarations (122 entity associations + 48 ENUM dependencies).
' Actual entity field counts:
'   users 10; roles 3; permissions 3; role_permissions 3; staff_profiles 5; delivery_zones 5; governorates 6; areas 7; addresses 15; services 10;
'   service_components 7; system_settings 4; packages 24; price_rates 13; tax_rates 8; orders 21; order_status_history 10; warehouses 10; boxes 8;
'   box_reservations 12; box_reservation_allocations 8; order_stops 12; order_box_details 4; order_tasks 17; quotes 27; quote_lines 15;
'   order_property_details 5; order_transport_details 5; order_inspections 13; inventory_movements 14; box_handovers 8; box_inspections 12;
'   box_inspection_lines 13; box_content_items 7; financial_corrections 21; operational_issues 15; files 11; invoices 16; invoice_lines 11;
'   payments 9; deposit_settlements 10; refunds 13; deposit_transactions 13; teams 8; vehicles 6; task_assignments 12; notifications 16;
'   idempotency_keys 12; audit_logs 11
' Removed from V37 (18): service_versions, service_version_components, package_versions, package_version_components,
'   box_types, box_stock, vehicle_types, storage_reservations, pricing_rules, cancellation_policy_tiers,
'   order_statuses, workflow_transitions, alternative_offers, order_components,
'   damage_reasons, deposit_accounts, team_members, job_titles.
' Retained: roles, permissions, role_permissions, service_components, and provisional tax_rates.
' RC2 preserved: system/user assignment actor, actual storage completion, agreed storage extension pricing,
'   quote-line source matrix, removal of PER_CAPACITY_DAY (historical migration precondition), free assessment.
' Subsequent user decisions: box_content_items restored; room-label classification removed (supersedes old Feature 14).
'   Approved inspection outcome revisions and ORIGINAL/CORRECTION reports; authorized Operations correction.
'   financial_corrections added; independent requester/reviewer; correction chains and non-cash ledger deltas.
'   Post-closure corrections allowed; CLOSED orders stay CLOSED; additional refunds require actual payout.
' RC4 review fixes: restored services.name_en/slug and service_components.name_en from V37;
'   added refund CANCELLED state, removed duplicate constraint comments, clarified reconciliation, financial roots,
'   deduction posting and correction permissions. These are engineering choices from the review, not separate prior approvals.
' Still unresolved or pending:
'   - orders.created_by, operational_issues.base_order_version and nullable order_id, TEAM scope (candidate decisions).
'   - Tax policy, currency, rounding, legal invoice timing, storage cutoff/timezone/partial-day rules, tariffs and physical specifications.
'   - Exact permission grants, typed snapshot contracts and cross-table guards require implementation review.
'   - PROPOSED engineering details elsewhere remain proposals unless explicitly approved.
'   - No PostgreSQL migration, TypeORM mapping, concurrency test or PlantUML render executed.
' PlantUML documents constraints; SQL migrations and runtime rules enforce them.
entity "users" as users {
    * id : UUID <<PK>> = gen_random_uuid()
    --
    * auth0_id : VARCHAR(255) <<UK>>
    * email : VARCHAR(254)
    * phone : VARCHAR(16) <<UK>>
    * first_name : VARCHAR(100)
    * last_name : VARCHAR(100)
    * role_id : INTEGER <<FK>>
    * status : UserStatus = ACTIVE
    * created_at : TIMESTAMPTZ
    * updated_at : TIMESTAMPTZ
}

entity "roles" as roles {
    * id : INTEGER <<PK, IDENTITY>>
    --
    * code : VARCHAR(50) <<UK>>
    * name : VARCHAR(100) <<UK>>
}

entity "permissions" as permissions {
    * id : INTEGER <<PK, IDENTITY>>
    --
    * code : VARCHAR(100) <<UK>>
    * name : VARCHAR(100) <<UK>>
}

entity "role_permissions" as role_permissions {
    * role_id : INTEGER <<PK, FK>>
    * permission_id : INTEGER <<PK, FK>>
    --
    * scope : permission_scope_enum
}

entity "staff_profiles" as staff_profiles {
    * user_id : UUID <<PK, FK>>
    --
      warehouse_id : UUID <<FK>>
    * employee_no : VARCHAR(20) <<UK>>
    * created_at : TIMESTAMPTZ = NOW()
    * updated_at : TIMESTAMPTZ = NOW()
}

entity "delivery_zones" as delivery_zones {
    * id : INTEGER <<PK, IDENTITY>>
    --
    * name : VARCHAR(100) <<UK>>
    * is_serviceable : BOOLEAN = FALSE
    * created_at : TIMESTAMPTZ = NOW()
    * updated_at : TIMESTAMPTZ = NOW()
}

entity "governorates" as governorates {
    * id : INTEGER <<PK, IDENTITY>>
    --
    * name : VARCHAR(100) <<UK>>
    * code : VARCHAR(5) <<UK>>
    * is_active : BOOLEAN = FALSE
    * created_at : TIMESTAMPTZ = NOW()
    * updated_at : TIMESTAMPTZ = NOW()
}

entity "areas" as areas {
    * id : BIGINT <<PK, IDENTITY>>
    --
    * governorate_id : INTEGER <<FK>>
    delivery_zone_id : INTEGER <<FK>>
    * name : VARCHAR(100)
    google_place_id : TEXT <<UK>>
    * created_at : TIMESTAMPTZ = NOW()
    * updated_at : TIMESTAMPTZ = NOW()
}

entity "addresses" as addresses {
    * id : UUID <<PK>> = gen_random_uuid()
    --
    * user_id : UUID <<FK>>
    * area_id : BIGINT <<FK>>
    * label : VARCHAR(50)
    * address_line : VARCHAR(500)
    building : VARCHAR(100)
    * floor_no : SMALLINT
    * elevator_type : elevator_type_enum
    * property_type : property_type_enum
    * latitude : DECIMAL(9,6)
    * longitude : DECIMAL(9,6)
    google_place_id : TEXT
    access_notes : TEXT
    * created_at : TIMESTAMPTZ = NOW()
    * updated_at : TIMESTAMPTZ = NOW()
}

entity "services" as services {
    * id : INTEGER <<PK, IDENTITY>>
    --
    * name_ar : VARCHAR(150)
    * name_en : VARCHAR(150)
    * description : TEXT
    * slug : VARCHAR(150) <<UK>>
    * display_order : INTEGER
      image_file_id : UUID <<FK>>
    * is_active : BOOLEAN = FALSE
    * created_at : TIMESTAMPTZ = NOW()
    * updated_at : TIMESTAMPTZ = NOW()
}


entity "service_components" as service_components {
    * id : INTEGER <<PK, IDENTITY>>
    --
    * code : VARCHAR(50) <<UK>>
    * name_ar : VARCHAR(150)
    * name_en : VARCHAR(150)
    * description : TEXT
    * created_at : TIMESTAMPTZ = NOW()
    * updated_at : TIMESTAMPTZ = NOW()
}


entity "system_settings" as system_settings {
    * setting_key : VARCHAR(100) <<PK>>
    --
    * setting_value : JSONB
    * created_at : TIMESTAMPTZ = NOW()
    * updated_at : TIMESTAMPTZ = NOW()
}

entity "packages" as packages {
    * id : INTEGER <<PK, IDENTITY>>
    --
    * service_id : INTEGER <<FK>>
    * code : VARCHAR(50) <<UK>>
    * name_ar : VARCHAR(150)
    * name_en : VARCHAR(150)
    * description : TEXT
    --
      property_category : package_property_category_enum
      min_area_m2 : DECIMAL(10,2)
      max_area_m2 : DECIMAL(10,2)
      min_rooms : INTEGER
      max_rooms : INTEGER
    * inspection_required : BOOLEAN
    --
    * included_boxes : INTEGER
    * included_trips : INTEGER
    * included_rental_days : INTEGER
    * includes_packing : BOOLEAN
    * includes_disassembly : BOOLEAN
    * includes_assembly : BOOLEAN
    * includes_arrangement : BOOLEAN
    --
    * display_order : INTEGER
      image_file_id : UUID <<FK>>
    * is_active : BOOLEAN = FALSE
    * created_at : TIMESTAMPTZ = NOW()
    * updated_at : TIMESTAMPTZ = NOW()
}


entity "price_rates" as price_rates {
    * id : UUID <<PK>> = gen_random_uuid()
    --
    * rate_type : VARCHAR(50)
      component_id : INTEGER <<FK>>
      service_id : INTEGER <<FK>>
      package_id : INTEGER <<FK>>
      delivery_zone_id : INTEGER <<FK>>
    * amount : DECIMAL(19,4)
    * currency_code : CHAR(3)
    * pricing_unit : pricing_unit_enum
    * effective_from : TIMESTAMPTZ
      effective_to : TIMESTAMPTZ
    * created_at : TIMESTAMPTZ = NOW()
    * updated_at : TIMESTAMPTZ = NOW()
}


entity "tax_rates" as tax_rates {
    * id : UUID <<PK>> = gen_random_uuid()
    --
    * code : VARCHAR(50)
    * name : VARCHAR(150)
    * rate_percent : DECIMAL(7,4)
    * effective_from : TIMESTAMPTZ
      effective_to : TIMESTAMPTZ
    * created_at : TIMESTAMPTZ = NOW()
    * updated_at : TIMESTAMPTZ = NOW()
}

entity "orders" as orders {
    * id : UUID <<PK>> = gen_random_uuid()
    --
    * order_number : VARCHAR(30) <<UK>>
    * customer_id : UUID <<FK>>
    * created_by : UUID <<FK>>
    * service_id : INTEGER <<FK>>
      package_id : INTEGER <<Composite FK>>
      warehouse_id : UUID <<FK>>
    * status : order_status_enum = DRAFT
      accepted_quote_id : UUID <<Composite FK>>
' PROPOSED (Rev.2): typed draft request (component selections, storage terms); schema_version inside
    * request_config : JSONB = '{}'
      customer_notes : TEXT
      internal_notes : TEXT
      confirmed_at : TIMESTAMPTZ
      completed_at : TIMESTAMPTZ
      closed_at : TIMESTAMPTZ
      cancelled_at : TIMESTAMPTZ
' V38 RC2 (ADR-MVP-04, Features 07/19): actual temporary-storage completion evidence; both NULL or both NOT NULL (see orders note)
      storage_completed_at : TIMESTAMPTZ
      storage_completed_by : UUID <<FK>>
    * version : INTEGER = 1
    * created_at : TIMESTAMPTZ = NOW()
    * updated_at : TIMESTAMPTZ = NOW()
}


entity "order_status_history" as order_status_history {
    * id : UUID <<PK>> = gen_random_uuid()
    --
    * order_id : UUID <<FK>>
    * from_status : order_status_enum
    * to_status : order_status_enum
    * action_code : VARCHAR(50)
      changed_by : UUID <<FK>>
    * actor_type : workflow_actor_type_enum
      reason : TEXT
    * order_version : INTEGER
    * changed_at : TIMESTAMPTZ = NOW()
}

entity "warehouses" as warehouses {
    * id : UUID <<PK>> = gen_random_uuid()
    --
    * area_id : BIGINT <<FK>>
    * code : VARCHAR(30) <<UK>>
    * name : VARCHAR(150)
    * address_line : VARCHAR(500)
      latitude : DECIMAL(9,6)
      longitude : DECIMAL(9,6)
    * is_active : BOOLEAN = FALSE
    * created_at : TIMESTAMPTZ = NOW()
    * updated_at : TIMESTAMPTZ = NOW()
}


entity "boxes" as boxes {
    * id : UUID <<PK>> = gen_random_uuid()
    --
    * warehouse_id : UUID <<FK>>
    * internal_code : VARCHAR(50) <<UK>>
    * qr_code_value : VARCHAR(43) <<UK>>
    * status : box_status_enum
      purchased_on : DATE
    * created_at : TIMESTAMPTZ = NOW()
    * updated_at : TIMESTAMPTZ = NOW()
}

entity "box_reservations" as box_reservations {
    * id : UUID <<PK>> = gen_random_uuid()
    --
    * order_id : UUID <<FK>>
    * warehouse_id : UUID <<FK>>
    * quantity : INTEGER
    * released_quantity : INTEGER = 0
    * rental_start_at : TIMESTAMPTZ
    * rental_end_at : TIMESTAMPTZ
    * blocked_from : TIMESTAMPTZ
    * blocked_until : TIMESTAMPTZ
    * status : box_reservation_status_enum = CONFIRMED
    * created_at : TIMESTAMPTZ = NOW()
    * updated_at : TIMESTAMPTZ = NOW()
}

entity "box_reservation_allocations" as box_reservation_allocations {
    * id : UUID <<PK>> = gen_random_uuid()
    --
    * reservation_id : UUID <<FK>>
    * box_id : UUID <<FK>>
    * allocated_at : TIMESTAMPTZ = NOW()
    * allocated_by : UUID <<FK>>
      released_at : TIMESTAMPTZ
      released_by : UUID <<FK>>
      release_type : allocation_release_type_enum
}


entity "order_stops" as order_stops {
    * id : UUID <<PK>> = gen_random_uuid()
    --
    * order_id : UUID <<FK>>
      address_id : UUID <<FK>>
    * sequence_no : INTEGER
    * stop_type : order_stop_type_enum
    * address_snapshot : JSONB
      contact_name : VARCHAR(200)
      contact_phone : VARCHAR(16)
      window_start_at : TIMESTAMPTZ
      window_end_at : TIMESTAMPTZ
    * created_at : TIMESTAMPTZ = NOW()
    * updated_at : TIMESTAMPTZ = NOW()
}

entity "order_box_details" as order_box_details {
    * order_id : UUID <<PK, FK>>
    --
    * quantity : INTEGER
    * created_at : TIMESTAMPTZ = NOW()
    * updated_at : TIMESTAMPTZ = NOW()
}


entity "order_tasks" as order_tasks {
    * id : UUID <<PK>> = gen_random_uuid()
    --
    * order_id : UUID <<FK>>
      order_stop_id : UUID <<Composite FK>>
    * task_type : VARCHAR(50)
    * phase : order_task_phase_enum
    * sequence_no : INTEGER
    * status : order_task_status_enum = PENDING
    * task_config : JSONB
' PROPOSED (Rev.2): typed checklist result, separate from agreed task_config (Feature 16)
      execution_result : JSONB
      scheduled_start_at : TIMESTAMPTZ
      scheduled_end_at : TIMESTAMPTZ
      arrived_at : TIMESTAMPTZ
      started_at : TIMESTAMPTZ
      finished_at : TIMESTAMPTZ
      notes : TEXT
    * created_at : TIMESTAMPTZ = NOW()
    * updated_at : TIMESTAMPTZ = NOW()
}


entity "quotes" as quotes {
    * id : UUID <<PK>> = gen_random_uuid()
    --
    * order_id : UUID <<FK>>
    * quote_no : INTEGER
    * service_id : INTEGER <<FK>>
      package_id : INTEGER <<Composite FK>>
    * base_order_version : INTEGER
    * quote_type : quote_type_enum
    * status : quote_status_enum = ACTIVE
    * request_snapshot : JSONB
    * request_hash : CHAR(64)
      package_snapshot : JSONB
    * components_snapshot : JSONB
    * pricing_engine_version : VARCHAR(50)
    * currency_code : CHAR(3)
    * subtotal : DECIMAL(19,4)
    * surcharge_total : DECIMAL(19,4)
    * discount_total : DECIMAL(19,4)
    * tax_total : DECIMAL(19,4)
    * service_total : DECIMAL(19,4)
    * deposit_total : DECIMAL(19,4)
    * grand_total : DECIMAL(19,4)
    * expires_at : TIMESTAMPTZ
      accepted_at : TIMESTAMPTZ
      accepted_by : UUID <<FK>>
      acceptance_snapshot : JSONB
    * created_at : TIMESTAMPTZ = NOW()
    * updated_at : TIMESTAMPTZ = NOW()
}
entity "quote_lines" as quote_lines {
    * id : UUID <<PK>> = gen_random_uuid()
    --
    * quote_id : UUID <<FK>>
    * line_no : INTEGER
    * line_type : quote_line_type_enum
' PROPOSED (Rev.2 6.1): typed provenance replaces pricing_rule_id based ck_ql_sources
    * source_type : quote_line_source_enum
      rate_type : VARCHAR(50)
      price_rate_id : UUID <<FK>>
      tax_rate_id : UUID <<FK>>
      target_line_id : UUID <<Composite FK>>
    * description_snapshot : TEXT
      pricing_unit : pricing_unit_enum
      quantity : DECIMAL(19,4)
      unit_price : DECIMAL(19,4)
    * line_total : DECIMAL(19,4)
    * calculation_snapshot : JSONB
}
enum quote_line_type_enum {
    BASE
    SURCHARGE
    DISCOUNT
    TAX
    DEPOSIT
}
' PROPOSED (Rev.2 6.1): CODE/MANUAL/RATE/TAX provenance
enum quote_line_source_enum {
    RATE
    CODE
    MANUAL
    TAX
}

enum order_status_enum {
    DRAFT
    AWAITING_INSPECTION
    AWAITING_APPROVAL
    CONFIRMED
    SCHEDULED
    IN_PROGRESS
    RETURN_INSPECTION
    COMPLETED
    CLOSED
    CANCELLED
}


entity "order_property_details" as order_property_details {
    * order_id : UUID <<PK, FK>>
    --
      area_m2 : DECIMAL(10,2)
      rooms_count : INTEGER
    * created_at : TIMESTAMPTZ = NOW()
    * updated_at : TIMESTAMPTZ = NOW()
}

entity "order_transport_details" as order_transport_details {
    * order_id : UUID <<PK, FK>>
    --
    * transport_mode : transport_mode_enum
      trip_count : INTEGER
    * created_at : TIMESTAMPTZ = NOW()
    * updated_at : TIMESTAMPTZ = NOW()
}

entity "order_inspections" as order_inspections {
    * id : UUID <<PK>> = gen_random_uuid()
    --
    * task_id : UUID <<FK>>
    * base_order_version : INTEGER
    * status : order_inspection_status_enum = DRAFT
    * scope_snapshot : JSONB
      result_snapshot : JSONB
      inspected_by : UUID <<FK>>
      submitted_at : TIMESTAMPTZ
      reviewed_by : UUID <<FK>>
      reviewed_at : TIMESTAMPTZ
      review_notes : TEXT
    * created_at : TIMESTAMPTZ = NOW()
    * updated_at : TIMESTAMPTZ = NOW()
}

enum order_inspection_status_enum {
    DRAFT
    SUBMITTED
    APPROVED
    REJECTED
    VOIDED
}

' Resource entities

entity "inventory_movements" as inventory_movements {
    * id : UUID <<PK>>
    --
    * box_id : UUID <<FK>>
    * sequence_no : INTEGER
    * movement_type : inventory_movement_type_enum
      allocation_id : UUID <<FK>>
      handover_id : UUID <<FK>>
      inspection_line_id : UUID <<FK>>
      from_status : box_status_enum
    * to_status : box_status_enum
      from_warehouse_id : UUID <<FK>>
    * to_warehouse_id : UUID <<FK>>
      recorded_by : UUID <<FK>>
      reason : TEXT
    * occurred_at : TIMESTAMPTZ = NOW()
}
entity "box_handovers" as box_handovers {
    * id : UUID <<PK>>
    --
    * reservation_id : UUID <<FK>>
    * task_id : UUID <<FK>>
    * performed_by : UUID <<FK>>
    * handover_type : box_handover_type_enum
    * expected_quantity : INTEGER
      notes : TEXT
    * performed_at : TIMESTAMPTZ = NOW()
}
entity "box_inspections" as box_inspections {
    * id : UUID <<PK>>
    --
    * inspection_type : box_inspection_type_enum = ORIGINAL
      original_inspection_id : UUID <<FK>>
    * return_handover_id : UUID <<FK>>
    * task_id : UUID <<FK>>
    * inspected_by : UUID <<FK>>
      approved_by : UUID <<FK>>
    * status : box_inspection_status_enum = DRAFT
    * scope_snapshot : JSONB
      notes : TEXT
    * started_at : TIMESTAMPTZ = NOW()
      approved_at : TIMESTAMPTZ
}
entity "box_inspection_lines" as box_inspection_lines {
    * id : UUID <<PK>>
    --
      previous_line_id : UUID <<FK>>
      outcome_revision : INTEGER
    * inspection_id : UUID <<FK>>
    * allocation_id : UUID <<FK>>
    * result : box_inspection_result_enum
' PROPOSED (Rev.2): fixed validated reason code defined in backend; replaces damage_reasons FK
      reason_code : VARCHAR(50)
      deposit_amount_snapshot : DECIMAL(19,4)
      deduction_amount : DECIMAL(19,4)
      deduction_snapshot : JSONB
      notes : TEXT
    * created_at : TIMESTAMPTZ = NOW()
    * updated_at : TIMESTAMPTZ = NOW()
}
entity "box_content_items" as box_content_items {
    * id : UUID <<PK>> = gen_random_uuid()
    --
    * allocation_id : UUID <<FK>>
    * name : VARCHAR(200)
    * created_by : UUID <<FK>>
    * updated_by : UUID <<FK>>
    * created_at : TIMESTAMPTZ = NOW()
    * updated_at : TIMESTAMPTZ = NOW()
}

entity "financial_corrections" as financial_corrections {
    * id : UUID <<PK>> = gen_random_uuid()
    --
    * order_id : UUID <<FK>>
    * correction_type : financial_correction_type_enum
    * status : financial_correction_status_enum = PENDING
    --
      payment_id : UUID <<FK>>
      refund_id : UUID <<FK>>
      deposit_transaction_id : UUID <<FK>>
      inspection_line_id : UUID <<FK>>
      corrected_inspection_line_id : UUID <<FK>>
      previous_correction_id : UUID <<FK>>
    --
    * corrected_amount : DECIMAL(19,4)
    * currency_code : CHAR(3)
    * reason : TEXT
    * evidence_snapshot : JSONB
    --
    * requested_by : UUID <<FK>>
    * requested_at : TIMESTAMPTZ = NOW()
      reviewed_by : UUID <<FK>>
      reviewed_at : TIMESTAMPTZ
      rejection_reason : TEXT
      posted_at : TIMESTAMPTZ
    * operation_key : VARCHAR(200) <<UK>>
}
enum box_inspection_type_enum {
    ORIGINAL
    CORRECTION
}

enum financial_correction_type_enum {
    PAYMENT_RECORD
    REFUND_RECORD
    DEPOSIT_DEDUCTION
}

enum financial_correction_status_enum {
    PENDING
    POSTED
    REJECTED
}

entity "operational_issues" as operational_issues {
    * id : UUID <<PK>> = gen_random_uuid()
    --
      order_id : UUID <<FK>>
      task_id : UUID <<FK>>
    * issue_type : VARCHAR(50)
    * status : operational_issue_status_enum = OPEN
    * details : JSONB
      resolution : JSONB
      deduplication_key : VARCHAR(200)
      base_order_version : INTEGER
      opened_by : UUID <<FK>>
      assigned_to : UUID <<FK>>
      resolved_by : UUID <<FK>>
      resolved_at : TIMESTAMPTZ
    * created_at : TIMESTAMPTZ = NOW()
    * updated_at : TIMESTAMPTZ = NOW()
}

enum operational_issue_status_enum {
    OPEN
    RESOLVED
    DISMISSED
}


enum box_inspection_result_enum {
    GOOD
    DAMAGED
    LOST
    NOT_RETURNED
}

enum box_inspection_status_enum {
    DRAFT
    APPROVED
    VOIDED
}

enum box_handover_type_enum {
    DELIVERY
    RETURN
}

enum inventory_movement_type_enum {
    REGISTERED
    ALLOCATED
    UNASSIGNED
    REPLACED
    DELIVERED
    RETURNED
    WAREHOUSE_RECEIVED
    RELEASED
    MARKED_DAMAGED
    MARKED_MISSING
    FOUND
    MAINTENANCE_STARTED
    RESTORED
    TRANSFERRED
    RETIRED
    CORRECTION
}

enum allocation_release_type_enum {
    UNASSIGNED
    REPLACED
    CANCELLED_BEFORE_DELIVERY
    RETURN_SETTLED
    LOSS_SETTLED
}

enum box_reservation_status_enum {
    CONFIRMED
    ACTIVE
    RELEASED
    CANCELLED
}

enum box_status_enum {
    AVAILABLE
    ASSIGNED
    DELIVERED
    PENDING_INSPECTION
    DAMAGED
    UNDER_MAINTENANCE
    MISSING
    RETIRED
}

enum quote_type_enum {
    ESTIMATE
    FINAL
}

enum quote_status_enum {
    ACTIVE
    ACCEPTED
    REJECTED
    EXPIRED
    SUPERSEDED
}


enum order_task_phase_enum {
    PRE_CONFIRMATION
    SERVICE_EXECUTION
    CLOSURE
}

enum order_task_status_enum {
    PENDING
    SCHEDULED
    IN_PROGRESS
    COMPLETED
    FAILED
    SKIPPED
    CANCELLED
}


enum transport_mode_enum {
    TRIP_BASED
    STANDARD
}

enum order_stop_type_enum {
    BOX_DELIVERY
    BOX_RETURN_PICKUP
    PICKUP
    DROPOFF
}

enum workflow_actor_type_enum {
    USER
    SYSTEM
}


' V38 RC2: PER_CAPACITY_DAY removed (storage capacity management removed, Features 07/11); migration precondition in price_rates note
enum pricing_unit_enum {
    FIXED
    PER_UNIT
    PER_DAY
    PER_PERIOD
    PER_UNIT_DAY
    PER_KM
    PER_TRIP
    PER_HOUR
    PER_SQUARE_METER
}

enum UserStatus {
    ACTIVE
    SUSPENDED
    DEACTIVATED
}

enum permission_scope_enum {
    ALL
    OWN
    WAREHOUSE
    ASSIGNED
    TEAM
}


enum package_property_category_enum {
    HOME
    OFFICE
}


enum elevator_type_enum {
    NONE
    PASSENGER
    FREIGHT
}

enum property_type_enum {
    APARTMENT
    HOUSE
    VILLA
    OFFICE
    WAREHOUSE
    SHOP
    OTHER
}

' Shared infrastructure, finance and resource entities (MVP-revised from V37)

entity "files" as files {
    * id : UUID <<PK>> = gen_random_uuid()
    --
      uploaded_by : UUID <<FK>>
    * storage_key : VARCHAR(500) <<UK>>
    * mime_type : VARCHAR(100)
    * size_bytes : BIGINT
    * checksum : CHAR(64)
    * purpose : VARCHAR(50)
    * status : file_status_enum = PENDING
    * created_at : TIMESTAMPTZ = NOW()
      uploaded_at : TIMESTAMPTZ
      deleted_at : TIMESTAMPTZ
}


entity "invoices" as invoices {
    * id : UUID <<PK>> = gen_random_uuid()
    --
    * invoice_number : VARCHAR(40) <<UK>>
    * order_id : UUID <<FK>>
      quote_id : UUID <<Composite FK>>
      parent_invoice_id : UUID <<Composite FK>>
    * invoice_type : invoice_type_enum
    * status : invoice_status_enum = DRAFT
    * currency_code : CHAR(3)
    * service_total : DECIMAL(19,4)
    * deposit_amount_snapshot : DECIMAL(19,4) = 0
    * event_key : VARCHAR(200) <<UK>>
    * billing_snapshot : JSONB
      issued_by : UUID <<FK>>
      issued_at : TIMESTAMPTZ
    * created_at : TIMESTAMPTZ = NOW()
    * updated_at : TIMESTAMPTZ = NOW()
}

entity "invoice_lines" as invoice_lines {
    * id : UUID <<PK>> = gen_random_uuid()
    --
    * invoice_id : UUID <<FK>>
      quote_line_id : UUID <<FK>>
    * line_no : INTEGER
    * line_type : quote_line_type_enum
    * description_snapshot : TEXT
      pricing_unit : pricing_unit_enum
      quantity : DECIMAL(19,4)
      unit_price : DECIMAL(19,4)
    * line_total : DECIMAL(19,4)
    * calculation_snapshot : JSONB
}

entity "payments" as payments {
    * id : UUID <<PK>> = gen_random_uuid()
    --
    * order_id : UUID <<FK>>
      invoice_id : UUID <<Composite FK>>
    * received_by : UUID <<FK>>
    * purpose : payment_purpose_enum
    * amount : DECIMAL(19,4)
    * currency_code : CHAR(3)
    * operation_key : VARCHAR(200) <<UK>>
    * paid_at : TIMESTAMPTZ = NOW()
}


entity "deposit_settlements" as deposit_settlements {
    * id : UUID <<PK>> = gen_random_uuid()
    --
    * order_id : UUID <<FK>> <<UK>>
    * approved_by : UUID <<FK>>
    * status : deposit_settlement_status_enum = APPROVED
    * held_amount : DECIMAL(19,4)
    * total_deductions : DECIMAL(19,4)
    * refund_amount : DECIMAL(19,4)
    * calculation_snapshot : JSONB
    * approved_at : TIMESTAMPTZ = NOW()
      completed_at : TIMESTAMPTZ
}

entity "refunds" as refunds {
    * id : UUID <<PK>> = gen_random_uuid()
    --
      financial_correction_id : UUID <<FK>>
    * payment_id : UUID <<FK>>
      settlement_id : UUID <<FK>>
      credit_invoice_id : UUID <<FK>>
    * processed_by : UUID <<FK>>
    * refund_type : refund_type_enum
    * status : refund_status_enum = PENDING
    * amount : DECIMAL(19,4)
    * operation_key : VARCHAR(200) <<UK>>
      failure_reason : TEXT
      processed_at : TIMESTAMPTZ
    * created_at : TIMESTAMPTZ = NOW()
}

entity "deposit_transactions" as deposit_transactions {
    * id : UUID <<PK>> = gen_random_uuid()
    --
    * order_id : UUID <<FK>>
      financial_correction_id : UUID <<FK>> <<UK>>
      payment_id : UUID <<FK>> <<UK>>
      refund_id : UUID <<FK>> <<UK>>
      inspection_line_id : UUID <<FK>> <<UK>>
      reversal_of_id : UUID <<FK>> <<UK>>
      created_by : UUID <<FK>>
    * transaction_type : deposit_transaction_type_enum
    * amount : DECIMAL(19,4)
      reason : TEXT
    * operation_key : VARCHAR(200) <<UK>>
    * posted_at : TIMESTAMPTZ = NOW()
}


entity "teams" as teams {
    * id : UUID <<PK>> = gen_random_uuid()
    --
    * lead_user_id : UUID <<FK>>
    * warehouse_id : UUID <<FK>>
    * code : VARCHAR(50) <<UK>>
    * name : VARCHAR(150)
    * is_active : BOOLEAN = FALSE
    * created_at : TIMESTAMPTZ = NOW()
    * updated_at : TIMESTAMPTZ = NOW()
}


entity "vehicles" as vehicles {
    * id : UUID <<PK>> = gen_random_uuid()
    --
    * warehouse_id : UUID <<FK>>
    * plate_no : VARCHAR(40) <<UK>>
    * status : vehicle_status_enum = MAINTENANCE
    * created_at : TIMESTAMPTZ = NOW()
    * updated_at : TIMESTAMPTZ = NOW()
}

entity "task_assignments" as task_assignments {
    * id : UUID <<PK>> = gen_random_uuid()
    --
    * task_id : UUID <<FK>>
      team_id : UUID <<FK>>
    * assignee_user_id : UUID <<FK>>
      vehicle_id : UUID <<FK>>
' V38 RC2 (ADR-MVP-03): assigned_by is NULL only for SYSTEM (automatic) assignments; see task_assignments note
      assigned_by : UUID <<FK>>
    * actor_type : workflow_actor_type_enum
    * start_at : TIMESTAMPTZ
    * end_at : TIMESTAMPTZ
    * status : task_assignment_status_enum = SCHEDULED
    * created_at : TIMESTAMPTZ = NOW()
    * updated_at : TIMESTAMPTZ = NOW()
}

entity "notifications" as notifications {
    * id : UUID <<PK>> = gen_random_uuid()
    --
    * user_id : UUID <<FK>>
      order_id : UUID <<FK>>
    * channel : notification_channel_enum = IN_APP
    * template_code : VARCHAR(100)
    * payload : JSONB
    * status : notification_status_enum = PENDING
    * deduplication_key : VARCHAR(200) <<UK>>
    * retry_count : INTEGER = 0
    * scheduled_at : TIMESTAMPTZ = NOW()
      lease_until : TIMESTAMPTZ
      sent_at : TIMESTAMPTZ
      read_at : TIMESTAMPTZ
      last_error_code : VARCHAR(100)
    * created_at : TIMESTAMPTZ = NOW()
    * updated_at : TIMESTAMPTZ = NOW()
}

entity "idempotency_keys" as idempotency_keys {
    * id : UUID <<PK>> = gen_random_uuid()
    --
      user_id : UUID <<FK>>
    * actor_key : VARCHAR(120)
    * scope : VARCHAR(100)
    * request_key : VARCHAR(200)
    * request_hash : CHAR(64)
    * status : idempotency_status_enum = IN_PROGRESS
      response_status : INTEGER
      response_body : JSONB
    * expires_at : TIMESTAMPTZ
    * created_at : TIMESTAMPTZ = NOW()
      completed_at : TIMESTAMPTZ
}

entity "audit_logs" as audit_logs {
    * id : UUID <<PK>> = gen_random_uuid()
    --
      actor_id : UUID <<FK>>
    * actor_type : workflow_actor_type_enum
    * action : VARCHAR(100)
    * entity_type : VARCHAR(100)
      entity_id : VARCHAR(200)
      before_value : JSONB
      after_value : JSONB
      ip_address : INET
      request_id : VARCHAR(100)
    * created_at : TIMESTAMPTZ = NOW()
}

enum file_status_enum {
    PENDING
    READY
    REJECTED
    DELETED
}

enum invoice_type_enum {
    ORDER
    DEBIT_NOTE
    CREDIT_NOTE
}

enum invoice_status_enum {
    DRAFT
    ISSUED
    VOID
}

enum payment_purpose_enum {
    SERVICE
    DEPOSIT
}


enum deposit_settlement_status_enum {
    APPROVED
    COMPLETED
}

enum refund_type_enum {
    DEPOSIT
    CANCELLATION
    ADJUSTMENT
    OVERPAYMENT
}

enum refund_status_enum {
    PENDING
    COMPLETED
    FAILED
    CANCELLED
}

enum deposit_transaction_type_enum {
    COLLECT
    DEDUCT_DAMAGE
    DEDUCT_LOSS
    REFUND
    REVERSAL
    CORRECTION_INCREASE
    CORRECTION_DECREASE
}


enum vehicle_status_enum {
    ACTIVE
    MAINTENANCE
    RETIRED
}

enum task_assignment_status_enum {
    SCHEDULED
    IN_PROGRESS
    DONE
    CANCELLED
}

enum notification_channel_enum {
    IN_APP
    EMAIL
    SMS
    PUSH
    WHATSAPP
}

enum notification_status_enum {
    PENDING
    SENDING
    SENT
    FAILED
}

enum idempotency_status_enum {
    IN_PROGRESS
    COMPLETED
}

roles ||--o{ users : assigned_to
users ||--o| staff_profiles : has
warehouses |o--o{ staff_profiles : assigned
roles ||--o{ role_permissions : grants
permissions ||--o{ role_permissions : included_in
governorates ||--o{ areas : contains
delivery_zones |o--o{ areas : covers
areas ||--o{ addresses : contains
users ||--o{ addresses : owns
addresses |o--o{ order_stops : source
orders ||--o{ order_stops : has
orders ||--o| order_box_details : has
orders ||--o| order_transport_details : has
orders ||--o| order_property_details : has
order_transport_details ..> transport_mode_enum : uses
files |o--o{ services : cover_image
services ||--o{ packages : offers
files |o--o{ packages : cover_image


delivery_zones |o--o{ price_rates : pricing

service_components |o--o{ price_rates : priced_by

packages |o--o{ price_rates : priced_by

services |o--o{ price_rates : priced_by


users ||--o{ orders : customer_owner
users ||--o{ orders : creator
users |o--o{ orders : storage_completed_by
services ||--o{ orders : ordered_service
packages |o--o{ orders : ordered_package
warehouses |o--o{ orders : responsible_warehouse
orders ..> order_status_enum : uses
quotes |o--o| orders : accepted_quote
orders ||--o{ quotes : offered_quotes
services ||--o{ quotes : quoted_service
packages |o--o{ quotes : quoted_package
users |o--o{ quotes : accepted_by


orders ||--o{ order_status_history : history
order_status_history ..> order_status_enum : uses
users |o--o{ order_status_history : changed_by


orders ||--o{ order_tasks : contains
order_stops |o--o{ order_tasks : performed_at


quotes ||--|{ quote_lines : breakdown
price_rates |o--o{ quote_lines : source_rate
tax_rates |o--o{ quote_lines : source_tax
quote_lines |o--o{ quote_lines : adjustments
quote_lines ..> quote_line_type_enum : uses
quote_lines ..> pricing_unit_enum : uses

areas ||--o{ warehouses : contains
warehouses ||--o{ boxes : holds
boxes ||--o{ box_reservation_allocations : allocated
boxes ||--|{ inventory_movements : tracked
warehouses |o--o{ inventory_movements : source
warehouses ||--o{ inventory_movements : destination
users |o--o{ inventory_movements : recorded_by
box_reservation_allocations |o--o{ inventory_movements : related
box_reservations ||--o{ box_handovers : handovers
order_tasks ||--o{ box_handovers : executes
users ||--o{ box_handovers : performed_by
box_handovers |o--o{ inventory_movements : evidence
box_handovers ..> box_handover_type_enum : uses
box_handovers ||--o{ box_inspections : inspected
order_tasks ||--o{ box_inspections : executes
users ||--o{ box_inspections : inspected_by
users |o--o{ box_inspections : approved_by
box_inspections ||--o{ box_inspection_lines : results
box_reservation_allocations ||--o{ box_inspection_lines : inspected
box_inspection_lines ..> box_inspection_result_enum : uses
box_inspections ..> box_inspection_status_enum : uses
box_inspection_lines |o--o{ inventory_movements : evidence
inventory_movements ..> box_status_enum : uses
inventory_movements ..> inventory_movement_type_enum : uses
boxes ..> box_status_enum : uses
warehouses ||--o{ box_reservations : commits
orders ||--o{ box_reservations : reserves
box_reservations ||--o{ box_reservation_allocations : allocates
users ||--o{ box_reservation_allocations : allocated_by
users |o--o{ box_reservation_allocations : released_by
box_reservation_allocations ..> allocation_release_type_enum : uses
box_reservations ..> box_reservation_status_enum : uses


orders ||--o{ financial_corrections : order_id

payments |o--o{ financial_corrections : payment_id

refunds |o--o{ financial_corrections : refund_id

deposit_transactions |o--o{ financial_corrections : deposit_transaction_id

box_inspection_lines |o--o{ financial_corrections : inspection_line_id

box_inspection_lines |o--o{ financial_corrections : corrected_inspection_line_id

financial_corrections |o--o{ financial_corrections : previous_correction_id

users ||--o{ financial_corrections : requested_by

users |o--o{ financial_corrections : reviewed_by

financial_corrections ..> financial_correction_type_enum : uses

financial_corrections ..> financial_correction_status_enum : uses

financial_corrections |o--o| deposit_transactions : financial_correction_id

financial_corrections |o--o{ refunds : financial_correction_id

' Enum dependencies (not foreign keys)
quotes ..> quote_type_enum : uses
quotes ..> quote_status_enum : uses
order_tasks ..> order_task_phase_enum : uses
order_tasks ..> order_task_status_enum : uses
order_stops ..> order_stop_type_enum : uses
order_status_history ..> workflow_actor_type_enum : uses
price_rates ..> pricing_unit_enum : uses
users ..> UserStatus : uses
role_permissions ..> permission_scope_enum : uses
addresses ..> elevator_type_enum : uses
addresses ..> property_type_enum : uses
packages ..> package_property_category_enum : uses


box_inspections |o--o{ box_inspections : original_inspection_id

box_inspections ..> box_inspection_type_enum : uses

box_inspection_lines |o--o{ box_inspection_lines : previous_line_id

orders |o--o{ operational_issues : issues
order_tasks |o--o{ operational_issues : related
users |o--o{ operational_issues : opened_by
users |o--o{ operational_issues : assigned_to
users |o--o{ operational_issues : resolved_by
operational_issues ..> operational_issue_status_enum : uses

users |o--o{ files : uploaded_by
files ..> file_status_enum : uses
orders ||--o{ invoices : order_id
quotes |o--o{ invoices : quote_id
invoices |o--o{ invoices : parent_invoice_id
invoices ..> invoice_type_enum : uses
invoices ..> invoice_status_enum : uses
users |o--o{ invoices : issued_by
invoices ||--o{ invoice_lines : invoice_id
quote_lines |o--o{ invoice_lines : quote_line_id
invoice_lines ..> quote_line_type_enum : uses
invoice_lines ..> pricing_unit_enum : uses
orders ||--o{ payments : order_id
invoices |o--o{ payments : invoice_id
users ||--o{ payments : received_by
payments ..> payment_purpose_enum : uses
orders ||--o| deposit_settlements : final_settlement
users ||--o{ deposit_settlements : approved_by
deposit_settlements ..> deposit_settlement_status_enum : uses
payments ||--o{ refunds : payment_id
deposit_settlements |o--o{ refunds : settlement_id
invoices |o--o{ refunds : credit_invoice_id
users ||--o{ refunds : processed_by
refunds ..> refund_type_enum : uses
refunds ..> refund_status_enum : uses
orders ||--o{ deposit_transactions : deposit_ledger
payments |o--o| deposit_transactions : payment_id
refunds |o--o| deposit_transactions : refund_id
box_inspection_lines |o--o| deposit_transactions : inspection_line_id
deposit_transactions |o--o| deposit_transactions : reversal_of_id
users |o--o{ deposit_transactions : created_by
deposit_transactions ..> deposit_transaction_type_enum : uses
users ||--o{ teams : lead_user_id
warehouses ||--o{ teams : warehouse_id
warehouses ||--o{ vehicles : warehouse_id
vehicles ..> vehicle_status_enum : uses
order_tasks ||--o{ task_assignments : task_id
teams |o--o{ task_assignments : team_id
users ||--o{ task_assignments : assignee_user_id
vehicles |o--o{ task_assignments : vehicle_id
users |o--o{ task_assignments : assigned_by
task_assignments ..> workflow_actor_type_enum : uses
task_assignments ..> task_assignment_status_enum : uses
users ||--o{ notifications : user_id
orders |o--o{ notifications : order_id
notifications ..> notification_channel_enum : uses
notifications ..> notification_status_enum : uses
users |o--o{ idempotency_keys : user_id
idempotency_keys ..> idempotency_status_enum : uses
users |o--o{ audit_logs : actor_id
audit_logs ..> workflow_actor_type_enum : uses

order_tasks ||--o{ order_inspections : assessments
users |o--o{ order_inspections : inspected_by
users |o--o{ order_inspections : reviewed_by
order_inspections ..> order_inspection_status_enum : uses
quote_lines ..> quote_line_source_enum : uses
box_reservation_allocations ||--o{ box_content_items : contains
users ||--o{ box_content_items : created_by
users ||--o{ box_content_items : updated_by


' note right of users
'     **Constraints and rules**
'     UNIQUE INDEX (LOWER(email))
'     UNIQUE (auth0_id), UNIQUE (phone)
'     Phone: E.164 shape; normalize verified contacts
'     Email normalized; no generic dot/plus stripping
'     Contact changes require verification before local update
'     First and last names nonblank
'     INDEX (role_id)
'     role_id -> roles.id: ON DELETE/UPDATE RESTRICT
'     Auth0 identity and JWT; no local password or sessions
'     Provision after verified email and phone
'     Single local role; protected requests check local status
'     No standard hard/soft delete; deactivation only
'     Centralized audit logging
'     Local account created only after verified email and phone
'     Customers self-register; staff accounts are created by Admin after identity verification (Feature 27)
'     No on-behalf customer creation or orders (Feature 21 removed); ADMIN requires MFA; last active ADMIN protected
'     Role or status change applies immediately to protected requests; affected assignments handled securely
'     No PENDING_VERIFICATION state; no registration source field
'     Customer manages credentials; staff never impersonates customer
'     Order consent separate from account creation; verified owner required
' end note

' note right of roles
'     Fixed codes: ADMIN, CUSTOMER, OPERATIONS,
'     INVENTORY, FIELD_TEAM_LEADER
'     CHECK (code IN approved fixed codes)
'     Name nonblank; unique Arabic name
'     Developer migrations only; runtime read-only
'     No guest role; no dynamic role creation
'     Five roles; FIELD_TEAM_LEADER is the field execution account
'     Field workers have no independent accounts in MVP
'     No FINANCE role. Financial capability grants pending owner approval; independent review remains mandatory.
'     Role codes immutable except approved developer migration
' end note

' note right of financial_corrections
'     21 fields; centralized financial correction management.
'
'     **Correction Types**
'     PAYMENT_RECORD: correct historical cash receipt.
'     REFUND_RECORD: correct historical cash payout.
'     DEPOSIT_DEDUCTION: correct approved deposit deduction.
'
'     **Lifecycle**
'     PENDING -> POSTED or REJECTED.
'     Approval and posting occur in one transaction.
'     PENDING and REJECTED corrections have no financial effect.
'     POSTED and REJECTED records are immutable.
'     Original financial records are never overwritten or deleted.
'
'     **Source Reference Rules**
'     PAYMENT_RECORD references payment_id only.
'     REFUND_RECORD references refund_id only.
'     DEPOSIT_DEDUCTION requires inspection_line_id
'     and corrected_inspection_line_id.
'     deposit_transaction_id is optional for DEPOSIT_DEDUCTION.
'     A deduction may be corrected even if no original
'     deduction transaction exists.
'     All referenced records must belong to the same order.
'     Currency must match the original financial context.
'     Inspection references must belong to the same allocation
'     and approved outcome revision chain.
'     corrected_inspection_line_id must be an approved outcome.
'     For DEPOSIT_DEDUCTION, inspection_line_id is the root approved outcome (revision 1).
'     The financial correction root never changes across revisions.
'     corrected_inspection_line_id must be in that same allocation chain and be the current effective approved outcome at posting.
'     The optional deposit_transaction_id must reference the original ordinary deduction of the same chain, never an unrelated correction movement.
'     The corrected deduction must match the effective resolved outcome and its frozen agreed tariff.
'     REFUND_RECORD may correct only a verified COMPLETED historical refund, not a pending, failed or cancelled request.
'     A NOT_RETURNED outcome does not establish a finalized corrected deduction.
'
'     **Correction Versioning**
'     previous_correction_id references the previous posted correction.
'     Previous correction must reference the same financial root.
'     Previous correction must be the current posted chain head.
'     No forks or cyclic references.
'     Multiple historical corrections are preserved.
'     Only one pending correction per financial root.
'     Only one first posted correction per financial root.
'
'     **Financial Rules**
'     corrected_amount is a replacement amount, not a delta.
'     corrected_amount may be zero but never negative.
'     Effective amount uses the latest POSTED correction.
'     If no posted correction exists, use the original amount.
'     Financial delta is calculated against the previous
'     effective amount or the original amount.
'     Deposit ledger impact must reconcile with amounts
'     already posted to the ledger.
'     Deposit impact is posted exactly once.
'     Zero ledger delta creates no ledger movement.
'     No double counting of corrections and ledger entries.
'     Service payment corrections do not affect deposit ledger.
'     Deposit deduction must respect the agreed per-box cap.
'     No fictitious cash receipts or refunds.
'     Actual cash movements use payments or refunds only.
'     No automatic debt creation from adverse corrections.
'
'     **Authorization**
'     Authorized employee requests correction.
'     Independent authorized manager reviews correction.
'     Requester cannot approve or reject own correction.
'     Reason and typed evidence_snapshot are mandatory.
'     Rejection requires a nonblank rejection reason.
'     Stale correction requests must be rejected and replaced.
'     A rejected or stale inspection-driven correction does not resolve its underlying discrepancy.
'     Track unresolved differences using operational_issues (SETTLEMENT_DISPUTE).
'     Block affected payouts and ordinary settlement until reconciled; CLOSED orders remain CLOSED.
'     A subsequent correction requires fresh evidence and current chain-head validation.
'     Audit all requests, approvals, rejections and postings.
'
'     **Order Closure**
'     Corrections are allowed after order closure.
'     CLOSED orders remain CLOSED.
'     Original deposit settlement remains immutable.
'     Outstanding financial obligations remain visible
'     until fully reconciled.
'     Additional actual payouts use refunds.
'
'     **Concurrency and Idempotency**
'     Lock order before approving or posting correction.
'     Revalidate financial root and previous correction.
'     Approval and ledger posting must be atomic.
'     operation_key is globally unique.
'     Prevent duplicate economic events across different keys.
'     All FKs ON DELETE/UPDATE RESTRICT.
'
'     **Check Constraints**
'
'     CONSTRAINT ck_fc_corrected_amount
'     CHECK (corrected_amount >= 0)
'
'     CONSTRAINT ck_fc_source_context
'     CHECK (
'         (
'             correction_type = 'PAYMENT_RECORD'
'             AND payment_id IS NOT NULL
'             AND refund_id IS NULL
'             AND deposit_transaction_id IS NULL
'             AND inspection_line_id IS NULL
'             AND corrected_inspection_line_id IS NULL
'         )
'         OR
'         (
'             correction_type = 'REFUND_RECORD'
'             AND refund_id IS NOT NULL
'             AND payment_id IS NULL
'             AND deposit_transaction_id IS NULL
'             AND inspection_line_id IS NULL
'             AND corrected_inspection_line_id IS NULL
'         )
'         OR
'         (
'             correction_type = 'DEPOSIT_DEDUCTION'
'             AND payment_id IS NULL
'             AND refund_id IS NULL
'             AND inspection_line_id IS NOT NULL
'             AND corrected_inspection_line_id IS NOT NULL
'         )
'     )
'
'     CONSTRAINT ck_fc_independent_reviewer
'     CHECK (
'         reviewed_by IS NULL
'         OR requested_by <> reviewed_by
'     )
'
'     CONSTRAINT ck_fc_previous_correction
'     CHECK (
'         previous_correction_id IS NULL
'         OR previous_correction_id <> id
'     )
'
'     CONSTRAINT ck_fc_status_context
'     CHECK (
'         (
'             status = 'PENDING'
'             AND reviewed_by IS NULL
'             AND reviewed_at IS NULL
'             AND posted_at IS NULL
'             AND rejection_reason IS NULL
'         )
'         OR
'         (
'             status = 'POSTED'
'             AND reviewed_by IS NOT NULL
'             AND reviewed_at IS NOT NULL
'             AND posted_at IS NOT NULL
'             AND rejection_reason IS NULL
'         )
'         OR
'         (
'             status = 'REJECTED'
'             AND reviewed_by IS NOT NULL
'             AND reviewed_at IS NOT NULL
'             AND posted_at IS NULL
'             AND rejection_reason IS NOT NULL
'             AND LENGTH(BTRIM(rejection_reason)) > 0
'         )
'     )
'
'     CONSTRAINT ck_fc_timestamps
'     CHECK (
'         (reviewed_at IS NULL OR reviewed_at >= requested_at)
'         AND
'         (posted_at IS NULL OR posted_at >= reviewed_at)
'     )
'
'     CONSTRAINT ck_fc_reason
'     CHECK (LENGTH(BTRIM(reason)) > 0)
'
'     **Unique Indexes**
'
'     CREATE UNIQUE INDEX uq_posted_correction_successor
'     ON financial_corrections (previous_correction_id)
'     WHERE previous_correction_id IS NOT NULL
'       AND status = 'POSTED';
'
'     CREATE UNIQUE INDEX uq_first_payment_correction
'     ON financial_corrections (payment_id)
'     WHERE correction_type = 'PAYMENT_RECORD'
'       AND previous_correction_id IS NULL
'       AND status = 'POSTED';
'
'     CREATE UNIQUE INDEX uq_first_refund_correction
'     ON financial_corrections (refund_id)
'     WHERE correction_type = 'REFUND_RECORD'
'       AND previous_correction_id IS NULL
'       AND status = 'POSTED';
'
'     CREATE UNIQUE INDEX uq_first_deduction_correction
'     ON financial_corrections (inspection_line_id)
'     WHERE correction_type = 'DEPOSIT_DEDUCTION'
'       AND previous_correction_id IS NULL
'       AND status = 'POSTED';
'
'     CREATE UNIQUE INDEX uq_pending_payment_correction
'     ON financial_corrections (payment_id)
'     WHERE correction_type = 'PAYMENT_RECORD'
'       AND status = 'PENDING';
'
'     CREATE UNIQUE INDEX uq_pending_refund_correction
'     ON financial_corrections (refund_id)
'     WHERE correction_type = 'REFUND_RECORD'
'       AND status = 'PENDING';
'
'     CREATE UNIQUE INDEX uq_pending_deduction_correction
'     ON financial_corrections (inspection_line_id)
'     WHERE correction_type = 'DEPOSIT_DEDUCTION'
'       AND status = 'PENDING';
'
'     UNIQUE (operation_key)
'
'     **Additional Indexes**
'     INDEX (order_id, status)
'     INDEX (requested_by)
'     INDEX (reviewed_by)
'     INDEX (payment_id)
'     INDEX (refund_id)
'     INDEX (deposit_transaction_id)
'     INDEX (inspection_line_id)
'     INDEX (corrected_inspection_line_id)
'     INDEX (previous_correction_id)
'
' end note

' note right of permissions
'     Fixed developer-managed permission registry
'     CHECK code matches ^[a-z][a-z0-9_]*([.][a-z][a-z0-9_]*)+$
'     Code and Arabic name unique; name nonblank
'     Immutable codes; exact action match; no wildcards
'     Runtime read-only; no admin grants
'     Action-level permissions; separate cash collection, deposit and reconciliation
'     New capability codes documented in companion; full registry pending module review
'     **Correction Permissions (developer-managed seed codes)**
'     inspection.correction.create
'     inspection.correction.approve
'     finance.correction.request
'     finance.correction.approve
'     finance.correction.reject
'     finance.correction.read
'     finance.correction.refund
'     Grants use approved seed migrations; no runtime grant editor.
'     Financial requester and reviewer must be distinct authorized users.
'     Validate operation scope and authorization; exact role grants remain pending module review.
' end note

' note right of role_permissions
'     Composite Primary Key:
'     (role_id, permission_id)

'     ON DELETE RESTRICT
'     ON UPDATE RESTRICT

'     Index: permission_id

'     Fixed Database RBAC
'     Developer Managed

'     One explicit scope per role-permission pair; no default
'     ALL / OWN / WAREHOUSE / ASSIGNED / TEAM (TEAM under review: team_members removed)
'     No implicit inheritance; default deny
'     NULL warehouse never implies ALL
'     Enforce resource-specific scope, including list/count/export
'     Code-owned seed/migration mappings (repeatable, no duplicates); no runtime grant-edit UI/API (ADR-MVP-01)
'     Exact permission matrix pending
'     CUSTOMER: OWN for private resources; catalog access separately scoped
'     OPERATIONS / INVENTORY: WAREHOUSE for warehouse-owned operations
'     FIELD_TEAM_LEADER: ASSIGNED for field tasks and related operations
'     Financial permissions: explicit grants to approved existing roles only; mapping pending; deny until approved.
'     ADMIN: explicit administrative permissions; no business-rule bypass
'     Pre-assignment warehouse routing and complete permission matrix pending
' end note

' note right of staff_profiles
'     One profile per staff user; no CUSTOMER profile
'     ADMIN: warehouse optional
'     OPERATIONS / INVENTORY / FIELD_TEAM_LEADER: warehouse required
'     Employee no: EMP- followed by six digits
'     CHECK (employee_no matches ^EMP-[0-9]{6}$)
'     DEFAULT: EMP- + six-digit padded nextval(employee_no_seq)
'     Sequence employee_no_seq: 1..999999, NO CYCLE
'     Immutable employee_no; no reuse
'     Customer and staff accounts are separate; no cross-category conversion
'     INDEX (warehouse_id)
'     All direct FKs: ON DELETE/UPDATE RESTRICT
'     Account status from users; no independent active flag
'     Centralized audit; no soft delete
'     FIELD_TEAM_LEADER warehouse required; access is ASSIGNED, not WAREHOUSE
'     No team_id or is_team_leader field; team assignments managed separately
'     Non-account field workers have no staff_profile in MVP
'     No job title: functional role comes from users.role_id (job_titles removed, Feature 27)
'     Warehouse transfer checks active tasks and assignments
'     Historical references preserved
' end note

' note right of delivery_zones
'     Admin Configurable Entity

'     General Service Coverage

'     Default Coverage: FALSE

'     Unique Arabic Name

'     Conditional Hard Delete

'     No Soft Delete

'     Centralized Audit Logging

'     Name nonblank; trimmed and unique
'     is_serviceable DEFAULT FALSE
'     Coverage changes apply to new operations
'     Confirmed orders remain unchanged
'     Hard delete only if disabled, unreferenced and never used
' end note

' note right of governorates
'     Fixed Country: Syria

'     Arabic Name Only

'     ISO 3166-2 Code

'     Default Status: Inactive

'     Admin Activation Control

'     No Hard Delete

'     No Soft Delete

'     Centralized Audit Logging

'     Reverse Geocoding Support

'     CHECK (code matches ^SY-[A-Z]{2}$)
'     Seed the 14 Syrian governorates via migrations
'     Code immutable; name nonblank
'     is_active DEFAULT FALSE
'     No admin create/delete; activation control
'     Coverage changes do not rewrite confirmed orders
' end note

' note right of areas
'     UNIQUE(governorate_id, name)
'     UNIQUE(google_place_id)

'     Google Maps Integration
'     Conditional Hard Delete
'     No Soft Delete
'     No Activation Flag

'     Name nonblank; optional place ID nonblank when present
'     INDEX (delivery_zone_id)
'     FKs: ON DELETE/UPDATE RESTRICT
'     Governorate immutable in ordinary API
'     Coverage = governorate.is_active AND zone.is_serviceable
'     NULL zone = not serviceable
'     No automatic area creation from geocoder
'     Conditional delete: unlinked, unreferenced, never used
'     BIGINT identifiers serialized as strings
' end note

' note right of addresses
'     Hard Delete
'     Mandatory coordinates
'     Mandatory area
'     No default address
'     No verification status

'     **Constraints and indexes**
'     Label and address_line nonblank; trim inputs
'     building and google_place_id optional, nonblank if present
'     floor_no BETWEEN -10 AND 200
'     latitude BETWEEN -90 AND 90
'     longitude BETWEEN -180 AND 180
'     access_notes NULL or trimmed length 1..1000
'     INDEX (user_id), INDEX (area_id)
'     FKs: ON DELETE/UPDATE RESTRICT
'     Immutable owner; CUSTOMER only; OWN scope
'     Local area verified before save; coverage checked at booking
'     Saved address may be outside coverage
'     Place ID reverified or cleared on coordinate change
'     Order/quote snapshots independent of saved address
'     Centralized audit logging
' end note

' note right of services
'     **Constraints**
'     --
'     PK (id)
'     UNIQUE (slug)
'     CHECK (display_order >= 0)
'     CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$')

'     **Indexes**
'     --
'     idx_services_image_file_id (image_file_id)

'     **Foreign Keys**
'     --
'     image_file_id -> files.id
'     ON DELETE RESTRICT
'     ON UPDATE RESTRICT

'     **Business Rules**
'     --
'     English slug only
'     Slug immutable; acts as the stable service code used by backend handlers
'     Inactive by default
'     No ordinary delete: four stable services; deactivate instead
'     Centralized audit logging

'     Backend-generated English slug from name_en
'     Manual slug override at creation only
'     Automatic duplicate suffix; reject manual collision
'     Names not unique; description Arabic marketing content
'     Commercial terms belong to price_rates, packages and accepted quote snapshots
'     Name, description, order, image and activation edited directly; no versioning or publishing workflow (Features 01, 26)
'     display_order nonunique; gaps of 10; order by display_order,id
'     Activation requires valid catalog configuration
'     Deactivation blocks new bookings, preserves confirmed orders
'     Booking mode and component selection rules are owned by code (booking_mode removed with service_versions)
' end note


' note right of service_components
'     **Unique Constraints**
'     --
'     UNIQUE (code)

'     **Check Constraints**
'     --
'     code matches UPPER_SNAKE_CASE
'     CHAR_LENGTH(BTRIM(name_ar)) > 0
'     CHAR_LENGTH(BTRIM(name_en)) > 0
'     description length BETWEEN 1 AND 2000
'     updated_at >= created_at

'     **Business Rules**
'     --
'     Developer-managed component registry
'     Immutable component identity and code
'     Admin-editable presentation metadata
'     Hybrid description strategy

'     No component category
'     No component activation flag

'     Immutable created_at
'     Row-level updated_at
'     Centralized audit logging

'     Permanent component registry
'     KEPT as the central component dictionary (explicit decision, Features 06/16/26); no dynamic execution behavior
'     Referenced by price_rates; draft selections live in orders.request_config, agreed ones in quote components_snapshot
'     No soft delete
'     No ordinary hard delete
'     Protected historical references

'     PK and UNIQUE(code) are the only required indexes
'     CHECK (code matches ^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$)
'     Code resolved through supported backend handler registry
'     Developer migrations register components
'     Admin edits names and general description only
'     Do not repurpose code or remove historical handler support
'     Global description is fallback; commercial terms frozen in accepted quote snapshots
'     Preserve commercial name/description snapshots
'     MVP registry: BOX_RENTAL, TRANSPORTATION, PACKING,
'     DISASSEMBLY, ASSEMBLY, ARRANGEMENT, TEMPORARY_STORAGE
'     CLEANING deferred; calculator, QR and inspection are not commercial components
'     Loading/unloading are TRANSPORTATION tasks; no separate registry codes
' end note


' note right of system_settings
'     **Primary Key**
'     --
'     PRIMARY KEY (setting_key)

'     **Check Constraints**
'     --
'     setting_key matches lower_snake_case
'     setting_value is not JSON null
'     updated_at >= created_at

'     **Indexes**
'     --
'     PRIMARY KEY (setting_key)
'     No additional indexes

'     **Relationships**
'     --
'     No direct foreign keys

'     **Business Rules**
'     --
'     Global operational settings only
'     Developer-managed setting registry
'     Admin-editable setting values
'     Immutable setting keys
'     Typed validation per setting
'     Migration-seeded values
'     Fail fast on missing required settings
'     No infrastructure secrets
'     No ordinary deletion
'     No retroactive commercial changes
'     Centralized audit logging
'     No dedicated cache initially
'     Calculator formula, coefficients and physical box/vehicle specifications are code constants (Feature 26 #10), not settings
'     Admin edits validated typed values only; every change audited with before/after values
'     No separate calculator version table in MVP
'     Snapshot calculator inputs, estimate and accepted quantity when used
'     Service-specific operational bounds live in code and typed package fields (service_version_components removed)
'     Proposed typed keys: quote expiry (quote_ttl_minutes), operating windows, simple cancellation policy,
'     currency and conditional tax policy; actual values pending; no general JSON editor
'     Operating windows editable by Admin; confirmed stops and tasks keep concrete timestamps (Feature 26 #9)
'     Storage: no storage tariff, extension rate, billing-day cutoff, timezone or rounding value is stored or assumed here; the agreed daily extension rate lives only in the accepted quote snapshot (ADR-MVP-04)
'     Pending typed policy keys for storage day counting and rounding: names and values not approved, none seeded with production defaults
' end note

' note right of packages
'     **Unique Constraints**
'     --
'     UNIQUE (id, service_id)
'     UNIQUE (code)

'     **Check Constraints**
'     --
'     display_order >= 0
'     code matches ^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$
'     Non-empty names and description
'     Positive finite area boundaries; non-negative room boundaries; maximum >= minimum
'     included_boxes, included_trips, included_rental_days >= 0
'     updated_at >= created_at

'     **Indexes**
'     --
'     PRIMARY KEY (id)
'     INDEX (service_id, display_order, id)
'     INDEX (image_file_id)

'     **Foreign Keys**
'     --
'     service_id -> services.id; image_file_id -> files.id
'     ON DELETE RESTRICT
'     ON UPDATE RESTRICT

'     **Business Rules**
'     --
'     Package versioning removed (Features 01, 06, 26): one current row per package
'     Replaces package_versions and package_version_components with typed fields
'     Four packages at launch: three HOME and one OFFICE; dynamic catalog, no database maximum
'     Admin edits name, description, eligibility, inclusions, inspection policy and activation directly
'     Price only in price_rates (package scope); package base price plus code-defined surcharges; no amounts here
'     Typed inclusions (boxes, trips, rental days, packing, disassembly, assembly, arrangement) map to code-supported component codes
'     Immutable service_id and code; created_at immutable; row-level updated_at
'     Deactivation blocks new orders and preserves confirmed orders
'     Accepted package terms frozen in quotes.package_snapshot; package edits never alter accepted agreements
'     Open quotes revalidated; a material change requires a new quote and explicit customer consent
'     NULL eligibility boundary means unrestricted for that boundary
'     HOME maps APARTMENT/HOUSE/VILLA; OFFICE maps OFFICE
'     PROPOSED (Rev.2): exact field set, code and inclusion field names pending physical design
'     Conditional hard delete only if never used and unreferenced
'     Centralized audit logging
' end note


' note right of warehouses
'     Revised: 10 fields; storage_capacity_m3 removed (Features 07, 11)
'     Required area_id BIGINT; FK RESTRICT; INDEX (area_id)
'     UNIQUE immutable UPPER_SNAKE_CASE code
'     Nonblank name and address; paired bounded coordinates
'     Active requires coordinates; default inactive
'     No storage-capacity guards; temporary storage is managed manually outside the system
'     Warehouse row is the serialization anchor for box reservations, allocations, stock and transfers (replaces box_stock); lock several warehouses in stable identity order
'     Inactive blocks new commitments, not existing obligations
'     Coverage not inferred from warehouse location alone
'     Delete only inactive never-used unreferenced warehouse
'     Audit and cross-aggregate validation in Backend
' end note


' note right of order_status_history
'     Revised: 10 fields; transition_id removed; from_status/to_status stored as order_status_enum
'     UNIQUE (order_id, order_version); version >= 2
'     All FKs RESTRICT; from_status <> to_status
'     USER requires changed_by; SYSTEM requires NULL
'     Action snapshot; trimmed reason 1..2000 when supplied
'     Transition and required reason validated by code-defined guards (workflow_transitions removed)
'     Append-only; runtime SELECT/INSERT; mutation trigger
'     Status, version, history and audit in one transaction
'     Initial DRAFT creation recorded in audit, not history
'     Version gaps allowed; customer-safe filtered timeline
'     Enum values are never removed or repurposed; appended atomically with the orders.status change (version CAS)
' end note


' note right of price_rates
'     **Scope and precedence**
'     --
'     GENERAL: service_id and package_id NULL
'     SERVICE: service_id only
'     PACKAGE: package_id only (direct package ownership validated; scope IDs mutually exclusive)
'     Precedence (ADR-MVP-05): package+zone, package+global, service+zone, service+global, general+zone, general+global
'     No fallback for invalid matched rate; missing rate is not zero
'     PACKAGE_BASE requires package scope; no component
'     Component/type/unit compatibility validated by handlers
'     **Checks and temporal integrity**
'     --
'     rate_type fixed developer registry; upper snake case
'     amount >= 0 and finite; explicit zero permitted
'     currency_code uppercase ISO-style syntax; supported currency validation in BE
'     effective_from finite; effective_to NULL or finite and > effective_from
'     updated_at >= created_at; optional FK IDs positive (NULL key sentinel)
'     EXCLUDE USING gist with btree_gist
'     Key: rate_type, currency_code, normalized component/service/package/zone IDs
'     Overlapping tstzrange(effective_from, effective_to, '[)') forbidden
'     Pricing unit is not a competing key dimension
'     **Foreign Keys and indexes**
'     --
'     component_id -> service_components.id
'     service_id -> services.id
'     package_id -> packages.id
'     delivery_zone_id -> delivery_zones.id
'     ON DELETE RESTRICT; ON UPDATE RESTRICT
'     PK, exclusion index, lookup index, four FK indexes
'     **Business Rules**
'     --
'     No is_active; effective interval determines validity
'     Rates are edited and effective immediately; no future scheduled versions (ADR-MVP-05)
'     Retire the current rate and insert its replacement in one transaction; referenced rows are never deleted
'     PROPOSED (Rev.2 10.2): effective_from/effective_to kept as validity provenance with immediate-only writes;
'     alternative: stable rows + audit/snapshot if the dependency review proves it equivalent
'     Missing rate or equal-priority ambiguity is an explicit error; never a silent zero
'     Decimal arithmetic and supported currency rounding
'     Deposit separate from revenue; damage capped by collected deposit policy
'     Reprice before confirmation; changed quote requires customer approval
'     Snapshot of accepted terms; audit logging
'     Exact quantity/unit/rate matrix and two-address zone policy pending
'     pricing_unit_enum: PER_DAY is used for agreed daily storage extension charges; PER_CAPACITY_DAY was removed in V38 RC2 (no capacity-based pricing remains); other unit values untouched
'     Migration precondition (historical data was not inspected): before dropping PER_CAPACITY_DAY in any populated database verify that price_rates, quote_lines and invoice_lines hold no such value and no historical JSONB snapshot uses it; otherwise stop and decide
'     An agreed storage extension never reads a live price_rates row; it uses the rate frozen in the accepted quote snapshot
' end note

' note right of order_stops
'     UNIQUE (id, order_id) for task composite FK
'     UNIQUE (order_id, sequence_no)
'     order_id -> orders.id RESTRICT
'     address_id -> addresses.id ON DELETE SET NULL
'     Both FKs ON UPDATE RESTRICT
'     sequence_no >= 1
'     Typed JSONB object with embedded schema_version
'     Independent address snapshot; source belongs to customer
'     Contact name nonblank if present; E.164 phone
'     Both windows NULL or end strictly after start
'     updated_at >= created_at
'     Indexes: address_id, (order_id, stop_type)
'     Contact required at confirmation; windows per stop type
'     Multiple trips reuse stops; internal stops handled separately
'     Actual execution and states in tasks
'     Confirmed changes require consent, reprice and availability
'     Preserve accepted quote snapshots; audit changes
'     Draft deletion only without protected references
'     Windows are concrete timestamps snapshotted at confirmation, not live operating-window settings
'     Amendments touch only unexecuted scope; completed evidence is never rewritten
' end note


' note right of tax_rates
'     Approved: 26 decisions
'     Admin-managed code; repeated over non-overlapping periods
'     Explicit 0 to 100 percent; no assumed tax rate
'     Exclusion: code + tstzrange(from, to, half-open)
'     Tax exclusive; one tax per classified taxable line
'     Refundable deposit separate; deduction tax treatment pending
'     Required missing tax configuration fails closed
'     Snapshot at confirmation; legal obligations apply
'     Preserve historical rows; prospective revisions only
'     Conditional deletion of unused future unreferenced rows
'     Central audit; migration owns constraints and indexes
'     Quote to invoice line mapping defined in V37
'     Retained provisionally (ADR-MVP-02); tax policy, currency, rounding and legal invoice timing unresolved; no tax assumed
'     quote_lines.tax_rate_id stays optional; applied tax frozen in quote and invoice snapshots
' end note

' note right of operational_issues
'     Revised: 15 fields; lightweight operational exception log (Features 24, 25)
'     Status: OPEN -> RESOLVED or DISMISSED only (IN_REVIEW and WAITING_INFORMATION removed)
'     Seven issue types in a code registry: BOX_QUANTITY_DISCREPANCY, BOX_CONDITION_DISCREPANCY,
'     BOX_STOCK_SHORTAGE (optional logging), BOX_RETURN_OVERDUE, RESOURCE_UNAVAILABLE,
'     SETTLEMENT_DISPUTE, EXECUTION_EXCEPTION
'     Removed types: FORGOTTEN_ITEM, RENTAL_EXTENSION_REQUEST, STORAGE_EXTENSION_REQUEST,
'     STORAGE_CAPACITY_CONFLICT, STORAGE_RELEASE_OVERDUE
'     Extensions use quote amendment, not issues; forgotten items are managed outside the system
'     order_id stays nullable until remaining orderless uses are verified; NOT NULL is a candidate, not approved
'     base_order_version removal is a candidate, not approved
'     Task must match order; typed immutable details; typed final resolution
'     Open deduplication through deduplication_key
'     Terminal records immutable; optional assignment to Operations; follow-ups audited
'     Created automatically for detected discrepancies or manually by authorized staff
'     Closure checks actual obligations; an open issue alone does not block order closure
'     Use SETTLEMENT_DISPUTE for unresolved inspection/financial differences, including rejected corrections,
'     unresolved NOT_RETURNED after correction, and overpaid or underpaid corrected cash amounts.
'     Use a stable deduplication key per discrepancy root; link relevant record identifiers in typed details.
'     Unresolved affected financial obligations block ordinary settlement and related payouts;
'     resolve only after authorized reconciliation, not merely rejection of a correction request.
'     A previously CLOSED order stays CLOSED; its unresolved correction obligations remain visible.
'     No automatic stock, financial or order-status effect when an issue is closed
'     Visible in the admin console only; customer is notified of outcomes that concern them
' end note

' note right of quote_lines
'     Revised: 15 fields (pricing_rule_id removed; source_type PROPOSED)
'     UNIQUE(quote_id,line_no); UNIQUE(id,quote_id); RESTRICT FKs
'     source_type / line_type compatibility (PROPOSED ck_ql_sources refinement; documented only, no SQL constraint is claimed implemented):
'       RATE   -> BASE, DEPOSIT              : price_rate_id and rate_type required; tax_rate_id NULL; target_line_id NULL
'       CODE   -> BASE, SURCHARGE, DISCOUNT  : tax_rate_id NULL; price_rate_id optional (NULL when the formula uses previously accepted contractual values)
'       MANUAL -> BASE, SURCHARGE, DISCOUNT  : price_rate_id, tax_rate_id and rate_type NULL; actor, reason and evidence inside calculation_snapshot
'       TAX    -> TAX only                   : tax_rate_id required; price_rate_id and rate_type NULL; target_line_id = taxed BASE line
'       DEPOSIT comes only from RATE and stays outside service revenue; BASE lines never need adjustment-only fields (target_line_id NULL)
'       target_line_id integrity unchanged: composite (target_line_id, quote_id), same-quote BASE target for SURCHARGE / DISCOUNT / TAX
'     RATE: valid compatible price_rates row; rate_type, pricing_unit, currency and commercial scope validated at issuance (ADR-MVP-05 ranks 1-6); no unrelated tax_rate_id; applied price and tariff provenance frozen in calculation_snapshot
'     CODE: supported Backend formula; calculation_snapshot keeps formula_id, relevant inputs and calculation evidence; direct rate pricing (RATE) stays distinct from code-generated pricing (CODE)
'       Storage extension line = CODE + BASE + pricing_unit PER_DAY, derived from the accepted agreement's frozen extension rate; price_rate_id stays NULL, no live tariff lookup
'     MANUAL: authorized initial temporary-storage BASE line, approved manual SURCHARGE and DISCOUNT; not limited to SURCHARGE/DISCOUNT; no arbitrary pricing (permission, actor, reason, evidence required)
'     TAX: applied tax_rates row, rate and amount frozen in calculation_snapshot; no tax rate invented and no zero-tax policy assumed; required tax configuration missing fails closed
'     Initial storage BASE is MANUAL; later extension lines are CODE; a box-rental extension never generates an automatic line
'     pricing_unit_enum: PER_DAY for agreed daily storage extension; PER_CAPACITY_DAY removed in V38 RC2
'     Adjustments and tax reference BASE in same quote; one tax per base
'     Positive discount magnitude; nonnegative finite amounts; currency inherited
'     Allocate each adjustment once, proportionally, largest remainder then line_no
'     Tax after adjustments; deposit excluded; BOX_DAMAGE not in initial quote
'     Typed calculation snapshot; immutable issued rows; no timestamps
'     Atomic issuance gateway and aggregate validation; runtime grants required
'     Currency rounding and zero-weight allocation edge case pending
' end note

' note right of quotes
'     Revised: 27 fields (service_version_id removed; package_version_id -> package_id)
'     UNIQUE(order_id, quote_no); allocate sequence under order lock
'     UNIQUE(id, order_id); orders accepted-quote composite FK now defined
'     Composite (package_id, service_id) -> packages(id, service_id); service_id -> services.id; historical scope not tied to current order version
'     Replaces alternative_offers: a schedule-only or alternative proposal is a new complete quote (proposed schedule inside request_snapshot)
'     Same expiry as quote; single explicit acceptance of schedule and price by the customer owner; old agreement unchanged until atomic switch
'     One ACTIVE quote per order; expire/supersede under lock before new issuance
'     ESTIMATE not acceptable; FINAL requires valid inspection and inputs
'     Typed immutable request, optional package and component snapshots; SHA-256 request hash
'     Currency and pricing engine version; DECIMAL(19,4) amounts; nonnegative discount magnitude
'     service_total = subtotal + surcharge_total - discount_total + tax_total
'     grand_total = service_total + deposit_total; deposit separate from service revenue
'     FINAL acceptance requires actor, timestamp, consent snapshot and commercial hash
'     Accepted historical quotes remain ACCEPTED; orders points to current agreement
'     Reprice and recheck availability; changed scope/price requires new explicit consent
'     Atomic acceptance, resource reservation, order/version/history and audit
'     Amendments preserve prior agreement until committed; no automatic box-rental extension charge
'     Storage (ADR-MVP-04, Features 07/19): initial total entered manually by authorized staff; agreed daily extension rate frozen in the accepted quote snapshot
'     storage_extension_fee = additional_billable_days * agreed_daily_extension_rate (exact decimal arithmetic; original agreed currency kept)
'     Never price an agreed extension with the live price_rates value; never derive the rate as initial total / duration
'     Every extension needs a revised quote and explicit customer acceptance; the prior accepted agreement and reservations stay until the replacement is adopted atomically
'     The same storage period is never billed twice: an extension must start where covered_periods of the current accepted agreement end (checked under the order lock)
'     Box-rental extension rules stay separate from storage extension rules; no automatic box-rental extension fee
'     Actual storage completion (orders.storage_completed_at/by) must be confirmed before final service collection
'     PROPOSED typed storage_terms inside components_snapshot (authoritative once accepted; schema_version required; money as decimal strings, never floats):
'       schema_version; initial_period {start_at, end_at}; initial_total {amount, currency_code}; extension_rate {amount, currency_code, pricing_unit = PER_DAY};
'       pricing_provenance {initial_total_source = MANUAL, extension_rate_source = MANUAL or PRICE_RATE, price_rate_id when PRICE_RATE};
'       pricing_actor {user_id, reason, priced_at}; covered_periods [{extension_no, start_at, end_at, additional_billable_days, fee, source_quote_id}]
'     Draft selections stay in orders.request_config; accepted snapshots are immutable; no second mutable source of truth and no storage table
'     Pending approval, no production default assumed: billing-day cutoff, timezone, partial-day policy, rounding rule and commercial tariff values
'     Preserve original terms except agreed changes; authorized financial actor handles differences
'     SQL immutable-content and terminal-status guard; no ordinary deletion
'     Quote lines defined; issuance and totals guards in quote_lines.sql
'     Consent evidence, typed schemas and rounding policy pending implementation
' end note

' note right of orders
'     Revised: 21 fields (service_version_id removed; package_version_id -> package_id; status_id -> status enum; request_config PROPOSED; storage_completed_at/by added in V38 RC2)
'     Unique sequence-generated order_number; ORD-number format proposed
'     Owner and creator immutable; verified CUSTOMER owner
'     Self-service creation only; customer_id derived from authenticated identity (Feature 21 removed on-behalf orders)
'     created_by retained and enforced equal to customer_id for new orders (removal is a candidate, not approved)
'     Composite (package_id, service_id) -> packages(id, service_id)
'     Composite (accepted_quote_id, id) -> quotes(id, order_id)
'     Quote FK installed by quotes migration; parent UNIQUE pair defined
'     status: order_status_enum with ten states: DRAFT, AWAITING_INSPECTION, AWAITING_APPROVAL, CONFIRMED, SCHEDULED,
'     IN_PROGRESS, RETURN_INSPECTION, COMPLETED, CLOSED, CANCELLED; code-defined transition guards; customer-facing groups mapped in code
'     request_config (PROPOSED): typed object with schema_version for draft selections and storage terms; one owner per field, no duplicated mutable truth
'     Draft storage selections live only in request_config; agreed storage terms live only in the accepted quote snapshots (storage_terms, see quotes note); never copied back as a second mutable source
'     Actual storage completion (ADR-MVP-04, Features 07/19): storage_completed_at + storage_completed_by (-> users.id RESTRICT); storage operations themselves stay outside the system
'     PROPOSED CHECK (not implemented): (storage_completed_at IS NULL AND storage_completed_by IS NULL) OR (storage_completed_at IS NOT NULL AND storage_completed_by IS NOT NULL)
'     Applicability is decided by the accepted agreement (accepted_quote_id -> storage terms in components_snapshot), never by mutable draft request_config
'     An order without agreed temporary storage must have both fields NULL (cross-table guard; a single-row CHECK cannot express it)
'     Only authorized Operations staff confirm actual completion; a planned storage end date never implies completion and nothing is inferred from elapsed time
'     Final service collection (payments.purpose = SERVICE) and the transitions to COMPLETED and CLOSED are blocked until completion is confirmed whenever storage is applicable
'     Changes need authorization, audit evidence (before/after), order version CAS validation and one transaction; ordinary flow is set-once, a later clear or overwrite is only an explicitly authorized audited correction
'     A storage amendment (new accepted quote) revalidates existing completion evidence; evidence is never silently overwritten or discarded
'     No dedicated storage-completion table; storage_reservations and storage_capacity_m3 stay removed
'     Order row is the finance lock and deposit serialization anchor (replaces deposit_accounts)
'     Nullable warehouse and accepted quote before confirmation; required at confirmation
'     Draft changes controlled; confirmed scope immutable except approved amendments
'     All historical FK actions RESTRICT
'     Persistent drafts; separate snapshots, schedules, assignments, finance
'     COMPLETED customer execution and field settlement; CLOSED all obligations
'     Chronological lifecycle timestamps; status-specific guards in Workflow
'     Version compare-and-swap; sensitive operations lock, transact and deduplicate
'     Internal notes excluded from customer DTO; central audit
'     No confirmed order deletion; unused draft deletion conditional
'     FK indexes and status/customer/warehouse listing indexes

'
'     **Post-Approval and Post-Closure Corrections**
'     Authorized inspection corrections are allowed
'     after ordinary inspection approval.
'     Inspection corrections preserve original approved evidence.
'     Financial corrections use financial_corrections.
'     Original payment, refund and settlement records
'     must never be overwritten or deleted.
'     Financial corrections require independent approval.
'
'     CLOSED orders remain CLOSED during corrections.
'     Corrections do not restart the order lifecycle.
'     Corrections do not reopen completed operational tasks.
'     Corrections do not reopen released box allocations.
'     Corrections do not modify accepted commercial agreements.
'     No new order status is introduced.
'
'     **Financial Correction Obligations**
'     Outstanding financial correction obligations are
'     derived from effective authorized financial amounts
'     and actual receipts or payouts.
'     Outstanding obligations remain visible after closure.
'     Additional customer refunds require actual cash payout.
'     No automatic debt creation or fictitious cash collection.
'     Adverse financial discrepancies require
'     an authorized resolution.
'
'     **Concurrency and Authorization**
'     Order row remains the financial serialization anchor.
'     Lock order before posting financial corrections.
'     Validate source records and effective correction heads.
'     Preserve original status history.
'     Record correction requests, approvals and postings
'     in audit_logs.
'     All correction operations require authorized handlers.
'

' end note


' note right of order_box_details
'     Approved: 33 decisions; 4 fields
'     Shared PK/FK to orders, RESTRICT
'     quantity >= 1; no default
'     updated_at >= created_at
'     BOX_RENTAL only; one rental cycle per order
'     Validate configured bounds and selection in backend
'     Quote snapshot preserves agreed quantity and calculator inputs
'     Included units in component snapshot; extra units in quote
'     Commercial dates from designated order stops
'     quantity is the effective request/confirmed projection; calculator inputs, estimate and chosen quantity live in quote request_snapshot
'     No box type: single fixed box specification in code
'     Operational counts from inventory and execution records
'     Approved amendments only; locks, aggregate version and audit
'     No confirmed deletion; conditional draft deletion
'     Pending: stop mapping, billing unit and reservation buffers
' end note

' note right of order_transport_details
'     Revised: 5 fields; vehicle_type_id removed (single vehicle specification in code)
'     Shared order PK/FK, RESTRICT
'     TRANSPORTATION only; one row per order
'     trip_count >= 1 when present; no default
'     STANDARD requires NULL trip_count
'     TRIP_BASED count required before final quote/confirmation
'     Unknown count requires approved inspection
'     Mode and bounds from typed config / handler
'     Trip count derived from code-defined vehicle capacity; assessed inputs snapshotted in quote
'     Actual vehicles and trips in execution records
'     Commercial distance and capacity in quote snapshot
'     Approved amendments only; locks, version and audit
'     No confirmed deletion; conditional draft deletion
'     updated_at >= created_at
'     Pending: commercial rates and physical vehicle specifications (code constants) where applicable
'     Assessment visits are free of charge (Feature 23 #11); no inspection fee
' end note

' note right of order_property_details
'     Approved: 36 decisions; 5 fields
'     Shared order PK/FK, RESTRICT
'     At least one of area_m2 or rooms_count required
'     area_m2 positive and finite when present
'     rooms_count >= 0 when present; no defaults
'     Origin property; handler resolves applicable origin stop
'     Type, floor and elevator from stop snapshot
'     Validate package eligibility and required inputs
'     Calculator and historical scope in quote snapshot
'     Approved amendments only; version and audit
'     No confirmed deletion; conditional draft deletion
'     updated_at >= created_at
' end note

' note right of order_tasks
'     Revised: 17 fields (order_component_id removed; execution_result PROPOSED)
'     UNIQUE (order_id, sequence_no); sequence_no >= 1
'     order_id -> orders.id RESTRICT
'     (order_stop_id, order_id) -> order_stops(id, order_id)
'     Optional stop reference; all FKs RESTRICT
'     Developer registry; typed task_config with internal schema_version
'     execution_result (PROPOSED): typed checklist result separate from agreed task_config; per-step actor and completion time
'     Mandatory steps completed or exceptions resolved by authorized staff before finish; checklist derived from accepted quote snapshot by fixed rules
'     Reused for preparation, handover, return inspection, warehouse receipt and assessment; no storage tasks
'     Task phases: pre-confirmation, service execution, closure
'     Handler controls dependencies, status, retries and skip/cancel guards
'     Multiple tasks per trip; sequence is not an execution dependency
'     Schedule endpoints both NULL or both present; end > start
'     Actual timestamps for latest attempt; prior attempts in audit events
'     Successful completion requires domain result, not just status change
'     Customer commitments in order_stops; resource assignments separate
'     COMPLETED excludes outstanding closure-only tasks
'     Conditional unused draft deletion; historical tasks retained
'     Aggregate lock/version, resource locks, audit and idempotency
'     updated_at >= created_at
'     Detailed dependency/attempt policies pending implementation; assignments defined in V37
' end note

' legend bottom
'     Solid crow-foot: approved relationship / approved side of pending entity
'     Dotted dependencies: logical references, not physical FKs
'     Dotted arrow: enum dependency, not an FK
'     All 49 physical entities specified for MVP; implementation validation pending
' endlegend


' note right of boxes
'     Revised: 8 fields; box_type_id removed (single fixed box type and size)
'     warehouse_id -> warehouses.id RESTRICT; available counts derived from boxes, never stored
'     Responsible warehouse, not instantaneous physical location
'     Unique immutable internal sequence code and persistent random QR
'     32 random bytes, canonical 43-char Base64URL; QR is not authorization
'     No default status; acceptance inspection before AVAILABLE
'     Handler-managed transitions; RETIRED terminal; no ordinary delete
'     Active allocation is stored in box_reservation_allocations.
'     Box contents are stored in box_content_items per allocation.
'     No current order FK on boxes.
'     Individual QR identity and inventory movement history are preserved
'     Release only after receipt, inspection and settlement of active link
'     Warehouse row lock; transfers lock both warehouses in stable order; movement and audit atomic
'     Pending allocation constraints, movement schema and full runtime guards
' end note

' note right of box_reservations
'     Revised: 12 fields; box_type_id removed
'     Required order FK and warehouse FK RESTRICT
'     One open CONFIRMED/ACTIVE reservation per order; history retained
'     Quantity positive; released quantity 0..quantity; terminal fully released
'     Planned half-open blocking interval contains rental interval
'     No soft holds; overdue derived; unsettled units remain blocked
'     Warehouse row lock + fresh reads; Sweep Line capacity check in handler
'     Quantity reserved at order confirmation only; individual QR allocation at preparation; full return only
'     Release obligation is not equivalent to physical availability
'     Replacement does not release quantitative commitment
'     Transfer before delivery creates replacement; prior record retained
'     Pending allocation guards, buffer values, temporal algorithm and tests
' end note


' note right of box_reservation_allocations
'     Revised: 8 fields; independent UUID per allocation
'     Partial UNIQUE(box_id) WHERE released_at IS NULL
'     Historical repeated reservation/box pair allowed; no reopen or delete
'     Release fields conditional; actor NULL only for trusted system release
'     Match reservation warehouse; active count <= outstanding commitment under warehouse lock
'     Replacement does not settle quantity; release once and audit
'     Return requires warehouse receipt and inspection; loss requires settlement
'     Box contents are managed through box_content_items
'     New allocations start with no content items
'     Previous renters' contents remain isolated
'     Content editing is allowed only within the approved delivery-to-inspection window
'     Released allocation contents remain a private historical archive
'     Cross-table handlers and movement schemas pending
'     Content retention policy remains open
' end note

' note right of box_content_items
'     7 fields; names only, Unicode, max 200 chars
'     Names must be trimmed and nonblank
'     Duplicate names allowed
'     Max 100 items per allocation initially
'     INDEX (allocation_id)
'     All FKs ON DELETE/UPDATE RESTRICT
'     Contents belong to allocation, not physical box
'     QR is an identifier, not authorization
'     Customer owner or assigned packing leader for writes
'     Edit only after actual delivery and before first return inspection of reservation
'     VOIDED inspection does not reopen editing
'     Released allocation remains private archive
'     New allocation starts empty
'     Previous renters' contents remain isolated
'     Metadata-only audit; retention policy pending
'     Order/reservation/allocation locks required
'     Idempotency and private endpoints required
'     created_by is immutable
'     updated_by identifies the last authorized editor
'     updated_at >= created_at
' end note



' note right of inventory_movements
'     14 fields; one physical box per movement.
'
'     **General Inventory Rules**
'     Inventory movement history is append-only.
'     UNIQUE (box_id, sequence_no).
'     Movement sequence forms a contiguous chain.
'     REGISTERED only has no previous state or warehouse.
'     Only TRANSFERRED changes responsible warehouse.
'     Box state and movement are updated atomically.
'     Warehouse and box locks are required.
'     Recorded actor is nullable only for trusted system actions.
'     Sensitive movement reasons are mandatory.
'     Corrections never bypass inventory domain guards.
'
'     **Relationship Context**
'     allocation.box_id must equal box_id.
'     handover.reservation_id must equal allocation.reservation_id
'     when both references are present.
'     inspection_line.allocation_id must equal allocation_id.
'     Inspection evidence must belong to the same box,
'     allocation and order context.
'     box_id is never inferred from inspection line alone.
'     handover_id references box_handovers.
'     inspection_line_id references box_inspection_lines.
'     Inspection-line FK may require deferred migration creation
'     because the referenced table must exist first.
'
'     **Inspection Correction Rules**
'     Approved correction inspection lines may serve
'     as evidence for authorized inventory corrections.
'     Inspection correction does not itself prove
'     physical movement or warehouse receipt.
'     Physical recovery must be independently verified.
'     Inspection correction does not automatically make
'     a box AVAILABLE.
'     Financial correction does not change box status.
'     Inventory changes require their own authorized handler.
'
'     **Inventory Correction Rules**
'     Historical movements are never overwritten.
'     Correction movements are appended to current history.
'     CORRECTION is used for authorized state correction
'     when no more specific movement type applies.
'     FOUND records verified recovery where applicable.
'     Verify the current physical box state.
'     Verify current warehouse and active allocation.
'     Never reopen a released historical allocation.
'     Never overwrite or invalidate a later active allocation
'     because of a historical inspection correction.
'     Closed-order corrections do not restart order workflow.
'
'     **Warehouse Receipt and Release**
'     WAREHOUSE_RECEIVED records actual verified receipt.
'     RELEASED records authorized allocation release.
'     Box becomes AVAILABLE only when all required
'     inventory and condition guards are satisfied.
'     Damaged boxes remain unavailable until authorized restoration.
'     Inspection approval, financial settlement and
'     inventory availability are separate responsibilities.
'     No separate warehouse receiving table in MVP.
'
'     **Concurrency and Audit**
'     Use order, warehouse and box locks as applicable.
'     Preserve consistent lock ordering.
'     Validate movement against current box state.
'     State change, movement and audit are atomic.
'     Prevent duplicate physical movement events.
'
'     **Unique Constraints**
'     UNIQUE (box_id, sequence_no)
'
'     **Indexes**
'     INDEX (allocation_id)
'     INDEX (handover_id)
'     INDEX (inspection_line_id)
'     INDEX (from_warehouse_id)
'     INDEX (to_warehouse_id)
'     INDEX (recorded_by)
'
'     All FKs ON DELETE/UPDATE RESTRICT.
'
' end note


' note right of box_handovers
'     Revised: 8 fields; signature_file_id removed (leader confirmation and customer notification only); immutable on issuance
'     Expected quantity from task plan; actual count from matching movements
'     Unique box per handover; no late movement attachment
'     Zero delivery prohibited; zero return requires verified encounter
'     Differences require notes and operational issue
'     No automatic money change or release at field return
'     Group confirmation only after verified individual identities; no customer signature; trusted writer required
' end note


' note right of box_inspections
'     Revised: 12 fields; DRAFT / APPROVED / VOIDED.
'     Inspection types: ORIGINAL / CORRECTION.
'
'     **Original Inspection Rules**
'     One non-void ORIGINAL report per RETURN handover.
'     Same order and inspection task context.
'     Typed immutable scope.
'     Exactly one result per scoped allocation.
'     Authorized leader approves ordinary reports.
'
'     **Correction Inspection Rules**
'     ORIGINAL requires original_inspection_id IS NULL.
'     CORRECTION requires original_inspection_id IS NOT NULL.
'     Correction must reference an APPROVED ORIGINAL report.
'     Correction preserves the original order, handover and task context.
'     Correction scope contains only affected allocations.
'     Correction reason and evidence are mandatory.
'     Authorized Operations staff approve corrections.
'     Multiple correction reports are allowed.
'     Approved original and correction reports are immutable.
'     Inspection corrections are allowed after order closure.
'
'     **Box Content Management**
'     Box contents are editable only after actual delivery
'     and before the first return inspection of the reservation.
'     Freeze content editing when the first return inspection starts.
'     The freeze remains effective even if the inspection is voided.
'     No ordinary reopening of content editing.
'     Inspection corrections never reopen box content editing.
'
'     **Approval and Execution Rules**
'     DRAFT reports may be edited.
'     APPROVED reports cannot be edited or deleted.
'     VOIDED reports do not produce effective outcomes.
'     Approved inspection evidence remains immutable.
'     Counts are derived from effective approved outcomes.
'     NOT_RETURNED is unresolved, not LOST.
'     Operations handles exceptions; no photos.
'     Completeness and effective-result uniqueness
'     are guarded by inspection lines.
'     Transactional handler required.
'
'     **Financial and Inventory Rules**
'     Field approval is independent of warehouse release
'     and financial settlement.
'     Inspection approval does not imply financial approval.
'     Financial impact is calculated automatically.
'     Financial corrections require independent financial approval.
'     Inspection corrections do not automatically release inventory.
'     Actual physical recovery must be verified separately.
'     CLOSED orders remain CLOSED during corrections.
'
'     **Check Constraints**
'     CONSTRAINT ck_inspection_type_context
'     CHECK (
'         (
'             inspection_type = 'ORIGINAL'
'             AND original_inspection_id IS NULL
'         )
'         OR
'         (
'             inspection_type = 'CORRECTION'
'             AND original_inspection_id IS NOT NULL
'         )
'     )
'
'     **Unique Indexes**
'     CREATE UNIQUE INDEX uq_original_inspection_per_handover
'     ON box_inspections (return_handover_id)
'     WHERE inspection_type = 'ORIGINAL'
'       AND status <> 'VOIDED';
'
' end note



' note right of box_inspection_lines
'     Revised: 13 fields.
'     Supports append-only inspection outcome versioning.
'
'     **Inspection Scope**
'     One line per allocation within each inspection report.
'     Allocation must belong to the inspection scope.
'     Inspection and allocation must belong to the same order.
'
'     **Outcome Versioning**
'     previous_line_id references the previous approved outcome.
'     Previous line must belong to the same allocation.
'     outcome_revision remains NULL until approval.
'     First approved outcome starts at revision 1.
'     Subsequent approved outcomes increment revision by 1.
'     Previous line must be the current effective approved outcome.
'     Exactly one effective approved outcome per allocation.
'     No approved branches or cyclic references.
'     Draft and voided reports do not affect effective outcomes.
'     Approved original and corrected lines are immutable.
'     Approved lines cannot be updated or deleted.
'
'     **Inspection Result Rules**
'     GOOD requires verified physical return.
'     DAMAGED requires verified physical return and confirmed damage.
'     LOST requires authorized confirmation.
'     NOT_RETURNED remains unresolved, not LOST.
'     reason_code is validated against backend-defined codes.
'     Notes are required when reason_code is OTHER.
'     No inspection photos in MVP.
'
'     **Financial Rules**
'     Financial snapshots use the accepted commercial agreement.
'     GOOD has zero deduction.
'     LOST deduction equals the agreed deposit per box.
'     DAMAGED uses the agreed fixed damage fee,
'     capped at the deposit amount per box.
'     NOT_RETURNED has no finalized deduction.
'     A correction to NOT_RETURNED remains unresolved.
'     It does not automatically reverse deductions or create refund entitlement.
'     Create an operational issue for authorized reconciliation.
'     Financial resolution requires an authorized final outcome or documented disposition.
'     Previously posted amounts remain historical; CLOSED orders remain CLOSED.
'     Draft outcomes have no finalized financial values.
'     Financial impact of corrections is calculated automatically.
'     Financial corrections require independent financial approval.
'     No automatic cash refund or additional collection.
'     Original financial and inspection records remain immutable.
'     Settlement and warehouse release remain independent.
'
'     **Authorization and Concurrency**
'     Draft edits require authorized actors and audit logging.
'     Approved outcome corrections require authorized Operations staff.
'     Lock order and allocation during outcome approval.
'     Validate latest approved revision before creating a successor.
'     Preserve private inspection evidence.
'     Bulk GOOD approval persists one line per verified allocation.
'     Inspection corrections never reopen box content editing.
'
'     **Check Constraints**
'     CONSTRAINT ck_bil_outcome_revision
'     CHECK (
'         outcome_revision IS NULL
'         OR outcome_revision >= 1
'     )
'
'     CONSTRAINT ck_bil_previous_line
'     CHECK (
'         previous_line_id IS NULL
'         OR previous_line_id <> id
'     )
'
'     **Unique Indexes**
'     CREATE UNIQUE INDEX uq_inspection_allocation
'     ON box_inspection_lines (
'         inspection_id,
'         allocation_id
'     );
'
'     CREATE UNIQUE INDEX uq_allocation_outcome_revision
'     ON box_inspection_lines (
'         allocation_id,
'         outcome_revision
'     )
'     WHERE outcome_revision IS NOT NULL;
'
'     CREATE UNIQUE INDEX uq_approved_line_successor
'     ON box_inspection_lines (previous_line_id)
'     WHERE previous_line_id IS NOT NULL
'       AND outcome_revision IS NOT NULL;
'
' end note



' note right of order_inspections
'     Approved: 40 decisions; 13 fields; unified assessment report
'     ASSESSMENT_VISIT / PRE_CONFIRMATION only; order inferred from task
'     One open and one approved maximum per task; new task after approval
'     Scope and relevant reference inputs immutable; typed JSONB results
'     DRAFT editable; SUBMITTED results frozen; terminal reports immutable
'     Authorized Operations may perform and approve its own assessment; both actor identities and timestamps retained; rejection reason required
'     Free assessment; no photos, itemized furniture inventory or storage-capacity estimate; corrections create a new report and keep the old one
'     Check current relevant inputs even if order version changed
'     Atomic approval + apply results + audit; FINAL quote requires valid approvals
'     Customer quote acceptance remains separate; no price in report
'     Full DTO schemas, permissions, runtime application and tests pending
' end note


' note right of files
'     Private object storage; READY only after validation and scan; purpose-scoped reads.
'     Catalog images (services, packages) editable by Admin; signature and damage-photo purposes retired.
'     Scoped upload authorization, type/size validation, safe replacement and deletion, audited.
'     Delete object only after reference and retention checks; retain metadata tombstone.
' end note


' note right of invoices
'     Invoice issuance timing is conditional (Feature 08: at service completion from the latest accepted agreement if accounting/legal rules permit).
'     Service receivable excludes refundable deposit; initial invoice displays deposit separately as disclosure.
'     Debit/credit notes contain signed-direction service deltas, not full replacement quote. Issued invoice immutable.
'     Payment status derived from posted service cash, credits and refunds; no mutable amount_paid.
'     Temporary storage is a line of the main quote and invoice, never a separate invoice; an extension arrives as a revised quote and, after issuance, as a DEBIT_NOTE delta in the original agreed currency
'     A storage period already covered by the root invoice or an earlier debit note is never billed again; amounts come from the accepted quote snapshot, never from live rates
'     An approved price reduction uses CREDIT_NOTE; cash stays unchanged until a real refund occurs; issued documents stay immutable
' end note

' note right of invoice_lines
'     Copy initial non-deposit quote lines; tax separate, discount negative in totals.
'     Delta lines may reference quote lines or documented authorized adjustment.
'     Credit note direction applies to whole document; line amounts remain nonnegative.
' end note


' note right of payments
'     9 fields; actual cash receipt records.
'
'     **General Payment Rules**
'     CASH is the only payment method in MVP.
'     Only actual received cash is recorded.
'     Payment amount must be positive.
'     Net tender is recorded after immediate change.
'     Original receipts are immutable.
'     No fictitious full payment.
'     No zero-value payment.
'     No advance service payment.
'     No installment plan.
'
'     **Payment Purpose**
'     SERVICE represents service revenue collection.
'     DEPOSIT represents refundable security deposit.
'     Deposit is separate from service revenue.
'     No netting between deposit and service payments.
'     Deposit receipt has no service invoice FK.
'     Deposit receipt and matching ledger entry are atomic.
'
'     **Final Service Collection Conditions**
'     Box Rental:
'       After actual box return and completed field inspection.
'     Box Rental + Moving:
'       After actual box return and completed field inspection.
'     Furniture Moving:
'       After completed unloading and agreed service scope.
'     Full Moving:
'       After completion of the final agreed service phase,
'       including box return where applicable.
'     Temporary Storage:
'       After actual authorized storage completion
'       and completion of the remaining agreed services.
'       orders.storage_completed_at/by must be present.
'
'     **Financial Correction Rules**
'     Original payment records cannot be updated or deleted.
'     Historical receipt errors use financial_corrections.
'     PAYMENT_RECORD references the original payment.
'     Effective receipt amount uses latest POSTED correction.
'     If no posted correction exists, use original amount.
'     Receipt corrections never create fictitious cash refunds.
'     Deposit receipt corrections affect deposit ledger once.
'     Service receipt corrections do not affect deposit ledger.
'     Additional actual cash requires a separate authorized payment.
'     Financial correction alone is not proof of cash receipt.
'     Historical shortfalls require authorized resolution.
'     No automatic creation of new customer debt.
'
'     **Concurrency and Idempotency**
'     Lock order before recording collection.
'     Validate payment purpose, invoice and currency context.
'     operation_key prevents duplicate collection.
'     Prevent duplicate economic events across different keys.
'     Record actual short or excess cash.
'     Short/overpayment is handled as an operational issue.
'     Payment and deposit ledger posting are atomic.
'
'     **Check Constraints**
'
'     CONSTRAINT ck_payments_positive_amount
'     CHECK (amount > 0)
'
'     CONSTRAINT ck_payments_deposit_invoice
'     CHECK (
'         purpose <> 'DEPOSIT'
'         OR invoice_id IS NULL
'     )
'
'     **Unique Constraints**
'     UNIQUE (operation_key)
'
'     **Indexes**
'     INDEX (order_id)
'     INDEX (order_id, purpose)
'     INDEX (invoice_id)
'     INDEX (received_by)
'
'     All FKs ON DELETE/UPDATE RESTRICT.
'
' end note




' note right of deposit_settlements
'     10 fields; ordinary final deposit settlement.
'
'     **General Settlement Rules**
'     One ordinary final settlement per order.
'     UNIQUE (order_id).
'     No ordinary partial settlement in MVP.
'     Settlement may cover multiple approved inspection reports.
'     Every delivered allocation must have a resolved
'     effective approved inspection outcome.
'     Unresolved NOT_RETURNED blocks ordinary settlement.
'     Pending financial-impact corrections must be reconciled
'     before approving the ordinary final settlement.
'     A rejected financial-impact correction is not reconciliation by itself.
'     Unresolved discrepancies tracked as SETTLEMENT_DISPUTE block ordinary settlement
'     and affected payouts until authorized resolution, regardless of correction status.
'     No netting against service revenue.
'
'     **Settlement Calculation**
'     Calculate from effective actually collected deposit.
'     Use effective financially authorized deductions.
'     Agreed per-box deposit and damage tariff
'     are preserved from the accepted quote.
'     Accepted quote provenance is stored
'     in calculation_snapshot.
'     calculation_snapshot preserves the approved calculation.
'     Prevent duplicate deduction posting.
'     held_amount >= 0.
'     total_deductions >= 0.
'     refund_amount >= 0.
'     total_deductions <= held_amount.
'     refund_amount = held_amount - total_deductions.
'
'     **Settlement Lifecycle**
'     APPROVED -> COMPLETED.
'     APPROVED records the original settlement obligation.
'     COMPLETED requires verified payout of the applicable
'     authorized amount, or no remaining amount due.
'     Zero refund does not require a refund record.
'     Cash payout retries are managed through refunds.
'     Original approved settlement amounts remain immutable.
'     Status transition and completed_at are controlled.
'
'     **Financial Corrections**
'     Corrections do not overwrite approved settlement amounts.
'     Do not create another ordinary settlement.
'     Post-settlement corrections use financial_corrections.
'     Effective entitlement is derived from authorized
'     corrected financial context and deposit ledger.
'     Additional actual payouts use refunds.
'     Original settlement and calculation history are preserved.
'     Corrections may occur after order closure.
'     CLOSED orders remain CLOSED.
'     No automatic debt creation from adverse corrections.
'
'     **Corrections Before Settlement Completion**
'     Revalidate current effective entitlement before payout.
'     Block unresolved or unknown physical cash payouts.
'     Cancel or replace only unexecuted refund requests
'     through an authorized workflow.
'     Do not erase completed payouts.
'     Do not rewrite the original approved settlement amounts.
'     Preserve correction approval and reconciliation evidence.
'
'     **Concurrency**
'     Lock order before settlement approval.
'     Validate effective inspection and financial outcomes.
'     Validate deposit ledger balance.
'     Prevent duplicate settlement approval.
'     Settlement and required ledger posting are atomic.
'
'     **Check Constraints**
'
'     CONSTRAINT ck_ds_amounts
'     CHECK (
'         held_amount >= 0
'         AND total_deductions >= 0
'         AND total_deductions <= held_amount
'         AND refund_amount >= 0
'         AND refund_amount = held_amount - total_deductions
'     )
'
'     CONSTRAINT ck_ds_completion_context
'     CHECK (
'         (
'             status = 'APPROVED'
'             AND completed_at IS NULL
'         )
'         OR
'         (
'             status = 'COMPLETED'
'             AND completed_at IS NOT NULL
'             AND completed_at >= approved_at
'         )
'     )
'
'     **Unique Constraints**
'     UNIQUE (order_id)
'
'     **Indexes**
'     INDEX (approved_by)
'     INDEX (status)
'
'     All FKs ON DELETE/UPDATE RESTRICT.
'
' end note



' note right of refunds
'     Revised: 13 fields.
'     Records actual cash refund operations.
'
'     **General Rules**
'     CASH is the only refund method in MVP.
'     Refund currency is inherited from the original payment.
'     Each refund references one source payment.
'     Refund amount must be positive.
'     Source payment and related records must belong
'     to the same order and financial context.
'     OVERPAYMENT does not change the service agreement
'     or require a credit note.
'     Multiple receipts may fund one settlement.
'
'     **Refund Lifecycle**
'     PENDING -> COMPLETED, FAILED or CANCELLED.
'     COMPLETED, FAILED and CANCELLED are terminal.
'     CANCELLED requires verified no cash payout, authorized actor and reason in audit_logs.
'     Unknown physical payout blocks cancellation, failure confirmation and retry until reconciled.
'     Cancellation releases the reservation atomically; it never creates a ledger entry.
'     Cancellation is not failure; failure_reason is reserved for actual failures.
'     PENDING reserves the authorized refund amount.
'     COMPLETED requires verified actual cash payout.
'     FAILED requires a documented failure reason.
'     Completed financial records remain immutable.
'     Historical refund amount errors use financial_corrections.
'     Never overwrite the original completed refund amount.
'
'     **Deposit Refund Rules**
'     Ordinary deposit refund references settlement_id.
'     Correction-generated deposit refund references
'     financial_correction_id.
'     A deposit refund has exactly one entitlement source.
'     A correction-generated deposit refund references
'     a POSTED financial correction.
'     Source payment must have purpose DEPOSIT.
'     Completed deposit refund creates one matching
'     REFUND ledger movement atomically.
'
'     **Financial Correction Rules**
'     Financial correction is not proof of actual payout.
'     Additional refund entitlement is calculated from
'     the current effective financial context.
'     Multiple refunds may reference one financial correction.
'     Refunds may use multiple original payment receipts.
'     Each individual refund still references one payment.
'     Corrected refund amounts use latest POSTED correction.
'     Refund correction does not create fictitious receipts.
'     Authorized correction payouts may occur after CLOSED.
'     Order remains CLOSED.
'
'     **Financial Limits**
'     Validate effective refundable entitlement.
'     Validate effective source payment amount.
'     Pending and effective completed refunds count
'     against the available refundable amount.
'     FAILED and CANCELLED refunds do not reserve refundable amounts.
'     Pending payout amounts are reserved across all entitlement sources for the order.
'     Unresolved financial discrepancies block affected payouts until authorized resolution.
'     Serialize payout authorization, cancellation and correction posting; do not approve
'     conflicting changes while a physical payout is in progress or its outcome is unknown.
'     Never exceed the authorized available entitlement.
'     Revalidate entitlement before physical cash payout.
'     Historical discrepancies require authorized resolution.
'     No automatic debt creation.
'
'     **Concurrency and Retry Rules**
'     Lock order and source payment before reserving payout.
'     Revalidate correction and effective refund balance.
'     operation_key prevents duplicate requests.
'     Prevent duplicate payouts across different keys.
'     Do not retry unknown physical cash payouts blindly.
'     Investigate and reconcile unknown payout outcomes.
'     Actual payout confirmation and ledger posting are atomic.
'
'     **Check Constraints**
'
'     CONSTRAINT ck_refunds_positive_amount
'     CHECK (amount > 0)
'
'     CONSTRAINT ck_refunds_deposit_context
'     CHECK (
'         refund_type <> 'DEPOSIT'
'         OR
'         (
'             settlement_id IS NOT NULL
'             AND financial_correction_id IS NULL
'         )
'         OR
'         (
'             settlement_id IS NULL
'             AND financial_correction_id IS NOT NULL
'         )
'     )
'
'     **Unique Constraints**
'     UNIQUE (operation_key)
'
'     **Indexes**
'     INDEX (payment_id)
'     INDEX (settlement_id)
'     INDEX (credit_invoice_id)
'     INDEX (financial_correction_id)
'     INDEX (processed_by)
'     INDEX (status)
'
'     All FKs ON DELETE/UPDATE RESTRICT.
'
' end note



' note right of deposit_transactions
'     Revised: 13 fields.
'     Append-only deposit ledger scoped by order_id.
'
'     **General Ledger Rules**
'     All transaction amounts must be positive.
'     Direction is determined by transaction_type.
'     Currency is inherited from the agreed financial context.
'     Original ledger entries cannot be updated or deleted.
'     Order row is the financial serialization lock.
'     All FKs ON DELETE/UPDATE RESTRICT.
'
'     **Ordinary Transaction Rules**
'     COLLECT represents actual received deposit cash.
'     REFUND represents actual completed deposit payout.
'     DEDUCT_DAMAGE references an approved damage outcome.
'     DEDUCT_LOSS references an approved loss outcome.
'     REVERSAL is allowed only for authorized ordinary
'     deduction reversal before final settlement.
'     No automatic late fees.
'
'     **Financial Correction Rules**
'     CORRECTION_INCREASE increases the deposit balance.
'     CORRECTION_DECREASE decreases the deposit balance.
'     Correction movements are non-cash adjustments.
'     financial_correction_id references a POSTED correction.
'     Maximum one ledger adjustment per financial correction.
'     Correction and ledger posting must occur atomically.
'     Correction amount equals the absolute effective ledger delta.
'     Direction must match the signed financial impact.
'     Zero delta creates no ledger movement.
'     Previously posted amounts must be considered.
'     Deduction delta is calculated against the net amount already posted for that root allocation,
'     including authorized reversals and earlier posted correction movements.
'     If no deduction was posted, apply only the financially authorized effective deduction.
'     If both effective and posted deduction are zero, post no movement.
'     Ordinary settlement posts only remaining authorized deductions, never the same amount twice.
'     A rejected financial correction does not alter the ledger.
'     Do not post ordinary deductions twice after correction.
'     Service payment corrections do not affect deposit ledger.
'     Deposit payment and refund corrections affect the ledger.
'     Post-settlement corrections are allowed.
'     Original settlement and ledger history remain immutable.
'     Financial corrections do not represent actual cash movements.
'
'     **Balance Calculation**
'     Deposit balance is derived from posted ledger movements.
'     COLLECT and CORRECTION_INCREASE increase balance.
'     DEDUCT_DAMAGE, DEDUCT_LOSS, REFUND and
'     CORRECTION_DECREASE decrease balance.
'     REVERSAL reverses the referenced authorized deduction.
'     Never count a financial correction twice.
'     Do not apply financial correction amounts again
'     when their ledger deltas have already been posted.
'     Negative corrected balances require authorized resolution.
'     No automatic customer debt or fictitious cash entry.
'
'     **Concurrency and Idempotency**
'     Lock order before posting financial movements.
'     Validate source record, currency and order consistency.
'     operation_key prevents duplicate posting.
'     Prevent duplicate economic events across different keys.
'     Actual cash and matching ledger entry are atomic.
'     Audit all correction movements.
'
'     **Check Constraints**
'
'     CONSTRAINT ck_dt_positive_amount
'     CHECK (amount > 0)
'
'     CONSTRAINT ck_dt_financial_correction_context
'     CHECK (
'         (
'             transaction_type IN (
'                 'CORRECTION_INCREASE',
'                 'CORRECTION_DECREASE'
'             )
'             AND financial_correction_id IS NOT NULL
'             AND payment_id IS NULL
'             AND refund_id IS NULL
'             AND inspection_line_id IS NULL
'             AND reversal_of_id IS NULL
'         )
'         OR
'         (
'             transaction_type NOT IN (
'                 'CORRECTION_INCREASE',
'                 'CORRECTION_DECREASE'
'             )
'             AND financial_correction_id IS NULL
'         )
'     )
'
'     **Unique Constraints**
'     UNIQUE (payment_id)
'     UNIQUE (refund_id)
'     UNIQUE (inspection_line_id)
'     UNIQUE (reversal_of_id)
'     UNIQUE (financial_correction_id)
'     UNIQUE (operation_key)
'
'     **Indexes**
'     INDEX (order_id, posted_at)
'     INDEX (order_id, transaction_type)
'     INDEX (created_by)
'
' end note

' note right of teams
'     Leader has user account; physical workers are managed outside the system (team_members removed). Active leader eligible for warehouse and role.
'     Changing the leader never rewrites historical assignees; cross-team leader conflicts enforced on assignments.
'     No arbitrary daily job counter; overlap scheduling and availability govern.
' end note


' note right of vehicles
'     Single vehicle specification and capacity in code (vehicle_types removed); no duplicate counters. Normalize plate before save.
'     No allocation during maintenance or after retirement; busy state derived from assignments; maintenance managed outside the system (status only).
' end note

' note right of task_assignments
'     Revised: 12 fields (V38 RC2: actor_type added; assigned_by nullable for SYSTEM assignments)
'     Team assignment snapshots current leader as assignee; staff-only tasks supported without team/vehicle.
'     One active assignment per task; multiple simultaneous vehicles use distinct tasks.
'     Service resources committed automatically at confirmation (ADR-MVP-03); assessment visit resources committed separately before confirmation.
'     Initial concrete team, leader and vehicle assignments are committed automatically inside the order-confirmation transaction when required
'     Match task window, warehouse and permissions; vehicle must be ACTIVE.
'     actor_type reuses workflow_actor_type_enum (no duplicate ENUM): USER = manual Operations assignment or reassignment; SYSTEM = automatic assignment
'     PROPOSED CHECK (not implemented): (actor_type = 'USER' AND assigned_by IS NOT NULL) OR (actor_type = 'SYSTEM' AND assigned_by IS NULL)
'     Automatic assignments: SYSTEM and NULL assigned_by; manual assignments: USER and a valid assigned_by (users.id, RESTRICT); no invented human actor, no placeholder user row
'     Manual assignment and reassignment require authorized Operations permissions with scope and warehouse checks in Backend guards
'     SYSTEM cannot be supplied by an untrusted client: actor_type is set server-side (confirmation workflow or authenticated actor), never read from a request payload
'     Assessment visit assignments remain independently scheduled before confirmation; unconfirmed service orders hold no service resources
'     Team, leader and vehicle availability checks are preserved; actual unfinished tasks (including overdue IN_PROGRESS) keep blocking their assigned resources
'     Reassignment is one transaction: previous assignment -> CANCELLED (row kept) and replacement inserted after an availability recheck; assignment history is never deleted
'     A failed reassignment leaves the previous valid assignment untouched
'     Reassignment without customer consent only while agreed service, schedule and price stay unchanged; a material change needs a revised quote and explicit customer consent
'     Exclusion constraints protect planned overlaps; overdue IN_PROGRESS remains unavailable via runtime guard. No silent reassignment.
' end note

' note right of notifications
'     Transactional outbox for notifications, IN_APP baseline; external channels feature gated, not assumed configured.
'     Worker claims with SKIP LOCKED and lease; retry/backoff and provider idempotency. Read separate from delivery status.
'     Minimal payload, no private content or secrets.
'     Feature-specific templates removed (forgotten items, delegated orders); no GPS or WebSockets; external channels only if configured.
'     Payloads avoid private box contents and internal dispute details.
' end note

' note right of idempotency_keys
'     Scoped to authenticated actor + operation + client key; reject mismatched canonical request hash.
'     Same DB transaction as effect and response for local operations; retry reads committed response.
'     Store safe response only; durable financial operation keys survive TTL cleanup.
' end note


' note right of audit_logs
'     Append-only centralized audit trail.
'     entity_id text supports UUID, integers
'     and canonical composite keys.
'
'     **General Audit Rules**
'     Audit records cannot be updated or deleted.
'     Record authorized actor and action context.
'     Use redacted structured changes.
'     Never store authentication tokens.
'     Never store raw QR credentials or payment secrets.
'     Personal data must be masked.
'     Restricted audit access.
'     Retention and partitioning policy remains pending.
'
'     **Business Audit Coverage**
'     Catalog and price changes.
'     RBAC and authorization changes.
'     Order status transitions.
'     Resource assignment and reassignment.
'     Storage completion confirmation and correction.
'     Inventory state changes.
'     Financial operations and corrections.
'
'     **Box Content Privacy**
'     Box content changes use metadata-only audit.
'     Never expose private box content names
'     in general audit payloads.
'     Preserve customer and allocation isolation.
'
'     **Inspection Correction Audit**
'     Audit correction report creation.
'     Audit draft changes and authorized approval.
'     Record original and corrected inspection identifiers.
'     Record previous_line_id and outcome_revision.
'     Preserve correction reason and actor provenance.
'     Approved inspection evidence remains immutable.
'     Private evidence is not exposed in general audit.
'
'     **Financial Correction Audit**
'     Audit financial correction request.
'     Audit approval and rejection.
'     Audit posting and ledger impact.
'     Record financial correction identifier.
'     Record original financial source identifier.
'     Record previous_correction_id when present.
'     Record requester and independent reviewer.
'     Record effective amount before and after correction.
'     Record authorized reason and operation context.
'     Record related actual refund or payment identifiers.
'     Do not expose unnecessary sensitive evidence.
'
'     **Integrity Rules**
'     Audit is not the source of financial truth.
'     financial_corrections stores financial correction history.
'     deposit_transactions stores deposit ledger movements.
'     payments and refunds record actual cash events.
'     Audit records document authorized operations.
'     Domain changes and corresponding audit records
'     are persisted atomically where required.
'
' end note


@enduml
```
