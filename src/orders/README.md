# OrdersModule (M11) — customer orders

The module exposes six authenticated, versioned customer order routes under
`/v1/orders`: create/resume, list, details, partial update, delete and restart.
AppModule registers OrdersModule; the global AccessGuard and OrdersService
enforce CUSTOMER OWN permissions and ownership. All four write commands
require an Idempotency-Key; successful mutations, audit and replay records
commit in the same PostgreSQL transaction.

One DRAFT per customer/service is enforced by a partial unique index. Catalog
and Geography own service/package and address validation. Orders owns the
saved aggregate, optimistic version, local readiness report, and explicit
discard/restart. Do not create a draft while browsing Catalog.

Use the existing migrations, including CreateOrders and GrantOrderDraftDelete;
do not enable synchronize or regenerate already-applied migrations. The latter
adds orders.draft.delete OWN only to CUSTOMER. The accepted-quote foreign key
remains owned by the future Quotes migration.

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

Assessment assignment, quote issuance, booking and status transitions remain
outside this stage. Any future non-FK reference writer must coordinate with the
existing order-row locking protocol; related modules must use restrictive
foreign keys. See Swagger (/docs in development) for the HTTP contract.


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
