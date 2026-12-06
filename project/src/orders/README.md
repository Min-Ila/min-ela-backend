# OrdersModule (M11) — customer orders

The module exposes seven authenticated, versioned customer order routes under
`/v1/orders`: create/resume, list, details, timeline, partial update, delete and restart. QuotesModule adds quote routes and the ORD-01 recovery command under the same prefix.
AppModule registers OrdersModule; the global AccessGuard and OrdersService
enforce CUSTOMER OWN permissions and ownership. All four write commands
require an Idempotency-Key; successful mutations, audit and replay records
commit in the same PostgreSQL transaction.

One DRAFT per customer/service is enforced by a partial unique index. Catalog
and Geography own service/package and address validation. Orders owns the
saved aggregate, optimistic version, local readiness report, and explicit
discard/restart. Do not create a draft while browsing Catalog.

Use the existing migrations, including CreateOrders, GrantOrderDraftDelete
and CreateQuotes; do not enable synchronize or regenerate already-applied
migrations. GrantOrderDraftDelete adds orders.draft.delete OWN only to CUSTOMER.
The Quotes migration owns the accepted-quote foreign key and has already been
added to the repository.

Local readiness validation is not submission. Normal draft reads never refresh
saved address snapshots. Furniture Moving now has an internal quote preparation
path; the DRAFT response contract remains unchanged.

## Furniture Moving Single Trip — internal Quotes handoff

OrdersModule exports OrdersService. Its
`getFurnitureMovingSingleTripFacts(identity, orderId, expectedVersion, manager)`
requires an active caller-owned transaction, customer ownership, the
`quotes.request` OWN permission, DRAFT status, matching version, complete local
requirements, active Catalog service, and current owned/covered Geography
addresses. Material changes require address reselection. The result contains the
service identity, order version, one approved Single Trip, and the two trusted
coordinate/floor/elevator projections. No network or order mutation occurs.

Quotes owns the production CUS-016 orchestration:
1. Collect these facts in a short repeatable-read transaction.
2. After commit, call Geography's RoutingService.getRoute with the trusted
   origin and destination. A route failure must block pricing.
3. In a caller-owned issuance transaction, revalidate and compare the same
   order version and trusted facts before using the route. Pass the service
   identity, the server-selected asOf, trips, road distance, and floor/elevator
   facts to PricingService.calculate with the transaction manager.
4. Complete remaining workflow/resource checks, approved tax policy and
   immutable quote issuance. Never treat the pre-tax subtotal as a final quote.

Inspection requests require an approved assessment; requested temporary storage
requires manual pricing outside the opt-in customer demo. The integration tests in draft-details.spec.ts use the
real routing and PricingService code with deterministic mock OSRM and rate data.
They do not require Docker, create a quote, mutate the database, or prove a
live OSRM connection.

`QuotesModule` is registered in AppModule and wires `FurnitureQuoteIssuance`
to the exported `OrderQuoteReader`, Geography, Pricing, Audit and Idempotency
providers. It exposes the Customer quote request, history, detail and rejection
routes. The temporary development policy uses a one-year expiry,
`DEVELOPMENT_HALF_UP` and the development tax policy (5% illustrative seeded rate
when the demo flag is enabled, otherwise zero). Production issuance requires
Finance-approved policy.
Booking and later status transitions remain separate. Any future non-FK
reference writer must coordinate with the existing order-row locking protocol;
related modules must use restrictive foreign keys. See Swagger (/docs in
development) for the existing HTTP contract.


## CUS-015 — customer details after DRAFT

GET /v1/orders/{orderId} retains the existing DraftDetailsResponseDto for DRAFT.
For other statuses, it returns OrderDetailsResponseDto: the common summary,
persisted stops (safe address snapshots, contacts, windows), saved
requestDetails and recorded milestone timestamps. The saved trip count is
authoritative for this projection; it is not recalculated from draft choices.
Neither read path modifies the order. Non-DRAFT reads do not recheck current
catalog eligibility, coverage or availability. All reads require orders.read
OWN and an active CUSTOMER; a missing or foreign order returns 404.

The new projection represents saved request data, not the accepted agreement.
Quotes, invoice/deposit/boxes summaries and action availability remain pending
their owning module integrations; allowedActions is empty until actual action
policies exist. No status transitions, extra permissions or migrations.
Swagger source annotations describe both response shapes; checked-in generated
API exports should be refreshed with the project export workflow after tests.


## CUS-026 — customer timeline

GET /v1/orders/{orderId}/timeline returns a chronological CustomerTimelineEventDto
array for the authenticated owner, with orders.read OWN. ORDER_CREATED uses
orders.created_at (DRAFT creation is not separately stored in status history);
STATUS_CHANGED uses recorded from_status, to_status and changed_at only.
STORAGE_COMPLETED is emitted when storage_completed_at is persisted, or from
the private matching simulated completion marker in an enabled isolated demo.
Status-based milestones come from recorded transitions, not invented dates
or versions. Version gaps are legitimate. Internal action codes, reasons,
actor IDs/types, audit data and history IDs are never exposed. The parent and
history are read in the same REPEATABLE READ transaction. No status writes,
new permissions, cross-module dependencies or migrations.

## Orders-owned QuoteOrderReader — integration handoff

OrdersModule exports OrderQuoteReader. Use readOwned(orderId, identity, manager)
to authorize the owning customer and lock their grant before idempotency replay.
Replay remains valid after the order leaves DRAFT. For a new issuance only, call
readIssuable({identity, orderId, expectedVersion}) before external routing,
then lockIssuable(command, manager) in the Quotes issuance transaction.
Both issuance reads share the existing locked validation and return the actual
stop IDs, persisted moving window, verified coordinates and floor/elevator
facts for Furniture Moving Single Trip without add-ons. submissionReady
means Orders-local readiness only; operational availability and approved
commercial policy checks remain with their owning modules.

The Quotes consumer contract now separates readOwned from readIssuable,
keeping authorized same-key replay independent of the current editable state.
The real OrderQuoteReader structurally satisfies QuoteOrderSource and is now
bound via useExisting in QuotesModule. The module also registers the issuance
service and temporary development policy.


## Quote issuance — atomic initial order transition

After successful FINAL quote and line writes, Quotes calls the Orders-owned
markIssued in the same transaction. The first DRAFT issuance increments the
order version and moves it to AWAITING_APPROVAL, appending status history and
a redacted order audit. The quote snapshot/baseOrderVersion/requestHash use
the committed post-transition version so later acceptance validates correctly.
An unchanged, unaccepted AWAITING_APPROVAL order may request a replacement
quote at the current version; no duplicate status event/version increment is
written. The legacy draft-edit and draft-only inspection methods are unchanged.
A same-key replay performs only authorization, not another transition. All
quote, line, order, history, audit and idempotency writes commit together.

## Quoted order recovery (ORD-01)

`POST /v1/orders/{orderId}/recover-for-rescheduling` is mounted by QuotesModule
(`OrderRecoveryController`, because it also withdraws the quote) and calls the Orders-owned
`lockForRecovery` and `markRecovered` through `OrderQuoteReader`. Only an
unaccepted AWAITING_APPROVAL order whose saved appointment has started (any
stop window with start <= now) is eligible. The order row is locked before the
quote row, matching acceptance and rejection. The order keeps its id and moves
to DRAFT at version + 1; the stop windows, pending windows and demo assessment
are cleared and an approved consultation trip count is reset. The ACTIVE quote
becomes EXPIRED or SUPERSEDED (never deleted), and status history
(`APPOINTMENT_EXPIRED_RECOVERY`), typed Audit and the idempotency receipt commit
in the same transaction. Accepted, confirmed, cancelled, completed and other
statuses are refused with `ORDER_RECOVERY_NOT_ELIGIBLE`; no financial record is
changed. See [FRONTEND_ORDERS_HANDOFF.md](../../../docs/frontend/FRONTEND_ORDERS_HANDOFF.md).
The development fixture allows end-to-end issuance with the seeded illustrative
service tax when opted in, otherwise zero tax. Production
issuance remains closed pending Finance policy. Resource reservation and
confirmation are later workflows.


## Quotes ownership boundary

`OrderQuoteReader` is exported for `QuotesModule` and remains the only Orders
boundary used by Quotes. It supports owner reads under `quotes.request` for
issuance and `quotes.read` for customer quote history/detail. Quote rejection
uses `lockForReject`, which delegates to Orders to lock the owned order and
validate the current version/status before Quotes updates its own quote row.
Quotes never reads or writes Orders entities directly.

## Customer inspection path (CUS-024)

The opt-in development customer flow now supports Furniture Moving inspection
requests through the existing final quote and booking operations. See
[assessment request](../assessments/README.md) for the transition,
frontend instructions and safety boundaries.

## Optional box count calculator (CUS-022)

The development customer flow exposes an authenticated, read-only box-count
estimate for Box Rental and Box Rental + Moving. The existing draft PATCH
can retain a typed calculator snapshot without changing the chosen box
quantity automatically. See [calculator contract](box-calculator/README.md).

## Customer box quote facts (T06a)

The opt-in development path rechecks each planned box stop, the Catalog and
local draft requirements before issuing or accepting the quote. It exposes
selected quantity, optional calculator history, packing and the saved phase
windows via OrderQuoteReader only. Existing quote endpoints and atomic
Orders history/confirmation transitions are reused. Flag-enabled storage facts
carry only validated dates and duration; Quotes owns the provisional pricing.
Flag-off storage requires manual pricing.

## Full Moving quote facts (T07)

The opt-in quote reader rechecks the locked selected package, service, saved
addresses and phase requirements. It projects the authoritative Catalog
allowances and permitted extras, not customer-supplied prices or trip/box
counts. The selected package determines the two- or four-stop plan. Legacy
packages requiring inspection and inactive packages cannot be quoted in this
path. The existing atomic issuance and confirmation transitions apply.

## Customer status progression (T08)

The isolated development execution worker owns no HTTP route. Orders advances
only persisted demo-marked confirmations, using a row lock and expected
version/accepted-quote checks. The existing CUS-015 order detail, CUS-014 list
and CUS-026 timeline read the committed states without causing mutations.
Customer responses omit internal execution marker, actors and reasons.
The demo storage milestone is a read-only projection while the flag is
enabled. Actual storage fields and financial records remain untouched.
See [booking](../booking/README.md#t08--isolated-development-order-execution).


## T09 — completion evaluation in the isolated demo

The worker evaluates the recorded development-only execution sequence before
advancing from COMPLETED to CLOSED. The existing customer detail and timeline
show both milestones and retain storage completion on CLOSED. No customer
rating or status-edit command is added; the approved OPS-031 real completion
evaluation remains outside the customer demonstration. The simulation
does not establish or modify any real financial or operational obligations.
