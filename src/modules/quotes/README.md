# QuotesModule (M12) — current integration boundary

`QuotesModule` is registered by `AppModule`. It imports the owning Orders,
Geography, Pricing, Audit and Idempotency modules, registers the quote entities,
and mounts four Customer operations under `/v1/orders/{orderId}/quotes`.
Customers can request, list, read or reject their own quotes. The [Orders handoff](../../../FRONTEND_ORDERS_HANDOFF.md) describes the HTTP contracts.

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
- Every requested charge kind is temporarily returned as `NON_TAXABLE`
  using `DEVELOPMENT_DEFAULT_TAX_CLASSIFICATION`. This allows the frontend to
  exercise quote issuance without waiting for Finance tax configuration.
- Under this fixture, `taxTotal` is `0.0000` SYP and no `TAX` line is added.
  The quote still contains its normal service lines and totals.
- This is a development-only test assumption, not a tax exemption or an
  approved commercial decision. Production use is rejected with
  `QUOTE_POLICY_NOT_CONFIGURED`.

Finance must later replace this fixture with approved per-charge tax
applicability, tax codes and effective rates, plus production expiry and
rounding/reconciliation policy. Do not carry the development `NON_TAXABLE`
classification into production.

## Verification

```cmd
npx tsc --noEmit --incremental false
npm test -- src/modules/quotes
npm test -- src/orders src/modules/quotes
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
migration. See the frontend handoff for exact contracts. Storage remains
manual-price-required until its distinct workflow is provided.
