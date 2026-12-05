# OrdersService — Stage 4D (safe draft discard/restart, including 4A–4C)

Merge services/ from this archive into the existing src/orders/ on
feature/orders, replacing matching files. The Stage 4C DTOs must already be
installed. Do not delete the rest of src/orders/ or change another module.
No new packages are required.

## New Stage 4D: explicit discard and restart

- deleteDraft(identity, orderId, { expectedVersion }): Promise<void> requires
  an ACTIVE CUSTOMER with orders.draft.delete OWN scope.
- restartDraft(identity, orderId, { expectedVersion }) requires both
  orders.draft.delete OWN and orders.create OWN and returns a fresh safe
  summary (new UUID, new order number, version 1, same customer/service,
  null package and empty versioned config). Do not carry forward previous
  stops, details, notes or options.
- Both operations validate id/version, lock the parent by authenticated
  customer ID and UUID, and check DRAFT status and expectedVersion. Missing
  or foreign order -> 404, non-DRAFT/stale version/protected record -> 409.
  Create does not implicitly discard a draft. No service activation check
  is made on discard; restart checks the service is startable before deleting.
- A draft with a quote, lifecycle evidence, status history or a protected
  operational/financial reference is not discardable. Warehouse assignment
  is conservatively blocked pending the agreed warehouse workflow policy.
  Selecting a package is not itself a blocker. Do not remove historical
  records, address-book entries or data belonging to other modules.
- Only draft-owned order_stop, order_box_details, order_property_details
  and order_transport_details rows are deleted, followed by a conditional
  parent delete using id/customer/status/version. Restrictive FKs must
  remain the final integrity barrier; SQLSTATE 23503 from delete is mapped
  to a safe protected-reference conflict. A missing/multiple affected
  parent row is treated as a version conflict.
- Deletion, replacement (restart only), and redacted audit append all run
  within ONE DataSource transaction using its manager. Any failure aborts
  the transaction, preserving the original draft and its children. The
  PostgreSQL sequence may have gaps after rollback; numbers are unique, not
  promised gapless. No partial success or fallback draft on restart failure.
- ORDER_DRAFT_DELETION_PORT is REQUIRED, without a permissive placeholder.
  A future integration adapter must check all actual protected references
  (including unaccepted quotes, tasks, assessments, box reservations,
  invoices, payments, financial corrections, deposits/settlements, and
  other operational references) using the same manager. Check applicable
  non-FK references as well; use real database FKs with RESTRICT and
  coordinate locking with reference writers. Audit is append-only and uses
  textual entity references; retain old audit evidence, do not delete it.
  The port must append actor/action/request context and minimal before/after
  references transactionally, without raw notes, address snapshots, contacts
  or secrets. Audit action names must map to the actual Audit module contract.
- The RBAC owner must register the approved orders.draft.delete permission
  and grant OWN to the CUSTOMER role. This package does not touch the registry,
  role seeds, guards or other modules. Until registration/grant, access is
  denied under RolesService. Do not reinterpret orders.cancel as deletion.
- Candidate HTTP contracts only: DELETE /v1/orders/:id?expectedVersion=4
  (204) and POST /v1/orders/:id/restart with { "expectedVersion": 4 }
  (replacement summary). Confirm paths, statuses, and headers with the real
  API specification before adding controllers. Implement actual idempotency
  support per Handbook before public exposure: replay of a successful
  restart must return its original result, not create another draft.
  Calling the internal method again with the old UUID returns 404; this is
  not a substitute for an idempotency contract.
- No migrations, actual cross-module adapters, public routes or application
  registration in this package.

## Stage 4C resume read (retained)

- getDraftDetails(identity, orderId) requires ACTIVE CUSTOMER and orders.read
  OWN. The order is queried by both id and identity-derived customerId before
  reading any child data. A foreign or absent UUID returns the same 404.
  The separate getOrderDetails entry point now supports a core non-DRAFT read.
- One REPEATABLE READ transaction reads the parent version and related tables
  from the same committed database snapshot. This is a read-only code path,
  not a pessimistic write lock; the Catalog read-mode adapter must not take
  write locks, mutate data, or invoke external providers.
- Exposes saved notes, package/service IDs and version, logical address slots,
  all persisted stop views (including inactive scope), merged phase windows
  and per-stop contact overrides, box/transport/property details, assessment,
  storage, optional extras, and local missingFields/issues. Pending windows
  and contacts are recovered from the validated config; explicit null is kept
  where meaningful. A deleted address-book source has addressId=null while
  its saved snapshot remains displayable.
- DraftLocalRequirementsResponseDto is intentionally not readyForNextAction.
  The read and update reuse inspectDraftStops and reviewDraftRequirements to
  avoid diverging business rules. Inactive service/package and incompatibility
  are review issues, not reasons to erase the draft. No revalidation of live
  address ownership/coverage is performed on read; that happens on selection
  and before next actions. No OSRM, pricing, assessment, reservation, version
  bump, or writes.
- Geography's port gains the pure projectDraftAddressSnapshot function.
  The adapter decodes agreed saved snapshot versions, not the current
  address-book entry. The response schema is an explicit safe consumer-owned
  projection of ERD address fields; unknown extra properties are stripped
  and invalid projections fail closed. BIGINT areaId is kept as a string.
  The actual persisted address_snapshot contract and final HTTP response must
  be verified with Geography and the API Specification. No raw JSONB/internal
  notes, or unrelated user fields are returned.
- Response is a display/editing view, not a PATCH DTO: frontend must send only
  the changed allowed input fields + expectedVersion, never echo snapshot or
  the complete response. Obsolete stops are marked applicable=false, and
  ambiguous logical address selections are flagged rather than silently chosen.
- getDraftDetails remains a draft-only internal method. CUS-015 dispatches
  through getOrderDetails: DRAFT keeps this projection; other statuses use
  readProgressedOrderDetails to return safe saved request details and recorded
  milestones. Quote and financial summaries and lifecycle actions are pending.


## Stage 4B update operation (retained)

OrdersService.updateDraft(identity, orderId, patch) validates the trusted
Auth0 identity using the existing UsersService/RolesService and requires an
ACTIVE CUSTOMER with orders.update OWN scope. The controller must supply
identity from JwtAuthGuard/CurrentIdentity and the global DTO validation.
It is an internal operation, NOT an exposed HTTP endpoint.

- Load by id AND authenticated customer_id inside a transaction, taking a
  pessimistic write lock on the aggregate root (order row).
- Non-owned/absent order -> 404; non-DRAFT or version mismatch -> 409.
- Read related rows through the transaction-scoped EntityManager.
- Resolve the currently selected/proposed service/package policy via Catalog,
  apply validateDraftPatch to the persisted state + supplied fields, verify
  supplied addresses through Geography, then prepare the exact changes.
- Omitted fields preserve previous values. The previous validator's rules
  remain unchanged. The caller must apply the structural DTO validation.
- For an effective change execute a parameterized CAS UPDATE including
  id, customerId, status=DRAFT and version=expectedVersion. Increment the
  parent version once. Check affected=1 before writing any child rows.
- Persist stops, box/property/transport details in the very same transaction.
  Failure anywhere propagates and rolls back both parent and child writes.
- On a true no-op, leave timestamps/version untouched; return changed=false.
- Return a safe summary and local missingFields/issues (not a final readiness
  flag). No quote, automatic submission, reservation or assessment is created.

## Storage mapping (local physical design)

- New drafts write request_config.schema_version=1. The original empty {}
  remains readable. Zod validates the versioned persisted config, including
  only extraComponentCodes, inspectionRequested, temporaryStorage and
  draft-only pendingWindows/pendingContacts. Unsupported versions/keys fail
  closed rather than overwriting unknown data. Calculator input schema is
  intentionally not introduced yet. Future owners must extend/version this
  schema deliberately. No raw client JSON is persisted.
- Order_stop requires a real server snapshot. If a valid phase window or
  contact arrives before the corresponding address, temporarily keep it in
  the typed request_config. Once a real stop is created, move contact and
  phase data to the stop and remove the pending config entry. One pending
  moving window covers both pickup/dropoff; while one exists, its persisted
  window is the source for that phase and the next stop uses the same range.
  Phase timestamps are canonical UTC ISO strings in JSON and Date/timestamptz
  in stops. Null clears a phase; null contact fields explicitly clear them.
- Explicit supplied address selection always invokes Geography to check
  ownership, coverage and create a fresh snapshot; same ID twice in one
  patch resolves once. Existing snapshots are retained on unrelated edits,
  including when address_id was set NULL by address-book deletion. No OSRM
  calls, no placeholder snapshots. New stops use profile contact defaults
  when available unless specifically overridden; contact is required by
  confirmation, not by draft save.
- Stable stop ranks: delivery=1, pickup=2, dropoff=3, return=4; gaps are
  intentional and valid under the ERD's sequence_no >= 1 constraint.
  This prevents collisions when an agreed package adds box steps. Fixed
  mapping for Box Rental, Box + Moving, Furniture. Full Moving always has
  moving stops; optional box stop mapping must be resolved from the actual
  policy, not guessed from a package ID.
- packageId/customerNotes in orders; boxQuantity in order_box_details;
  property data in order_property_details with numeric area mapped to a
  decimal string (clear both fields -> remove empty details row);
  customer-entered trips in order_transport_details (Furniture only,
  TRIP_BASED). Explicit assessment may leave the count NULL. Do not calculate
  trips for Box + Moving or Full Moving until their actual capacity rules.
- Storage is a separate optional config selection. requested=false clears
  its period; supplied contradictory period is rejected. Extras are a full
  replacement set, sorted; [] removes selections. Unrelated edits do not
  silently discard existing incompatible extras/quantities.
- Package changes requiring removal or remapping of existing stop data
  are fail-closed with PACKAGE_SCOPE_REVIEW_REQUIRED (409) until the
  real Catalog/Workflow reconciliation contract is established. This is
  not a new business ban on changing packages: valid changes on unaffected
  plans are allowed. Existing obsolete data due to changed catalog scope
  is preserved and flagged for review. Ineligibility caused by a valid
  property/address edit is reported without replacing the package.
- Existing inactive service/package remains editable with review issues;
  explicitly selecting a new inactive package is refused. Recheck all
  relevant activation, eligibility, quantity/operating-window policies,
  assessment and coverage before next actions.

## Integration is still intentionally blocked

ORDER_CATALOG_PORT now also resolves immutable service kind + proposed
package scope and reviews eligibility. ORDER_GEOGRAPHY_PORT requires actual
ownership/coverage/snapshot behavior. Both are local consumer contracts, not
existing public APIs or implementations. Bind real adapters once team APIs
are available. They must use the transaction context and an appropriate lock
policy. No permissive stand-ins. Commercial bounds and scheduling rules,
full-moving scope reconciliation, actual implementation of the safe address snapshot projection,
Audit and Idempotency are still integration work. The snapshot structure
beyond its version must match Geography's agreed safe typed contract.
Authorization follows current user/permission on each operation; strict
coordination of concurrent role/account changes still needs Auth/RBAC policy.
The user ID and fields are never accepted as arbitrary actor input.

OrdersModule/AppModule remain unchanged/unregistered. Do not expose routes,
generate migrations, enable synchronize or run the application against
incomplete schemas. Install the bigint sequence orders_order_number_seq starting at 1 and partial unique index UQ_orders_customer_service_draft from 4A
and the deferred FKs on coordinated migrations.

Discard/restart now have internal services and explicit protection/audit
boundaries. Public exposure is deliberately blocked until the RBAC,
Catalog, Geography, protected-reference, Audit and Idempotency adapters
and coordinated database constraints are implemented and tested.

## Verification

npm run build
npm test -- src/orders

Eight new targeted deletion/restart tests (52 total across all stages).
The mocks verify owner/status/version, CAS and write ordering, no-op behavior,
pending data materialization, mapping, safe read projections and package review. They do NOT prove
database locking or rollback. Later integration tests must exercise the
actual PostgreSQL constraints, two simultaneous patches, a child failure
after CAS, rollback of the parent version and all child writes, protected
reference creation racing with discard, restart racing with create/update,
audit/insert failure after old draft deletion, and idempotent restart replay.
Mocks verify service call order and failure propagation, not real SQL rollback.
