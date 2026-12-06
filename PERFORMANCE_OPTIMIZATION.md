# Min-Ila | Performance Optimization

## Scope and evidence policy

This document describes optimizations implemented in the supplied `develop` snapshot (`551982c4653bba2dc7578a7d083a4bc36632ef9c`). The measurements are from the 6 December 2026 disposable PostgreSQL regression recorded in [audit-remediation-ledger.md](docs/audit-remediation-ledger.md) and [audit-remediation.md](docs/audit-remediation.md). Other benefits are implementation-based expectations, not measured throughput or latency improvements. No application load test was performed during preparation of this submission.

## 1. Measured improvement — expired idempotency cleanup

The original cleanup needed a bounded batch of eligible expired request receipts in expiration/ID order. On a large table, a missing matching index required scanning and sorting. Even with an index, `clock_timestamp()` is volatile and prevented the cutoff from becoming an effective index search condition in the measured query. The remediation introduced:

- A forward, reversible index `idx_idempotency_expiration` on `(expires_at, id)` in [1796342400003-IndexIdempotencyExpiration.ts](project/src/database/migrations/1796342400003-IndexIdempotencyExpiration.ts).
- A statement-stable cutoff, `expires_at <= statement_timestamp()`, only in `cleanupExpiredRequests` in [IdempotencyService](project/src/idempotency/idempotency.service.ts). Admission, expired-key takeover, replay lookup and receipt timestamps retain `clock_timestamp()` where required.
- A bounded batch (1–1,000 records, default 100), deterministic ordering and `FOR UPDATE SKIP LOCKED` so concurrent maintenance workers do not wait on a locked candidate. The explicit scope allowlist preserves internal proofs/receipts and other protected records.

### Recorded benchmark A — matching index

| Plan on 250,000 rows | Recorded execution time |
| --- | ---: |
| Sequential scan + sort, without matching index | 62.4 ms |
| Index scan, with matching index | 0.80 ms |

This is approximately 78× faster in that specific earlier query-plan measurement. It is not a whole-application benchmark.

### Recorded benchmark B — expiration cutoff

PostgreSQL 18.7, disposable database, 250,000 rows, median of five runs. Both rows in each pair use the expiration index; the distinction is the index search condition versus filtering.

| Distribution | SQL cutoff | Plan behavior | Rows filtered | Index buffers | Median |
| --- | --- | --- | ---: | ---: | ---: |
| Sparse: 9 expired | `clock_timestamp()` | Filter | 249,991 | 6,791 | 38.495 ms |
| Sparse: 9 expired | `statement_timestamp()` | Index Cond | 0 | 4 | **1.433 ms** |
| Dense: 50,000 expired (10,000 internal) | `clock_timestamp()` | Filter | 24 | 18 | 3.740 ms |
| Dense: 50,000 expired (10,000 internal) | `statement_timestamp()` | Index Cond | 24 | 18 | 3.750 ms |

Sparse case: approximately **26.9×** speedup (96.3% reduction in measured query time). Dense case: essentially unchanged in this measurement; there is no general 26.9× application-speed claim. The two benchmark scenarios above are independent and their speedups must not be multiplied.

### Correctness under load

The integration cases in [database.spec.ts](test/integration/database/database.spec.ts) verify both SQL shape and results. A sparse fixture has 100,000 live rows and nine expired candidates; the plan uses an index condition with no Sort or Seq Scan. The dense fixture drains 60,000 eligible expired rows and preserves 20,000 internal and 20,000 live rows. Six concurrent workers with batches of 97 drain 2,199 of 2,200 eligible rows while one is locked; the last row is deleted after unlocking. The test preserves 300 live rows, 100 protected pending rows and 400 internal receipts. Mutation checks show that restoring the volatile cutoff fails the guard and plan cases. The index revert/reapply path was verified.

A row expiring after a statement begins is eligible on a subsequent cleanup statement; the stable cutoff is intentional. The maintenance query is not a replacement for request-admission or replay expiration checks.

## 2. Implemented relational and query optimizations

| Technique | Concrete implementation | Expected benefit / boundary |
| --- | --- | --- |
| Indexed account lookups | Unique Auth0 ID and phone, case-insensitive email expression index and role FK index; [UsersService](project/src/users/users.service.ts) | Fast identity/contact matching; no latency benchmark supplied |
| Indexed grant resolution | Unique role/permission codes, composite role-permission key, reverse permission index; [RolesService](project/src/roles/roles.service.ts) | Efficient targeted RBAC grant lookups; authorization is still revalidated where needed |
| Relational lookup indexes | Address owner and area, delivery-zone and warehouse references; [Geography](project/src/geography/) | Targeted ownership and coverage queries; not a spatial database index |
| Catalog ordering and references | Packages `(service_id, display_order, id)` and image-file reference indexes; [Catalog](project/src/catalog/) | Efficient ordered service/package retrieval and image association checks |
| Order uniqueness and access paths | Customer/status and warehouse/status indexes plus one-draft-per-service invariant; [Orders migration](project/src/database/migrations/1796256000000-CreateOrders.ts) | Concurrency-safe constraint and targeted order lookup |
| Bounded pagination | Customer order list uses validated page/limit (limit 1–100), `skip`/`take` and stable query order; [OrdersService](project/src/orders/services/orders.service.ts) | Bounds returned rows; deep offset and count costs still warrant profiling |
| Idempotency receipts | Unique actor/scope/request key and matching completed result replay | Avoids repeated writes on retries; does not cache arbitrary API responses |
| Set-based Geography updates | Lock targets in ID order and update changed rows together; [AreasService](project/src/geography/services/areas.service.ts) | Reduces update round trips and inconsistent lock ordering; audits still recorded per change |

The final ledger records 117 indexes across 31 application tables. This is a schema inventory, not an assertion that every index is necessary under production workload. No blanket indexing or undocumented caching is claimed.

## 3. Transient state and request protection

- Redis stores expiring OTP and contact/flow state; Lua-backed atomic operations protect counters and one-time evidence. The HTTP rate limiter checks IP/global quotas before expensive authentication work and identity quota where applicable. Expiration bounds transient state. Protected operations fail closed when required Redis protection is unavailable.
- JWT verification reuses a remote JWKS instance with a ten-minute cache lifetime and a 30-second refresh cooldown ([JwtVerificationService](project/src/auth/jwt-verification.service.ts)). Key caching avoids a provider key request for every JWT; it is not a cache of authorization grants.
- Explicit provider timeouts and bounded retries constrain stalled external calls. The OSRM adapter requests distance/duration without route overview, steps or alternatives, with a five-second timeout per attempt ([RoutingService](project/src/geography/services/routing.service.ts)). Quote and booking paths invoke routing through the Geography boundary; the demo uses fixtures for test runs.
- Booking obtains external routing before opening its final write transaction and checks order facts again afterward ([BookingService](project/src/booking/booking.service.ts)). This limits lock duration without trusting stale decisions.
- Image processing uses size/decoded-pixel limits and capped original downloads. Provider calls and URL enrichment require careful fan-out management ([Files](project/src/files/), [Catalog](project/src/catalog/)).

## 4. Geographic data and bounded operations

Bundled GeoJSON is parsed and validated in memory at startup. Known-area checks use the relevant polygon, and pin resolution selects matching IDs before a batched database lookup. This avoids repeated asset parsing and individual candidate queries. Arbitrary point resolution still scans the loaded polygons; a spatial index should only be introduced if profiling shows it is warranted. See [GeographicValidator](project/src/geography/validators/geographic.validator.ts) and [AreasService](project/src/geography/services/areas.service.ts).

Readiness uses a read-only schema milestone check with a 750 ms statement timeout and classifies dependency/schema state internally. The public endpoint remains bounded and sanitized; liveness is independent ([schema-readiness.ts](project/src/database/schema-readiness.ts), [app.controller.ts](project/src/app.controller.ts)). Demo workers process bounded jobs rather than unbounded full-table work. These are resilience and resource-bounding mechanisms; no throughput figure is inferred from them.

## 5. Deployment and remaining performance work

The new index is created without `CONCURRENTLY`; writes to the affected table can wait while it builds. Measure build time on a realistic restored copy and schedule the migration with an approved maintenance window. Do not edit a historical applied migration merely to change deployment behavior. Retain backups and verify fresh/upgrade schema compatibility.

Recommended next steps, **not claimed as implemented**:

- Profile p50/p95/p99 latency, throughput, error rates, event-loop delay and PostgreSQL pool wait under representative concurrency.
- Capture `EXPLAIN (ANALYZE, BUFFERS)` for common order, quote, address and catalog queries on representative data. Evaluate deep offset pagination and expensive count queries.
- Measure and cap provider fan-out and evaluate batching before adding caches; never cache access decisions without a correct invalidation model.
- Profile GeoJSON point matching as coverage grows; evaluate spatial indexing if measured cost warrants it.
- Collect independent provider timing and verify operational resource limits in staging. No measured production SLA or production capacity claim is made.

The [controlled deployment procedure](CI_CD.md#controlled-deployment) ties migration approval to these operational checks. The later source relocation preserved these implementations. The recorded query plans and timings remain PR #22 evidence. No performance benchmark was rerun for the structural changes.
