# OrdersModule (M11) — customer drafts

The module exposes six authenticated, versioned customer draft routes under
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

Local readiness validation is not submission. Final external checks, submission,
assessment assignment, quote/pricing, booking and status transitions are outside
this stage. Any future non-FK reference writer must coordinate with the existing
order-row locking protocol; related modules must use restrictive foreign keys.
See Swagger (/docs in development) for the HTTP contract.
