# Box count estimator (CUS-022)

Available only with `DEMO_CUSTOMER_FLOW=true` in a non-production environment,
to an authenticated customer with `calculator.estimate` in ALL scope.
Uses the active Catalog service ID; only Box Rental and Box Rental + Moving
are eligible. It is optional and is not a pricing, inventory or booking API.

## Request and response

`POST /v1/box-calculator/estimate` (200 OK):
```json
{
  "serviceId": 3,
  "propertyType": "HOME",
  "roomsCount": 3,
  "density": "medium"
}
```

Use the actual service ID returned by Catalog, not the example ID.
All three fields are required: propertyType (`HOME` or `OFFICE`), roomsCount
(integer 1–200) and density (`low`, `medium` or `high`). Do not send areaM2.

```json
{
  "estimatedQuantity": 14,
  "formulaVersion": "box-count-v2"
}
```

The response is advisory. The customer may choose any quantity allowed
by the existing order rules, or skip the calculator entirely.

## Saving the customer choice

Use the existing PATCH /v1/orders/{orderId}, with the current order version:
```json
{
  "expectedVersion": 1,
  "boxQuantity": 20,
  "boxCalculator": {
    "propertyType": "HOME",
    "roomsCount": 3,
    "density": "medium"
  }
}
```

The backend recomputes the estimate, saves the selected quantity separately,
and retains the typed snapshot (all inputs, estimatedQuantity, selectedQuantity,
formulaVersion) in the existing request_config. A subsequent boxQuantity-only
PATCH updates the selected quantity without altering the original estimate.
An explicit boxCalculator: null clears the snapshot, not the box quantity.
GET order details returns boxCalculator in a draft, and inside requestDetails
after DRAFT, when saved. Never send estimate, formulaVersion or selectedQuantity
from the frontend as PATCH inputs. No migration is required.

## Provisional model

The agreed design leaves the coefficient and box dimensions open. In the
development flow, v2 uses a provisional 60 × 40 × 40 cm reference box,
80% usable volume (76.8 L). It uses rooms × 350 L for HOME or rooms × 250 L for OFFICE, then
multiplies by density 0.75/1/1.5. Divide by usable volume, round up and
return at least one box. These room coefficients are provisional.

The constants in box-calculator-estimator.ts must be approved/calibrated
before production use. Changing the formula requires a new formulaVersion
and support for reading existing snapshots. The old v1 format is
retained for historical reads only; new estimates and calculator PATCH inputs
use the v2 fields, with no area field. Do not present the estimate
as actual stock availability or a guaranteed physical capacity. Final quote
snapshot propagation is a separate Quotes integration step. This endpoint
performs no order writes, booking, inventory reservation or pricing.
