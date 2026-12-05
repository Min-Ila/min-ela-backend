# Customer booking: quote acceptance (CUS-019)

Booking orchestrates the existing Orders, Quotes, Pricing, Geography, Audit and
Idempotency contracts. This increment supports Furniture Moving Single Trip and the opt-in customer
inspection path, plus Box Rental and Box Rental + Moving (with optional PACKING)
and Full Moving using the existing final quote flow, including optional temporary storage.
See [assessment request](../assessments/README.md) for CUS-024.

Enable `DEMO_CUSTOMER_FLOW=true` in the normal local development `.env`.
The acceptance route and ACCEPT action are enabled only in development/test.
Production still rejects activation. No new permission or migration is needed.

## HTTP contract for the customer frontend

```http
POST /v1/orders/{orderId}/quotes/{quoteId}/accept
Authorization: Bearer <customer-access-token>
Idempotency-Key: <unique-key-for-this-acceptance>
Content-Type: application/json
```

```json
{
  "expectedVersion": 6,
  "requestHash": "<64 hexadecimal characters from QuoteView.requestHash>",
  "consent": true
}
```

Use the actual selected quote IDs, the current **order version** (which must
match the quote's baseOrderVersion), and the backend-provided request hash.
For an inspection request, wait for AWAITING_APPROVAL from the automatic
assessment workflow; never request issuance to simulate the visit.
Consent must be the boolean true. Never send customer/acceptedBy IDs, amount,
status or resource assignments. Retry the same request with the same key.

HTTP 200 response (illustrative values, without an internal snapshot):

```json
{
  "orderId": "00000000-0000-4000-8000-000000000001",
  "orderNumber": "ORD-000001",
  "status": "CONFIRMED",
  "version": 7,
  "acceptedQuoteId": "00000000-0000-4000-8000-000000000002",
  "agreementSummary": {
    "quoteNo": 1,
    "acceptedAt": "2026-12-05T10:00:00.000Z",
    "currencyCode": "SYP",
    "subtotal": "1000.0000",
    "surchargeTotal": "0.0000",
    "discountTotal": "0.0000",
    "taxTotal": "0.0000",
    "serviceTotal": "1000.0000",
    "depositTotal": "0.0000",
    "grandTotal": "1000.0000"
  }
}
```

Existing GET order details now returns the persisted CONFIRMED status, newer
version and confirmedAt milestone; its timeline includes the persisted transition
from AWAITING_APPROVAL. GET quote detail/list returns ACCEPTED, agreementSummary
and no further quote actions. Active supported final quotes advertise ACCEPT and
REJECT when enabled; estimate and expired quotes cannot be accepted.

## Safety and scope

- Auth and the existing `quotes.accept OWN` permission remain mandatory.
- Lock order before quote, validate version, ownership, state, expiry and
  current request hash, then reprice using the exact issuance calculation.
- External OSRM routing is outside the database transaction. Valid tariff and
  demo tax fixtures and functioning OSRM are required. Optional storage uses
  the explicitly gated 200/day development policy and immutable terms.
- If commercial terms change (amounts/line structure/rate provenance), return 409
  without accepting; the customer must refresh/request a replacement quote.
- Quote acceptance, order version/status/confirmedAt/acceptedQuoteId, status
  history, typed audit and idempotency receipt commit together.
- The resource boundary simulation assumes availability only for a valid future
  window for every required stage (Full Moving with boxes checks delivery,
  moving and return; a package without boxes checks the moving window). It creates no real reservations, assignments, invoices or
  payments. Its marker is persisted internally in the acceptance snapshot/audit
  for traceability but is not returned in the customer response.
- Disabling the flag hides new acceptance operations but does not erase orders
  already confirmed in the local demonstration database. Use an isolated
  development database, never copy those records into production.
- Actual inspection/reporting, storage execution and actual resource
  orchestration remain separate work. This does not claim production booking
  readiness or implement execution after confirmation.

Refresh Swagger at /docs with the flag enabled. Static default OpenAPI artifacts
remain unchanged; the enabled Swagger includes CUS-019 and ACCEPT.
