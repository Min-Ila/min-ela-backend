# QuotesModule (M12) — current integration boundary

`QuotesModule` is registered by `AppModule`. It imports the owning Orders,
Geography, Pricing, Audit and Idempotency modules, registers the quote entities,
and mounts four Customer operations under `/v1/orders/{orderId}/quotes`.
Customers can request, list, read or reject their own quotes. The [Orders handoff](../../../docs/frontend/FRONTEND_ORDERS_HANDOFF.md) describes the HTTP contracts.

Default development issuance supports Furniture Moving Single Trip without add-ons. Customer Demo enables Box Rental, Box Rental + Moving, Full Moving and Furniture Moving consultation, plus acceptance of eligible FINAL quotes. Consultation goes through the assessment command. Customer Demo uses fixture pricing assumptions and simulated resource confirmation. Production quote issuance requires a Finance-approved policy.

## Internal integration

- `QUOTE_ORDER_SOURCE` reuses the `OrderQuoteReader` exported by `OrdersModule`.
  Quotes does not query Orders tables directly.
- Routing is provided by Geography's `RoutingService`.
- `PricingService` is the only Pricing dependency. Quote persistence uses the
  caller's transaction-scoped `EntityManager`.
- Quote and quote-line entities already have the `CreateQuotes` migration.
  This integration adds no migration and does not enable TypeORM synchronize.
- First issuance advances the order to `AWAITING_APPROVAL`. Quote lines, the
  order transition, status history, typed Audit and the issuance receipt commit
  together.
- `OrderRecoveryController`/`OrderRecoveryService` (ORD-01) return an
  unaccepted AWAITING_APPROVAL order whose appointment has started to DRAFT.
  The service locks the order through `OrderQuoteReader`, then the ACTIVE
  quote, marks that quote EXPIRED or SUPERSEDED with the
  `QUOTE_WITHDRAWN_FOR_RESCHEDULING` audit, and lets Orders write the DRAFT
  transition. Idempotency scope: `orders.rescheduling.recover`.

The opt-in customer inspection flow runs a server-side worker that issues the
final quote after a simulated assessment using the existing consultation Pricing
branch. The customer reads and accepts the resulting quote via the same contracts. See [CUS-024](../assessments/README.md).

## Temporary development policy

`DevelopmentQuoteIssuancePolicy` is a deliberately temporary, non-production
provider:

- Quote expiry is calculated from the server-selected `asOf` using
  `DEVELOPMENT_QUOTE_TTL_MINUTES = 525600` (365 days).
- This value is a code-level development fixture; it is not persisted as
  `quote_ttl_minutes`. The repository does not yet implement `SettingsModule`
  or a `system_settings` migration.
- The rounding marker is `DEVELOPMENT_HALF_UP`.
- With the customer-flow flag enabled, service charges are TAXABLE using
  the development-only DEMO_SERVICE_TAX code (default seed 5%). Pricing
  resolves the effective tax rate and persists sourced TAX lines. Refundable
  deposits remain outside the taxable base. Without the flag, the existing
  development NON_TAXABLE policy remains unchanged.
- This is a development-only test assumption, not a tax exemption or an
  approved commercial decision. Production use is rejected with
  `QUOTE_POLICY_NOT_CONFIGURED`.

Finance must later replace this fixture with approved per-charge tax
applicability, tax codes and effective rates, plus production expiry and
rounding/reconciliation policy. Do not carry either illustrative tax policy into production.

## Verification

```cmd
npx tsc --noEmit --incremental false
npm test -- project/src/quotes
npm test -- project/src/orders project/src/quotes
npm run build
```

The automated issuance tests use explicit mock policies to verify the
transactional quote path. The development policy permits issuance for local testing; production issuance
remains blocked until Finance policy is supplied.

## Box rental customer flows (T06a)

With the non-production customer-flow flag, the same issuance transaction
accepts Box Rental and Box Rental + Moving. Orders validates the saved
request and owns the state transition. Quotes routes before locking for
persistence, invokes the existing PricingService with selected quantity,
planned rental timestamps and each route, and converts the resulting
charges into rate-backed quote lines. Refundable deposit is a separate
DEPOSIT line; damage/loss tariff terms are frozen on that line. The request
snapshot includes the optional calculator history and the packing choice.
Acceptance repeats calculation, compares the request hash, line terms and
settlement tariffs, and rejects changed terms. No new pricing formula or
migration. See the frontend handoff for exact contracts. Optional storage is supported by the opt-in policy described below.

## Temporary storage and demo tax (T06b)

Only with the non-production customer-flow flag, a server-owned storage fixture
uses 200 SYP per calendar day (exclusive end date). This is an explicitly
simulated substitute for the manual initial storage pricing required by ADR-MVP-04,
not a new production tariff or manual quote attributed to staff. Selection comes
from Orders; the charge is a separate CODE BASE line with no invented price-rate
ID, and it is included in the normal tax calculation. The selection is hashed
with the other request facts, and storage_terms is frozen in components_snapshot.
Acceptance compares the same terms and amounts; no extension or storage
completion is simulated. Flag off retains MANUAL_PRICE_REQUIRED.

The existing local development pricing runner (see Pricing README) inserts a
missing 5% DEMO_SERVICE_TAX row only with DEMO_CUSTOMER_FLOW=true. No automatic
database writes at boot. It preserves existing tax history; the actual effective
rate is used when pricing. Incomplete seed setup fails explicitly. The provisional
200/day relates to existing 20/box/day, 1000/trip, and 5000–15000/package rates;
the 5% illustration reflects a proposed sales-tax rate, not enacted law.

## Full Moving packages (T07)

The same opt-in customer issuance and acceptance path supports Full Moving.
The locked Catalog package supplies included boxes, rental days, trips and
component flags; the customer selects dates, addresses and only permitted
extras. PricingService calculates the package rate, excess box-days, road
distance, floors and any selected non-included extras. No separate charge is
added for included boxes, trips or included components. With boxes, the demo
assumes a refundable deposit under the established box tariff, excluded from
service tax; without boxes there is no deposit. This assumption needs
commercial approval before production. Optional storage and demo tax reuse T06b.
Package terms, selected components and all required phase windows are frozen
with the quote; current package terms, rates and request hash are checked again
at consent. No new API, migration or seed is needed, but active seeded Catalog
services/packages and effective rates are required. No real resources are
allocated. Do not represent this fixture as a production booking.
