# Pricing (M10)

Pricing owns the temporal SYP price and tax rate contracts and the four service
calculators. Import `PricingModule` and inject `PricingService`, its sole Nest
export. Repositories, readers, and rate administration commands are private.

- `calculate(input, manager?)` returns the pre-tax breakdown and exact tariff
  provenance for a server-selected `asOf`. Deposits are reported separately
  where applicable.
- `calculateTax(input, manager?)` requires trusted classifications and adjusted
  taxable bases. A taxable line needs an approved code and effective rate.
  Unknown or missing policy fails closed.
- Without a caller manager, price calculation uses a repeatable-read
  transaction. When a caller needs one Catalog, tariff, and tax snapshot, pass
  the same repeatable-read or stronger transaction manager to both methods.
  Obtain external facts before opening the transaction.

## Furniture Moving Quotes prerequisites

1. **Orders** supplies authorized, versioned order facts for the active
   Furniture Moving Catalog service, including an explicit Single Trip
   decision and the two server-verified floor/elevator facts. Single Trip
   maps to `{ flow: 'SINGLE_TRIP', count: 1 }`. Consultation approval is a
   separate workflow and is unnecessary for Single Trip.
2. **Geography** supplies the confirmed full road distance from the saved pickup
   to drop-off coordinates through its public routing contract. A failed
   route blocks calculation. A confirmed zero distance is valid.
3. **Catalog and Pricing** provide an active service and SYP rates effective
   at the same server-selected instant. Required rates are the service's
   `FURNITURE_TRIP_BASE`, the global `TRANSPORT_DISTANCE`, and the service's
   elevator-specific floor tariff for each non-ground address. Rate scope is
   global for delivery zones and componentless.
4. **Finance** supplies approved tax applicability per line, applicable codes
   and configured rates, and the production rounding and reconciliation rules.
   The pre-tax subtotal is available for integration, but missing tax policy
   must block issuance rather than default to zero.
5. **Quotes** owns order/version revalidation, authorization, issuance, immutable
   snapshots, and consent. Freeze the trusted calculation inputs, exact charge
   and tax amounts, and rate provenance. Booking is a separate workflow.

## Development fixtures

Build the app, apply migrations to an explicitly selected local development
or test database, and run the existing Catalog service and package seeders.
With `NODE_ENV=development` and matching local database environment variables,
preview with `node dist/database/seeds/pricing-development.run.js <database>`.
Add `--apply` to insert missing fixture keys. The script previews 24 tariff
keys, preserves existing history, and stops when a key lacks an active
compatible version. It does not activate Catalog records. With
`DEMO_CUSTOMER_FLOW=true` it also provisions the missing demo-only
`DEMO_SERVICE_TAX` at 5%, preserving existing tax history. This is not an
approved production tax rate.

For a disposable Furniture Moving check, activate the seeded Furniture Moving
service in that fixture database. One trip, 10 km by road, origin floor 3 with
no elevator, and destination floor 2 with a passenger elevator yields
**3,500.00 SYP before tax** using the development tariffs.

## Admin HTTP (v1)

| ID      | Method and path                          | Permission              |
| ------- | ---------------------------------------- | ----------------------- |
| ADM-025 | GET /admin/price-rates                   | `pricing.rates.read`    |
| ADM-026 | POST /admin/price-rates                  | `pricing.rates.create`  |
| ADM-027 | POST /admin/price-rates/{rateId}/replace | `pricing.rates.replace` |
| ADM-028 | POST /admin/price-rates/{rateId}/retire  | `pricing.rates.retire`  |
| ADM-029 | GET /admin/tax-rates                     | `pricing.taxes.read`    |

All require the global access policy, an ADMIN role, an ALL grant for the
operation, and server-verified MFA. Writes require `Idempotency-Key`, and
mutation and audit commit together. Under current policy, standalone
retirement rejects with a conflict when an alternative cannot be proven. Use
atomic replacement. Tax administration is read-only.

Pricing uses the Staff session cookie, current TOTP assurance and the exact Admin `ALL` grant for each operation. Send the portal Origin and session `X-CSRF-Token` on writes, along with the existing `Idempotency-Key`. Authorization is rechecked in the operation transaction before reads, writes or replay. Production Pricing admission remains closed. The shared cleanup includes expired Pricing command replays. Trusted backend callers can exercise calculations against the approved development fixtures.
