# Orders (M11) and customer Quotes (M12): frontend handoff

Scope: the editable DRAFT lifecycle plus the currently implemented customer quote
request/read/reject/accept routes. There is no separate order submission or
real resource reservation API in this handoff. Development customer-flow
assessment and quote acceptance are described below.
Use Swagger at `/docs` on the running development backend for the DTO schemas.
For the isolated four-service customer demonstration, see the dedicated
[setup and screen flow](docs/frontend/customer-demo/README.md),
[customer OpenAPI](docs/frontend/customer-demo/openapi.json) and
[customer Postman](docs/frontend/customer-demo/postman_collection.json).
The default root OpenAPI and Admin contract files remain separate.

## Authentication and write safety

- All endpoints below are relative to the backend origin. API version is in the URL.
- Send `Authorization: Bearer <access-token>` for an active CUSTOMER with OWN permissions.
- Every draft POST/PATCH/DELETE and the CUS-016 quote request require
  `Idempotency-Key: <value>`. Generate a new key for each new logical action;
  retry the same request with the same key and payload for up to 24 hours.
  Quote rejection (CUS-020) does not currently use an idempotency header.
  Never reuse a key for a different action.
- For PATCH, DELETE and restart use the most recent returned `version` as
  `expectedVersion`. Serialize saves for a given draft. On version conflict,
  GET the current draft and let the user reconcile changes. Use a new key after
  correcting payload or version.
- Do not send customer identity, status, price, snapshots, warehouse assignment,
  number of trips, storage days or server-owned fields.

## Endpoints

| Method and path | Request | Success |
|---|---|---|
| POST /v1/orders | JSON `{"serviceId":1}` (use actual catalog ID) | 201 new or 200 existing: `{created, order}` |
| GET /v1/orders | Optional query `status=DRAFT&serviceId=1&page=1&limit=20` | 200: `{items,total,page,limit,totalPages}` |
| GET /v1/orders/:orderId | UUID | 200: draft or progressed order details |
| GET /v1/orders/:orderId/timeline | UUID | 200: chronological timeline |
| PATCH /v1/orders/:orderId | JSON `{expectedVersion, ...changedFields}` | 200: `{changed,order,requirements,temporaryStorage}` |
| DELETE /v1/orders/:orderId?expectedVersion=1 | No body | 204, no response body |
| POST /v1/orders/:orderId/restart | JSON `{"expectedVersion":1}` | 201: new order summary |
| POST /v1/orders/:orderId/recover-for-rescheduling | JSON `{"expectedVersion":6}` + `Idempotency-Key` | 200: same order summary, `DRAFT` |
| POST /v1/orders/:orderId/quotes | JSON `{"expectedVersion":6}` + `Idempotency-Key` | 201: `QuoteView` |
| GET /v1/orders/:orderId/quotes?page=1&limit=20 | Pagination query | 200: `QuoteView[]`, newest first |
| GET /v1/orders/:orderId/quotes/:quoteId | Quote UUID | 200: `QuoteView` |
| POST /v1/orders/:orderId/quotes/:quoteId/accept | JSON `{expectedVersion,requestHash,consent:true}` + Idempotency-Key | 200: confirmed order (opt-in) |
| POST /v1/orders/:orderId/quotes/:quoteId/reject | JSON `{"expectedVersion":6,"reason":"..."}` | 200: rejected `QuoteView` |
| GET /v1/availability/windows | Query serviceId, areaId, date, phase | 200: candidate windows (opt-in) |
| POST /v1/box-calculator/estimate | JSON serviceId, propertyType, roomsCount, density | 200: estimate (opt-in) |
| POST /v1/orders/:orderId/assessment-request | JSON expectedVersion, preferredWindow? | 200: AWAITING_INSPECTION (opt-in) |

An order summary has `id, orderNumber, serviceId, packageId, status, version,
createdAt, updatedAt`. The UUID is used for subsequent calls. Restart returns
a new UUID and version 1. GET details supports DRAFT and subsequent customer order states. Paginated
listing can filter any known status. Maximum limit is 100.

## Screen flow

1. Browsing services and packages is read-only through Catalog. Do not create
   drafts from browsing.
2. When the customer is ready to start, look up the existing draft using GET
   list filtered by serviceId and DRAFT. Show Resume or Start over if one exists.
   Resume via GET details. Only an explicit confirmed action may call restart.
3. If no draft exists, POST serviceId (numeric, not a string). A race can
   return an already existing draft (created=false). Never assume POST discarded
   it. There is one active draft per customer/service, not per package.
4. Save step-by-step via PATCH with expectedVersion and only changed fields.
   After success use the returned version, even when a save is a no-op.
   GET details when the UI needs the complete persisted state.
5. GET or PATCH returns local readiness, not a submission or booking guarantee.
   For the currently supported Furniture Moving Single Trip flow, CUS-016
   requests a quote using the latest `expectedVersion`. With the development
   customer flow enabled, Furniture Moving Consultation/Inspection follows the
   separate CUS-024 path below. Box Rental and Box Rental + Moving also
   use CUS-016 with the opt-in customer flow, including optional temporary
   storage. Full Moving uses the same versioned quote endpoint with the selected
   package.


## Customer Quotes (CUS-016/017/018/020)

- `POST /v1/orders/:orderId/quotes` body: `{"expectedVersion": <current order version>}`.
  Send a new `Idempotency-Key` for a new quote request and reuse it only for the
  same retry. An authorized replay returns the original quote ID with its
  current status. The server calculates the amount. Send only the order version.
- Furniture Moving Single Trip uses CUS-016; the opt-in development inspection
  path first submits CUS-024 and waits for the server to issue the final quote.
  CUS-016 cannot complete a pending assessment. Box Rental and Box Rental +
  Moving (with optional PACKING) use CUS-016 with the opt-in customer flow.
  Full Moving uses CUS-016 and CUS-019 under the same opt-in flag; the package
  determines box quantity, included rental days and trips. Only non-included
  approved extras, additional box-days, road distance and applicable floors
  are charged beyond the base package. Optional storage is a separate line.
  Refundable box deposit is separate from service price and tax. No client price
  or quantity override is necessary.
- With `DEMO_CUSTOMER_FLOW=true`, the development seed provisions a 5%
  illustrative service tax; refundable deposits are not taxable. The default
  non-opted-in development flow retains zero tax. Both use half-up rounding
  and a 365-day expiry. Use the returned tax total and expiry. Production
  issuance returns `503 QUOTE_POLICY_NOT_CONFIGURED` when the calculation
  reaches the policy check. Production requires Finance-approved tax, expiry
  and rounding rules.
- `GET /v1/orders/:orderId/quotes?page=1&limit=20` returns an array of
  `QuoteView` items ordered newest first. The response includes quote totals,
  expiry, status, safe line projections and `allowedActions`. It does not expose
  internal request/component/calculation snapshots or rate IDs.
- `GET /v1/orders/:orderId/quotes/:quoteId` reads one quote only when it belongs
  to the supplied owned order.
- `POST /v1/orders/:orderId/quotes/:quoteId/reject` body:
  `{"expectedVersion": <current order version>, "reason": "optional"}`.
  The expected version must match both the current order and the quote's
  `baseOrderVersion`. Rejection changes quote status and writes audit history;
  it does not cancel the order or change the order version.
- With `DEMO_CUSTOMER_FLOW=true` in development/test, CUS-019 is enabled:
  `POST /v1/orders/:orderId/quotes/:quoteId/accept`. Send
  `{"expectedVersion": <current version>, "requestHash": "<quote requestHash>", "consent": true}`
  and a unique Idempotency-Key, reusing it for retry only.
  Use ACCEPT only when present in allowedActions. The customer must explicitly
  consent. On success, the returned order is CONFIRMED.
- Accepted quotes expose agreementSummary; otherwise it is null. Expired ACTIVE
  quotes are returned as EXPIRED on reads; the read does not mutate DB status.

## Recovering a quoted order after its appointment passed (ORD-01)

An `AWAITING_APPROVAL` order whose saved appointment has started can no longer
be accepted. Acceptance returns `422 DRAFT_VALIDATION_FAILED` with a
`WINDOW_IN_PAST` detail from the exact start instant onward, or
`409 BOOKING_WINDOW_UNAVAILABLE` if the start passes while the acceptance is
being processed. Offer an explicit "choose a new time" action that calls:

- `POST /v1/orders/:orderId/recover-for-rescheduling` with
  `{"expectedVersion": <current order version>}` and a new `Idempotency-Key`.
  Reuse the key only for a retry of the same request. Requires `orders.update`
  OWN; it is mounted by default and does not need the demo flag.
- Success returns `200` with the same order ID, `status: "DRAFT"` and the next
  version. Draft restart is different: it deletes the draft and creates a new ID.
  Recovery never deletes or replaces the order.
- All saved windows are cleared. Choose new windows with PATCH, then request a
  new quote. For a Furniture Moving inspection, request the inspection again.
- The previously active quote becomes `SUPERSEDED`, or `EXPIRED` when it is past
  its own expiry. It stays in quote history, keeps its amounts and can never be
  accepted. Earlier rejected or expired quotes are unchanged. Consent is given
  again when accepting the new quote.
- The timeline shows a `STATUS_CHANGED` event from `AWAITING_APPROVAL` to
  `DRAFT`.
- Recovery is refused with `409` when every saved appointment is still bookable
  (`ORDER_APPOINTMENT_NOT_EXPIRED`), when the order is not awaiting approval or
  has an accepted quote (`ORDER_RECOVERY_NOT_ELIGIBLE`), or when another draft
  of the same service exists (`ORDER_RECOVERY_DRAFT_EXISTS`). Confirmed,
  cancelled, completed and closed orders are never recoverable. See the
  [error registry](API_ERROR_CODES.md#quoted-order-recovery-ord-01).

## Tracking after confirmation (T08–T09)

- After CUS-019 returns CONFIRMED, poll the existing
  `GET /v1/orders/:orderId` and `GET /v1/orders/:orderId/timeline`
  approximately every 3–5 seconds. My Orders uses the existing GET list.
  Render the status returned by the backend; do not POST or PATCH a status,
  infer a state from appointment dates, or advance state locally.
- In the opt-in isolated demonstration, new confirmed orders advance through
  SCHEDULED and IN_PROGRESS, then RETURN_INSPECTION only for box-bearing
  services, then COMPLETED and finally CLOSED after the internal simulated
  completion evaluation. Each phase lasts at least 15 seconds; optional
  storage adds another 15 seconds. Timing can be slightly longer due to polling.
  Older confirmations do not automatically enter this sequence.
- Timeline events are persisted chronological transitions. When storage is
  included in the demonstration, its simulated completion is projected as
  STORAGE_COMPLETED and milestones.storageCompletedAt with the demo flag
  enabled. The actual staff completion fields are not modified.
- When demonstrating the enabled isolated development flow, continue polling
  at COMPLETED until CLOSED or CANCELLED. COMPLETED is service completion;
  CLOSED is a separate terminal state. Display the final status and
  milestones.closedAt from the existing detail response. The timeline retains
  all earlier stages, including the storage milestone when applicable.
- Neither status in this isolated demonstration establishes actual payments,
  refunds, inventory returns or financial clearance; do not display an
  invented receipt or financial balance. No new customer completion or rating
  endpoint is required. Production completion evaluation belongs to OPS-031.
  Older demo records already terminal at COMPLETED remain unchanged.
- This is a compressed development simulation for isolated test data, not the
  execution of real bookings. No DTO or URL change is necessary.

## Customer inspection (CUS-024, Furniture Moving)

- Save the draft with `inspectionRequested: true`, both addresses, the moving
  window and other required draft details. Leave the trip count to the backend.
- `POST /v1/orders/:orderId/assessment-request` with `{"expectedVersion": 5}`
  (use actual version, optionally include preferredWindow with startAt and endAt).
  HTTP 200 returns the same order in AWAITING_INSPECTION.
- Show the submitted request; the customer can leave and return via My Orders.
  Refresh GET order details every 3–5 seconds while viewing a pending order.
  The development server processes the request asynchronously (minimum delay
  ten seconds plus routing/pricing, and retries temporary dependency failures).
  Do not POST a quote request or approve the assessment from the client.
- When GET order details returns AWAITING_APPROVAL, call GET quote history and
  show the active FINAL quote. Use `requestDetails.tripCount` from the server.
  The customer decides whether to accept via CUS-019 or reject; no new draft.
- For technical setup use the normal development flag and functioning OSRM/
  pricing fixtures. No actual staff approval, field visit, notification delivery
  or reservations are claimed by this development workflow.

## PATCH fields (only applicable fields for the selected service)

- All: customerNotes (string or null); addresses; windows; contacts as applicable.
- Address book UUIDs: `addresses.originAddressId`, `destinationAddressId`,
  `boxDeliveryAddressId`, `boxReturnAddressId` (inside addresses).
  Use the existing Geography address-book APIs. Floor, elevator, property type
  and coverage come from the server-validated address. Do not send snapshots.
- Time window keys: `windows.moving`, `boxDelivery`, `boxReturn`.
  Each value: `{startAt,endAt}` using ISO timestamps with Z or offset.
  Explicit null clears that whole phase. Unsent fields remain unchanged.
  These are requested time windows, not reservations.
- Optional contact overrides: `contacts.pickup`, `dropoff`,
  `boxDelivery`, `boxReturnPickup`: `{contactName,contactPhone}`.
  Phone must be E.164, for example +963912345678. Omission preserves value.
- Box Rental: boxQuantity, delivery and return addresses/windows.
- Box Rental + Moving: boxQuantity, origin and destination, applicable
  delivery, moving and return windows.
- Furniture Moving: origin and destination, moving window, inspectionRequested.
  False = Single Trip (server tripCount=1); true = Consultation/Inspection
  (server tripCount=null). Until selection, inspectionRequested is null in
  the detail response. No assessment is created by a draft save.
- Full Moving: first packageId selection, origin and destination,
  propertyDetails with areaM2 and/or roomsCount. The chosen package cannot
  be changed or cleared; explicitly restart to choose another package.
  Use package-included scope, quantities and phases from Catalog/backend.
  No customer inspection choice for Full Moving packages in MVP. Property
  category does not block selection; size-range mismatch is a warning.
- Extras: `extraComponentCodes` is a complete replacement array of the
  chosen optional component codes. Use only supported codes not already
  included in package. Do not put TEMPORARY_STORAGE in this array.
- Storage: `temporaryStorage: {requested:true, storageStartDate:"YYYY-MM-DD",
  storageEndDate:"YYYY-MM-DD"}`. Dates may be saved gradually. End date is
  exclusive. Backend computes calendar days (e.g. December 10–13 = 3).
  Never send storageDays. `requested:false` removes the storage selection.

Example for a Furniture Moving step:

```json
{
  "expectedVersion": 1,
  "inspectionRequested": false
}
```

This updates a draft; it does not quote or schedule transport.
Example of a storage step, only when applicable:

```json
{
  "expectedVersion": 2,
  "temporaryStorage": {
    "requested": true,
    "storageStartDate": "2026-12-10",
    "storageEndDate": "2026-12-13"
  }
}
```

## Validation and errors

GET details and successful PATCH return `requirements`:
- `missingFields` and `issues` (original compatibility fields)
- `validation.localChecksPassed`, `blockingSections`, `issues`, `pendingChecks`
- Each normalized validation issue contains field, code, message, severity
  (BLOCKING/WARNING/INFO), category and section.
- Display warnings without blocking valid progress. Missing future steps are
  normal in a partially saved draft. Use section-specific issues for guidance.
  A passed local report is not a completed final submission validation.

Errors use the existing response envelope `{error:{code,message,details}}`.
- 400: malformed DTO/UUID or invalid/missing idempotency header. DTO errors
  use VALIDATION_ERROR and field/message details.
- 401: missing/invalid authentication; 403: missing permission or active account.
- 404: unavailable ID or order not found/not owned; do not expose another user.
- 409: version conflict, state conflict, disabled service, protected references
  or same idempotency key with different payload.
- 422: supplied business-rule-invalid draft data; no partial save.
- Re-read on conflict and use the latest order version and quote status. Expired appointments can prevent acceptance after a quote is issued. Draft restart applies to drafts. Use recovery for an unconfirmed quoted order whose appointment passed.
- DELETE failure never means the user must lose their draft. Audit is retained
  on deletion/restart. Never automatically delete/restart without confirmation.

## Handoff gate

Apply the repository migrations to the intended local/test database, then
build, typecheck and run the project tests. Start the full app with its normal
Auth0/PostgreSQL/Redis configuration and verify the Orders and Quotes routes in Swagger
with an actual active CUSTOMER, active Catalog service and owned covered
addresses. Confirm the frontend CORS origin is allowed. Do not share .env
or tokens. Handoff is complete only after this runtime check and team branch
integration. Production quote issuance requires Finance-approved policy. A
ready local Single Trip draft still needs a successful quote request; the
inspection path advances through the server-owned assessment workflow.

## Optional box count calculator (CUS-022)

For Box Rental and Box Rental + Moving, call
`POST /v1/box-calculator/estimate` with the selected active service ID,
`propertyType: "HOME" | "OFFICE"`, `roomsCount` (integer 1–200), and
`density: "low" | "medium" | "high"`. All three are required; do not send
areaM2. Example: HOME, 3 rooms, medium density returns
`{"estimatedQuantity":14,"formulaVersion":"box-count-v2"}`.
Show the recommended count as an editable suggestion, not a price.
Customers can skip it. To save, send the ordinary PATCH order command with
`expectedVersion`, the chosen `boxQuantity`, and optional `boxCalculator`
containing only propertyType, roomsCount and density. The backend computes
and retains the snapshot; GET order details includes it when saved
(`boxCalculator` for drafts, `requestDetails.boxCalculator` afterwards).
Historical v1 snapshots remain readable but are not accepted as new inputs.
A quantity-only PATCH retains the estimate; `boxCalculator: null` clears
the estimate. Existing manual quantity requests remain compatible.
The estimator requires the opt-in non-production customer flow and does not
check or reserve stock or calculate prices. See project/src/orders/box-calculator/README.md.


## Box services: quote and confirmation (T06a)

Use the existing draft steps, then POST quotes with expectedVersion and
Idempotency-Key. No new endpoints. The selected boxQuantity is the price
input, not the calculator suggestion. Box Rental requires delivery and
return addresses/windows; Box Rental + Moving uses origin/destination
addresses and delivery, moving and return windows, with optional PACKING.
For both services, the backend rechecks all addresses and windows, routes
through the development depot and calculates the planned rental days.
The stored final offer uses the planned delivery time; actual service
execution and any reconciliation are not implemented here.

The quote DTO is unchanged. Display subtotal, taxTotal, serviceTotal,
depositTotal and grandTotal separately; deposit is refundable and outside
service revenue. The breakdown includes a DEPOSIT line. Use the exact
money strings returned, do not calculate from the estimator, merge the
deposit with service fees or record it as paid. The existing CUS-019
accept operation uses expectedVersion, requestHash and consent with a fresh
Idempotency-Key. It revalidates all phases and the tariff terms before
atomically recording confirmation. Optional temporary storage contributes a
separate BASE line with PER_DAY quantity and unitPrice; it never changes the
refundable deposit.

The demo requires DEMO_CUSTOMER_FLOW=true, valid seeded tariff and tax data and a
running OSRM instance. The depot coordinate and moving vehicle capacity are
explicit non-production fixtures; no actual warehouse assignment, inventory
reservation, deposit collection or staff action takes place. Do not use this
profile for production operations. No migration is required.

### Temporary storage and financial fixtures (T06b)

The same CUS-016/CUS-019 contracts support optional storage for Furniture Moving
(including consultation), Box Rental and Box Rental + Moving. Send only the
storage dates in the draft update, never a price or duration. End date is
exclusive. The application derives the number of calendar days, adds a
`Temporary storage` BASE line at the provisional 200 SYP/day rate and includes
it in the subtotal before tax. The quote saves the selected period and agreement
terms; acceptance rechecks the period, pricing and tax. Actual storage capacity, warehouse assignment and extension are not implemented.
Storage completion in the isolated execution flow is simulated, not a staff action.

For local frontend setup, set `NODE_ENV=development` and
`DEMO_CUSTOMER_FLOW=true` in .env, build, then run the existing local pricing
runner with your actual DB_DATABASE (example: min_ela):

```cmd
node dist/database/seeds/pricing-development.run.js min_ela --apply
```

It inserts the missing demo-only `DEMO_SERVICE_TAX` default of 5% in tax_rates
and preserves existing rate history. Other rates are unchanged. Restart the
backend after configuring the flag. Previous unaccepted quotes may need to be
reissued because the tax policy has changed. No new HTTP fields or migrations.
Missing tax data is an error, not a silent zero-tax fallback. Neither 200 SYP/day
nor 5% is an approved commercial or legal production rate.
