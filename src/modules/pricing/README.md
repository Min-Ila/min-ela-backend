# Pricing (M10)

Pricing owns temporal SYP price rates, tax rate reads, and the four service
calculators. Consumers import PricingModule and inject PricingService; internal
readers, calculators and administration commands are not Nest exports.

- calculate(input, manager?): trusted service-specific facts, explicit asOf,
  pre-tax breakdown, rate provenance and separate refundable deposit.
- calculateTax(input, manager?): explicit trusted tax classifications and adjusted
  bases. Unknown classification or missing required rate fails closed. Tax
  policy, reconciliation and production rates require approval.
- Caller transactions should use REPEATABLE READ or stronger when consistent
  Catalog and tariff snapshots are required. No quote persistence here.
- Quotes owns authorization, order version, immutable snapshots and lifecycle;
  Geography owns routes; Operations owns approved trip counts and safe capacity;
  Handover owns actual timing. Full Moving deposit applicability must be trusted.

## Development only

Apply migrations and existing Catalog seeds first. The separate
pricing-development.run script previews 24 tariff keys by default. Explicit
--apply inserts missing keys, preserves existing history and rejects a key with
no active compatible version. Never run against production. It does not activate
services/packages or insert tax rates.

## Admin HTTP (v1)

| Method | Path | Permission |
|---|---|---|
| GET | /admin/price-rates | pricing.rates.read |
| POST | /admin/price-rates | pricing.rates.create |
| POST | /admin/price-rates/{rateId}/replace | pricing.rates.replace |
| POST | /admin/price-rates/{rateId}/retire | pricing.rates.retire |
| GET | /admin/tax-rates | pricing.taxes.read |

All require the global access policy, ADMIN, ALL and server-verified MFA.
Write commands require Idempotency-Key; mutation and audit are transactional.
Standalone retirement fails closed until an alternative can be proven; replace
atomically instead. Tax mutations are deferred. Current IAM verifier has no MFA
attestation, so real Admin requests fail closed until the owner completes IAM.

Before merge: verify IAM integration, add pricing scopes to shared expired-key
cleanup with its owner, regenerate OpenAPI/Swagger/Postman handoff and update
the shared HTTP route-inventory assertions. Run complete integration verification.
