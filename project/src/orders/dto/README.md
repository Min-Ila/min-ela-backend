# Orders draft DTO foundation

Copy this `dto/` folder into `project/src/orders/` on `feature/orders`.
It matches the attached dad79b3 baseline and the starter Orders enums.
If you created `create-draft-order.dto.ts`, this archive contains its complete replacement.

## Scope
- Create, update, list/filter, expected-version and candidate discard/restart inputs.
- Typed nested address IDs, phase windows, per-stop contacts, property details and optional storage request.
- Safe summary, pagination and computed readiness responses.
- Vitest tests for structural validation, with no DB or Auth0 calls.

These are **proposed physical API DTOs for the approved business rules**, not final controller contracts.
The complete API Specification was not included in the provided repository archive. Review it before exposing routes, especially the discard/restart routes and permission codes.
The complete order-detail response is deferred until the safe Geography snapshot and Catalog response contracts are known. Do not serialize raw entities or request_config to the client.

## PATCH semantics
- expectedVersion is required. Omitted fields are unchanged; nested sections update only supplied fields.
- packageId, customerNotes, tripCount, optional property/contact values and individual phase windows accept explicit null. Clearing must be handled deliberately by the service (including removal of empty optional property detail when appropriate).
- extraComponentCodes is a complete selection list; an empty array clears optional selections. Temporary storage is represented only by temporaryStorage, not duplicated in that list.
- A storage selection is a complete subsection requiring requested; its period may be absent while DRAFT. Setting requested=false must clear the associated draft storage period; contradictory input must be rejected by the service. It does not represent accepted terms or a price.
- For Box Rental, the service maps boxDeliveryAddressId / boxReturnAddressId to the two stops. For Box Rental + Moving, it maps originAddressId / destinationAddressId to four stops; one moving window is used for the complete transport phase. Full Moving stop mapping depends on selected package/components. Irrelevant fields are rejected by service-specific validation.
- All input timestamps require ISO-8601 and an explicit offset/Z. The DTO checks each range's end > start. The service checks inter-phase chronology, past times, operating windows and coverage immediately at each save when applicable and again before readiness.
- For property area, a JSON number with up to two decimal places is accepted; the service explicitly maps it to the database numeric representation.
- Box rental drafts optionally accept typed boxCalculator inputs with an explicit boxQuantity when the customer flow is enabled. The estimator and its provisional coefficients are documented in ../box-calculator/README.md. Never accept a client-calculated estimate or price.
- Do not accept client-supplied state, IDs for customer/actor, order number, snapshots, warehouse, transport mode, internal notes, price or arbitrary JSONB.

## Required Orders service behavior (not implemented by DTOs)
A step with invalid supplied data is rejected immediately; a valid incomplete draft can be saved.
Validate active customer, permissions, ownership, DRAFT state and expectedVersion, then service-specific applicability, active catalog, package eligibility, address ownership/coverage and stop mapping, contacts, dependent edits and allowed extras. Return safe readiness issues rather than storing readiness as status. Empty patches must be rejected or handled as no-ops without incrementing the version.
When a selected package or option no longer fits an otherwise valid edit, preserve independent data and report the issue. Do not silently submit or confirm an order.
Restart/discard must check protected references, use the existing authorization policy and require the current version; restart deletes and recreates atomically only if deletion is permitted.

## Local verification
```bash
npm run build
npm test -- project/src/orders/dto/orders-dto.spec.ts
```

Do not generate or run migrations or change AppModule as part of this DTO-only step.
