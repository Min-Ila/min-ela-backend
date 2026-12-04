# OrdersModule (M11) — customer orders

The module exposes seven authenticated, versioned customer order routes under
`/v1/orders`: create/resume, list, details, timeline, partial update, delete and restart.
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
requires manual pricing. The integration tests in draft-details.spec.ts use the
real routing and PricingService code with deterministic mock OSRM and rate data.
They do not require Docker, create a quote, mutate the database, or prove a
live OSRM connection.

`QuotesModule` is now registered in AppModule and wires the internal
`FurnitureQuoteIssuance` service to the exported `OrderQuoteReader`, Geography,
Pricing, Audit and Idempotency providers. No CUS-016 HTTP controller or public
quote endpoint is added yet. The temporary development policy uses a one-year
expiry and `DEVELOPMENT_HALF_UP`, but returns UNKNOWN tax treatment; issuance
therefore fails closed until Finance supplies approved per-charge tax policy.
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
STORAGE_COMPLETED is emitted only when storage_completed_at is persisted.
Status-based milestones come from recorded transitions, not invented dates
or versions. Version gaps are legitimate. Internal action codes, reasons,
actor IDs/types, audit data and history IDs are never exposed. The parent and
history are read in the same REPEATABLE READ transaction. No status writes,
new permissions, cross-module dependencies or migrations.

## Orders-owned QuoteOrderReader — integration handoff

OrdersModule exports OrderQuoteReader. Use readOwned(orderId, identity) for
authorization and owner identity before idempotency replay; it intentionally
does not require DRAFT or ready facts. For a new issuance only, call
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
bound via useExisting in QuotesModule. The module also registers the internal
issuance service and temporary development policy. No public quote endpoint is
included in this stage.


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
The transaction path is implemented, but the registered development policy
returns UNKNOWN tax classification, so it deliberately cannot issue a quote
until Finance supplies approved per-charge tax treatment. No resource
reservation, confirmation or public quote endpoint is added here.


## Quotes ownership boundary

`OrderQuoteReader` is exported for `QuotesModule` and remains the only Orders
boundary used by Quotes. It supports owner reads under `quotes.request` for
issuance and `quotes.read` for customer quote history/detail. Quote rejection
uses `lockForReject`, which delegates to Orders to lock the owned order and
validate the current version/status before Quotes updates its own quote row.
Quotes never reads or writes Orders entities directly.
