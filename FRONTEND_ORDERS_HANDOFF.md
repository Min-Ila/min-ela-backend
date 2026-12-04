# Orders (M11): Customer draft integration — frontend handoff

Scope: the editable DRAFT lifecycle only. No submission, assessment scheduling,
pricing, quoting, booking or order status progression is exposed by this stage.
Use Swagger at `/docs` on the running development backend for the DTO schemas.

## Authentication and write safety

- All endpoints below are relative to the backend origin. API version is in the URL.
- Send `Authorization: Bearer <access-token>` for an active CUSTOMER with OWN permissions.
- Every POST/PATCH/DELETE below requires `Idempotency-Key: <uuid>`.
  Generate a new key for each new logical action; retry the same network request
  with the same key and payload for up to 24 hours. A successful replay returns
  the original response, including its version and creation flag. Never reuse
  an old key to start a different action or to refresh state.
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
| GET /v1/orders/:orderId | UUID | 200: draft details |
| PATCH /v1/orders/:orderId | JSON `{expectedVersion, ...changedFields}` | 200: `{changed,order,requirements,temporaryStorage}` |
| DELETE /v1/orders/:orderId?expectedVersion=1 | No body | 204, no response body |
| POST /v1/orders/:orderId/restart | JSON `{"expectedVersion":1}` | 201: new order summary |

An order summary has `id, orderNumber, serviceId, packageId, status, version,
createdAt, updatedAt`. The UUID is used for subsequent calls. Restart returns
a new UUID and version 1. GET details is currently only for DRAFT. Paginated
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
5. GET or PATCH returns local readiness, not permission to submit. Do not
   call or simulate a submit route.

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
- Re-read on conflict; correct invalid inputs and retry as a new command.
- DELETE failure never means the user must lose their draft. Audit is retained
  on deletion/restart. Never automatically delete/restart without confirmation.

## Handoff gate

Apply the repository migrations to the intended local/test database, then
build, typecheck and run the project tests. Start the full app with its normal
Auth0/PostgreSQL/Redis configuration and verify these six routes in Swagger
with an actual active CUSTOMER, active Catalog service and owned covered
addresses. Confirm the frontend CORS origin is allowed. Do not share .env
or tokens. Handoff is complete only after this runtime check and team branch
integration. A ready local draft is still not a submitted order.
