# Orders — Stage 5: Customer draft HTTP boundary

## Install

Merge `controllers/` and `dto/` from this archive into the existing
`project/src/orders/` folder on feature/orders. Stages 1–4D must already be present.
No other directory should be replaced. No new npm dependencies.
OrdersModule and AppModule intentionally remain unchanged. No live route
is registered by this package.

## Contract status

Candidate HTTP contract derived from System Handbook section 10
(API design), Technical Feature Flows, approved draft decisions,
and the existing project configureApp/Auth/RBAC conventions.
The separately mentioned final API Specification/OpenAPI document was not
available. Confirm these route details with the team before exposing them.
The existing project enables URI versioning (v1), no extra /api prefix.

All operations require a Bearer access token, ACTIVE CUSTOMER role, and
the specified OWN permission. JwtAuthGuard supplies verified identity
via CurrentIdentity. OrdersService enforces role, permission, and
ownership/state inside domain operations. The controller does not accept
an actor/customer ID from the caller or duplicate service rules.
Existing configureApp provides strict global validation, DTO transformation,
and GlobalExceptionFilter. Use that configuration in the real application.

| HTTP | Path | OWN permission | Input | Success |
| --- | --- | --- | --- | --- |
| POST | /v1/orders | orders.create | CreateDraftOrderDto | 201 new / 200 existing; StartDraftResponseDto |
| GET | /v1/orders | orders.read | OrderQueryDto | 200 PaginatedOrdersResponseDto |
| GET | /v1/orders/:orderId | orders.read | UUID | 200 DraftDetailsResponseDto (DRAFT) / OrderDetailsResponseDto (non-DRAFT) |
| PATCH | /v1/orders/:orderId | orders.update | UUID + UpdateDraftOrderDto | 200 UpdateDraftResponseDto |
| DELETE | /v1/orders/:orderId | orders.draft.delete | UUID + expectedVersion query | 204, no body |
| POST | /v1/orders/:orderId/restart | orders.draft.delete AND orders.create | UUID + DraftVersionDto | 201 OrderSummaryResponseDto |

GET detail now returns the existing draft response for DRAFT and a saved
request/milestone projection for non-DRAFT. Quote, financial and lifecycle
action projections are still pending owning module integrations. The list may
include all own order statuses. No admin/staff APIs in this stage.

## Frontend sequence

1. After service selection, GET /v1/orders?serviceId=3&status=DRAFT.
   This is strictly a read and does not create drafts. If no draft exists,
   show Start; if one exists, offer Resume or Start over. No duplicate
   lookup endpoint; list already has the required filters.
2. On explicit Start, POST /v1/orders with precisely `{"serviceId":3}`.
   New draft: 201 and Location: /v1/orders/<id>.
   A concurrently created or previous draft: 200 and created=false.
   Both return `{"created":true|false,"order":{...summary}}`.
   Do not assume POST always creates a record. Never delete on POST.
3. Resume: GET /v1/orders/<id>. Use the latest version and saved selections.
4. Save partial step: PATCH /v1/orders/<id>, e.g.
   `{"expectedVersion":1,"boxQuantity":4}` (when applicable).
   Response contains changed, order, and requirements (missingFields/issues).
   Missing fields are normal in drafts. Invalid supplied data fails immediately.
   A no-op keeps the version unchanged. Use returned order.version on next
   write. Stale version: refresh and reconcile; do not blindly retry overwrite.
   Local requirements do not imply permission to quote/book.
5. Explicit discard: DELETE /v1/orders/<id>?expectedVersion=2.
   No response body (204). An inactive service can still be discarded.
6. Explicit restart: POST /v1/orders/<id>/restart with
   `{"expectedVersion":2}`. Return the new ID/version and Location header.
   Switch the UI to the new ID. Never reuse the old ID after success.
   Idempotency replay must be integrated before exposing this command:
   the contract does not yet define the final key/header/hash/replay policy.

Creation and restart use the /v1 Location URI as configured in the provided
baseline. Review if a later deployment adds a global path prefix.

## Errors

Use the real existing envelope (no new error filter):
`{"error":{"code":"ORDER_VERSION_CONFLICT","message":"...","details":[]}}`
The request ID is in the `x-request-id` response header, not a JSON body field.
400 invalid UUID / DTO / supplied business data, 401 missing/invalid token,
403 role/permission, 404 missing/non-owned order, 409 state/version/protection
and other business conflicts. Specific Catalog/Geography error codes are
controlled by their actual adapters. Never interpret 200 with an error payload.
Swagger documents the candidate operations, input/response DTOs, bearer auth,
HTTP status variants and Location on creation. It will appear in /docs only
after actual controller registration.

## Integration gates (do not skip)

- Import AuthModule, UsersModule, RolesModule and TypeOrmModule appropriately.
- Provide actual ORDER_CATALOG_PORT, ORDER_GEOGRAPHY_PORT, ORDER_DRAFT_DELETION_PORT
  adapters as agreed with owners. Never register fake or permissive providers.
- Register/grant orders.draft.delete OWN coordinated with the RBAC owner.
- Build actual audit/protected-reference checks and idempotency/replay support,
  particularly for restart and any commands required by the Handbook.
- Apply coordinated migrations and FKs; confirm the database sequence,
  partial unique index and concurrency/rollback behavior on real PostgreSQL.
- Confirm the final API contract and enable routes only after the above.
  The controller has no handwritten auth logic and no change to teammate files.

## Verification

Run from the project root:
```bash
npm run build
npm test -- project/src/orders
```

Nine focused HTTP contract tests start an isolated Nest application with the
existing configureApp, real JwtAuthGuard and CurrentIdentity. JWT verification
and OrdersService are mocked. Checks include 401, strict input validation,
URI versioning, query conversion, 200/201/204, correct delegated identity and
parameters, safe error envelope, detail behavior, and Swagger generation.
No real JWT verification, DB, idempotency or external modules are exercised.
The existing service/DTO/validator tests are retained (61 total tests).
