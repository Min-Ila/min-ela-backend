# Customer demo: candidate booking windows (T01–T02)

This implements the approved CUS-023 read contract for **development/test only**.
It does not reserve resources, confirm appointments, assign staff, or replace
the existing Orders validation or the future Scheduling implementation.

## Enable locally

Use the normal customer application configuration and seed/migrate the existing
database as usual. Add the following to the real local `.env` (do not replace
the existing file):

```dotenv
NODE_ENV=development
DEMO_CUSTOMER_FLOW=true
```

Restart the backend. With the flag omitted or false, the demo route is not mounted.
Production configuration rejects the true flag. No migration, seed, permission,
or modification of existing order/quote contracts is needed for this task.

## Customer API

```http
GET /v1/availability/windows?serviceId=1&areaId=123&date=2026-12-10&phase=moving
Authorization: Bearer <customer-access-token>
```

Replace the illustrative IDs with an active service and a covered area from the
customer catalog/address flow; choose a future calendar date. The existing
`availability.windows.read ALL` permission and customer authentication apply.
All four query parameters are required. Area IDs are positive bigint strings.

| Service slug | Allowed phase values |
|---|---|
| furniture-moving | moving |
| box-rental | boxDelivery, boxReturn |
| box-rental-moving | boxDelivery, moving, boxReturn |
| full-moving | boxDelivery, moving, boxReturn (service-level candidates; the selected package determines applicable phases in Orders) |

Example 200 response for a future date:

```json
[
  {"startAt":"2026-12-10T09:00:00+03:00","endAt":"2026-12-10T11:00:00+03:00"},
  {"startAt":"2026-12-10T11:00:00+03:00","endAt":"2026-12-10T13:00:00+03:00"},
  {"startAt":"2026-12-10T14:00:00+03:00","endAt":"2026-12-10T16:00:00+03:00"},
  {"startAt":"2026-12-10T16:00:00+03:00","endAt":"2026-12-10T18:00:00+03:00"}
]
```

These are deterministic demo fixtures at UTC+03:00, not approved operating hours
or resource capacity. Past/started windows are excluded; an empty array means
no candidate for that date. Invalid query => 400, unauthenticated => 401,
forbidden => 403, missing service/area => 404, inactive service => 409,
uncovered area/inapplicable phase => 422.

Save a selected window with the existing `PATCH /v1/orders/{orderId}` and its
usual authorization and idempotency headers, for example:

```json
{
  "expectedVersion": 1,
  "windows": {
    "moving": {
      "startAt": "2026-12-10T09:00:00+03:00",
      "endAt": "2026-12-10T11:00:00+03:00"
    }
  }
}
```

Use the current draft version and the relevant phase, not necessarily the
illustrative values. An availability read does not persist an order or guarantee
availability on acceptance/confirmation.

Open the live Swagger UI at `/docs` with demo enabled. The default published
OpenAPI and Postman artifacts stay unchanged, since this is an opt-in contract.

## Checks

```sh
npx tsc --noEmit --incremental false
npm test -- project/src/demo project/src/scheduling project/src/geography/services/areas.service.spec.ts test/unit/config/env.validation.spec.ts test/unit/scheduling
npm run build
```
