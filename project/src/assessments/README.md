# Customer assessment request (CUS-024)

This increment completes the customer Furniture Moving inspection path in an
isolated development/test deployment with `DEMO_CUSTOMER_FLOW=true`. It does not
implement staff assignment, an assessment report, or an actual field visit.
No new database migration or permission is needed. Existing auth and ownership
checks are mandatory throughout.

## Client integration

1. Create/update a Furniture Moving draft using the existing APIs. Set
   `inspectionRequested: true`, choose both covered addresses and a valid
   future moving window. The backend leaves `tripCount` unset.
2. Request inspection, using the current order version:
   `POST /v1/orders/{orderId}/assessment-request`.
   Body: `{"expectedVersion":5}`. Optionally send `preferredWindow` as
   `{"startAt":"...","endAt":"..."}` with ISO timestamps and time zone.
   If supplied, the entire window must be in the future and end no later than
   the moving window's start. Response: HTTP 200, existing OrderDetails
   shape, `AWAITING_INSPECTION`, version 6 (illustrative), tripCount null.
   Retrying the same pending request with the same original/current version
   and equivalent preferredWindow returns the existing order without
   duplicating the history or request. Conflicting requests return 409.
3. The backend processes the persisted inspection request automatically.
   In this development flow, after about 10–13 seconds in an idle, healthy
   server, it supplies a trusted simulated assessment result of **two trips**,
   revalidates Catalog/Geography, calls real OSRM and Pricing, and issues the
   final quote. This can take longer when the server is busy or a dependency
   is unavailable. No customer token or staff identity is used by this step.
   The frontend refreshes `GET /v1/orders/{orderId}` (e.g. every 3–5 seconds
   while the order detail screen is open). When it is `AWAITING_APPROVAL`,
   obtain the active FINAL quote with `GET /v1/orders/{orderId}/quotes`.
   GET order details shows `requestDetails.tripCount: 2`, and version 7
   (illustrative). The customer may leave the screen, then return via My
   Orders. **Do not POST a quote request to complete the assessment.**
   Pending inspection returns `ASSESSMENT_REQUIRED` from CUS-016.
4. Accept the active final quote using CUS-019 and the quote's current
   baseOrderVersion, requestHash, consent true and Idempotency-Key.
   The order becomes `CONFIRMED`, version 8. Refresh the order and timeline.

Version values are illustrative; never hardcode them. Customer screens can use
the existing statuses, quote amount/lines, and trip count. The assessment
source and report implementation details are internal, not customer DTOs.

## Scope and failure behavior

- Single Trip behavior and its existing quote hashes remain unchanged.
- The request requires the inspection selection, a locally ready draft and
  verified addresses. Unsupported add-ons/temporary storage are not silently
  omitted. The customer cannot submit an approved trip count.
- The request marker lives in the existing server-owned order JSONB. The
  consultation quote hash binds the request revision and approved count.
  Quote issuance atomically persists the count, final quote/lines, order
  transition, status history, audit and idempotency receipt; if routing or
  pricing fails, the order remains awaiting inspection with no approved count.
- The initial request is audited as USER. The separate automatic assessment
  completion and quote issuance are audited as SYSTEM, with a linked operation
  ID. Acceptance revalidates the approved count and reprices using the same
  consultation calculator.
- The worker runs only when the development flag is enabled. It polls the
  persisted pending marker every three seconds, waits at least ten seconds
  after a request, retries dependency failures in later passes, and resumes
  pending orders after restart. Concurrent workers cannot extend the same
  pending version twice, because the final write is serialized by the order
  lock and compare-and-set. The worker does not send push notifications;
  the customer app learns about the quote from the existing read endpoints.
- Turning off the flag removes the assessment route and disables simulated
  consultation quote issuance. Keep demonstration data isolated from production.
  Existing authenticating, coverage, tariffs, routing, and booking requirements
  still apply. This increment does not implement real availability, payment,
  invoicing or fulfillment.
- Refresh runtime Swagger at /docs after restarting with the flag. The default
  checked-in OpenAPI contract remains unchanged.
