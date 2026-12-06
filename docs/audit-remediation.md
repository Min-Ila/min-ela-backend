# Min-Ila backend audit remediation

The work started from a clean `develop` at `36cf5fedaab2a1acb0e1d53ef87f8ecfc44a0fb6`. The checked-out branch and the audit baseline were the same commit. PostgreSQL verification used newly created disposable PostgreSQL 18 databases. Redis used a separate disposable instance. Live OSRM smoke used the existing local routing service with read-only requests.

The interrupted remediation was resumed and completed (ORD-01, CFG-01 CLI guard, OPS-01 reasons, DB-02 reversibility). A final correction pass unified appointment eligibility across Draft validation, Scheduling, Booking and Order Recovery (SCH-01) and verified the statement-stable DB-02 cleanup cutoff. Final verification results and remaining observations are in the [continuation ledger](audit-remediation-ledger.md).

## Remediation matrix

| Finding | Severity | Root cause and changes | Regression evidence | Status and remaining dependency |
| --- | --- | --- | --- | --- |
| AUTH-01 | Medium | Staff compared Express's raw authority with the configured canonical host. `project/src/auth/staff-browser.ts` now validates a single, strict HTTPS authority and normalizes port 443. Express retains responsibility for trusted-proxy selection. | Staff HTTP suite covers port 443, malformed or ambiguous headers, HTTP, Origin and CSRF. The browser unit suite covers exact nondefault ports. | **VERIFIED**. The deployed proxy must supply a single HTTPS authority and protocol. |
| AUTH-02 | Medium | Invalid Redis or invitation metadata led the context endpoint back to the same unusable cookie. `staff-browser-flows.ts`, `staff-auth.controller.ts` and `staff-interactive-auth.ts` distinguish definitively invalid state from infrastructure failures. Recovery clears and replaces the flow with fresh anonymous state. Bound invitation invalidation checks the Redis version before removing it. | Staff HTTP cases cover deleted, expired and invalid credentials, concurrent initialization, rotation, stale replay, invitation reissue and expiry, Redis errors and admitted sessions. | **VERIFIED**. The actual Staff portal and provider configuration remain unverified. |
| ORD-01 | Medium | Quote issuance leaves the order in `AWAITING_APPROVAL`. Existing restart requires `DRAFT` and deletes and replaces the aggregate. Quote replacement reuses existing order facts. | Inspected Orders locking, Booking consent checks, Quote immutability and the approved draft restart contract. | **VERIFIED** after owner decision DEC-01. The implemented contract is described below and in the [ledger](audit-remediation-ledger.md). |
| SCH-01 | Low | Scheduling included the exact start instant while Booking excluded it, and Draft validation accepted a window starting exactly at now. Draft validation (`project/src/orders/validators/draft-rules.ts`), Scheduling, Booking and Order Recovery now all use `isFutureBookableWindow` in `project/src/common/time/bookable-window.ts` and require `now < startAt < endAt`. Recovery is eligible exactly when that rule fails for a saved window. | `project/src/common/time/bookable-window.spec.ts` runs the same fixtures through Draft (patch and completion), Scheduling and Booking at one millisecond before, exactly at and one millisecond after start, and with `endAt` equal to or before `startAt`. Draft rules and Recovery have their own −1/0/+1 ms cases. The previous Draft rule fails the new boundary cases. HTTP tests race confirmation against competing consent. | **VERIFIED**. Windows remain demo candidates. |
| API-01 | Medium | The global exception filter's server-error allowlist omitted approved service codes. `project/src/common/filters/global-exception.filter.ts` now maps them to fixed HTTP 503 messages. | Customer Demo HTTP tests trigger all six through actual services with fixture failure inputs and assert exact response bodies and request IDs. | **VERIFIED**. The allowlist continues to require a matching `BusinessException` and status. |
| OPS-01 | Medium | Connectivity could succeed before migrations were current. `app.controller.ts` and `schema-readiness.ts` now compare migration identities and check schema objects within the readiness probe. | Unit and disposable PostgreSQL checks cover empty schema, current ledger, mismatches and recovery. HTTP and unit checks cover unavailable dependencies and the response budget. | **VERIFIED**. TypeORM schema diff is a deployment check in addition to the lightweight readiness probe. |
| API-02 | Low | The controlled Staff and default contracts predated the latest demo flow descriptions. Regenerated the contracts and added the combined local Staff and demo target. | Contract tests compare runtime composition, operation IDs, permissions, authentication, statuses, schemas and matching Postman coverage. | **VERIFIED**. The combined target is for controlled local integration. |
| DB-01 | High | M06 rejected pre-M05 READY records without evidence. `prepare-file-evidence.ts` stages M05 where needed, applies audited quarantine in existing File lifecycle and invokes strict M06 on the same connection and transaction. | Historical upgrade fixtures preserve service and package references, test interrupted remediation and safe replay, and confirm strict constraints. | **VERIFIED**. Remaining incompatible historical metadata requires review against real records. Provider and scanner approval still governs publication. |
| DB-02 | Low | Cleanup ordered by expiration and ID with no supporting index. `1796342400003-IndexIdempotencyExpiration.ts` adds the pair. Only the cleanup query uses the statement-stable `statement_timestamp()` cutoff, which PostgreSQL can use as an index condition. Request admission and replay lookup keep `clock_timestamp()`. | Integration covers bounded cleanup, concurrent workers, locked records, repeated cleanup, preservation of live requests and proof consumption, and migration and schema drift checks. Plan assertions on 100,000 rows require an `Index Cond` on `statement_timestamp()`, no sort and no visits beyond the expired range for sparse and dense expiry. Six concurrent workers drain a dense set while a locked row, live and pending requests and four internal receipt scopes survive. The `clock_timestamp()` variant fails the plan cases. | **VERIFIED**. Measure index build and write impact on the intended database before scheduling maintenance. |
| CFG-01 | Medium | Production accepted plaintext database, Redis and routing endpoints regardless of location. Environment validation now admits plaintext loopback and requires verified TLS for remote production endpoints. PostgreSQL and Redis accept explicit PEM trust. OSRM uses Node startup trust. | Environment tests cover public and private CA configuration, malformed URLs and insecure production configurations. | **VERIFIED** locally. Production remains conditional on topology and certificate validation. The owner must select loopback or remote TLS for each dependency. |
| ARC-01 | Low | AccessGuard and Geography both locked an exact grant and then revalidated the same Staff session. `revalidateStaffGrant` shares that sequence while callers retain their actor checks and ordering. | The authorization, Staff browser, Geography Audit, Catalog, and Orders tests exercise the modified paths. Import checks cover module dependencies. | **VERIFIED**. |
| REL-01 | Informational | Default gates represent intentional release policy. Browser admission remains controlled and demo workers are composition-gated. | Admin composition, default and controlled contracts, File policy, Provider Operations and Staff HTTP suites cover the existing gates. | **VERIFIED**. Operational approval, provider configuration, scanner and recovery rehearsals remain prerequisites. |

Two additional defects were discovered in the authorized HTTP business verification. TypeORM left the mixed-case entity alias unquoted when it touched a JSON operator in the demo assessment and execution queue filters. PostgreSQL rejected both reads. Separating the alias from the operators lets TypeORM quote it correctly. The demo HTTP suite verifies assessment issuance and runs the existing simulation through `CLOSED` for all four services.

## Owner decision for ORD-01

Approve a Customer-owned command `POST /v1/orders/{orderId}/recover-for-rescheduling` with existing Customer bearer authentication, a specific approved OWN permission, `expectedVersion` and `Idempotency-Key`. A successful response would return the same order ID, `DRAFT` and the next version. The proposed eligibility is an unconfirmed `AWAITING_APPROVAL` order with an expired appointment, an expired quote, or a rejected current quote. An unexpired active quote and future appointment would return a conflict. An order with an accepted quote would be ineligible.

The order lock must serialize recovery with acceptance and issuance. Preserve all issued quote snapshots and terminal history. Move a still-active offer made unbookable by the expired appointment to an approved terminal status, expire an already expired active offer, and leave rejected history intact. Clear obsolete windows and consent eligibility, append explicit Order and Quote Audit and history as applicable, and commit the idempotency receipt in the same transaction. New dates require recalculation, a new FINAL quote and fresh consent. Confirm whether a Furniture Moving consultation must be repeated after a scheduling change and whether to use the proposed dedicated permission. Existing draft restart and historical quote behavior continue to apply until approval.

**Implemented (DEC-01).** The command reuses the existing `orders.update` OWN permission, so there is no RBAC migration, and needs no schema migration. Eligibility is an unaccepted `AWAITING_APPROVAL` order with at least one saved stop window whose start has passed. A future appointment returns `409 ORDER_APPOINTMENT_NOT_EXPIRED`. Any other status, or an accepted quote, returns `409 ORDER_RECOVERY_NOT_ELIGIBLE`. A competing draft for the same service returns `409 ORDER_RECOVERY_DRAFT_EXISTS`. The order row is locked before the quote row. The ACTIVE quote becomes `EXPIRED` if its own expiry has passed and `SUPERSEDED` otherwise, with `QUOTE_WITHDRAWN_FOR_RESCHEDULING` audit. Rejected and earlier quotes are untouched. The order keeps its ID and returns to `DRAFT` at the next version with `ORDER_RECOVERED_FOR_RESCHEDULING` audit and `APPOINTMENT_EXPIRED_RECOVERY` history. Windows, pending windows and the demo assessment are cleared, and an approved consultation trip count is reset. A Furniture Moving consultation therefore repeats the assessment before a new FINAL quote. No financial record or policy changes.

## Staff frontend incident

Use the exact configured Staff HTTPS origin and a same-origin API mount. A trusted proxy must supply a single authority and protocol and strip client-controlled forwarding values before supplying its own. Staff fetches must include browser credentials and omit bearer authorization. Keep `__Host-staff_flow` and `__Host-staff_session` in their host-only browser cookie scope. Unsafe requests require the exact Origin and the latest flow- or session-bound `X-CSRF-Token`. Serialize context initialization and discard cached CSRF after cookie replacement. An anonymous restart begins at `START`. An admitted browser reads `GET /v1/staff-auth/session`.

In the controlled runtime, anonymous Session returned `401 AUTH_REQUIRED`, allowed Context returned 200, and invalid authority and Origin returned `403 FORBIDDEN`. R0 routes remain unmounted in default production. The real frontend and proxy were outside the disposable test environment. The original deployed 403 and reported 502 remain unverified. For 502, the deployment team needs to match the proxy upstream and logs against a readiness probe, using response correlation IDs when the application produced the response.

The [Staff handoff](frontend/batch-03/FRONTEND_INTEGRATION.md), [contract changelog](frontend/batch-03/CONTRACT_CHANGELOG.md), [public error registry](../API_ERROR_CODES.md) and [File upgrade procedure](file-evidence-rollout.md) contain the integration and deployment entry points.

## Measured results

| Metric | Audited commit, verified locally | Remediated workspace |
| --- | ---: | ---: |
| Unit tests passed | 2,242 | 2,308 |
| Integration tests passed | 217 | 224 |
| HTTP/E2E tests passed | 133 | 142 |
| Total passed | 2,592 | 2,674 |
| Skipped integration cases | 8 | 8 |
| Failed tests in completed suite runs | 0 | 0 |
| V8 unit coverage, statements / branches / functions / lines | 76.08% / 70.02% / 74.98% / 77.13% | 76.18% / 70.28% / 75.04% / 77.23% |
| Lint errors / warnings | 0 / 157 | 0 / 156 |
| Required Prettier check | 91 failures on this checkout | 0 within formatter scope. 13 immutable historical files excluded explicitly. |
| App tables / columns / foreign keys / indexes | 31 / 356 / 53 / 116 | 31 / 356 / 53 / 117 |
| Migrations / unique timestamps | 36 / 36 | 37 / 37 |
| Unexpected TypeORM schema changes | 0 | 0 |
| Source method and path declarations / duplicates | 110 / 0 | 111 / 0 |

The initial concurrent baseline attempt hit test and setup timeouts. A fresh archive of the audited commit passed the unit suite with bounded worker parallelism and the foundation HTTP suite passed on a separate rerun, completing the baseline totals. No test skips or coverage thresholds were changed. The 8 skipped integration cases are external opt-ins: one Staff SMTP loopback TLS case (`STAFF_TEST_SMTP_PORT`) and seven owner-approved private ClamAV cases across the ready, unavailable, stream limit and refresh profiles. The unit and HTTP suites skip nothing. Configured Auth0, MsgPlus, Cloudinary, SMTP and private scanner production readiness remains unverified.

TypeScript, production build, smoke compilation, Redis smoke, local OSRM smoke, migration CLI application and listing, and checked-in contract comparison passed. PostgreSQL, Redis and an HTTPS routing fixture each accepted a trusted private-CA endpoint and rejected an untrusted issuer and a mismatched server identity. The runtime import scan checked 417 non-test source files and found zero multi-file static import cycles. No `forwardRef()` appeared in the source.

The compiled File preparation command also ran against the 22-migration baseline and quarantined one synthetic historical READY record. An immediate retry reported the completed stage. The ordinary migration CLI applied the remaining entries and `schema:log` reported zero changes.

### API coverage

| Composition or artifact | Before | After | OpenAPI schema count after | Postman coverage after |
| --- | ---: | ---: | ---: | --- |
| Default runtime, root OpenAPI and Swagger | 69 | 70 | 102 | 70 routes, 71 requests |
| Customer Demo runtime | 73 | 74 | See customer-only projection below | Customer handoff omits Staff and Admin paths |
| Customer-only Demo handoff | 43 | 44 | 90 | 44 routes, 53 requests |
| Controlled Staff runtime | 106 | 107 | 109 | Covered by the Staff target collection |
| Batch 03 Staff design target | 106 | 107 | 153 | 107 routes, 108 requests |
| Combined local target | Absent | 111 | 121 | 111 routes, 120 requests |

Every composition gains exactly one operation, the ORD-01 `POST /v1/orders/{orderId}/recover-for-rescheduling`. The controlled Staff runtime mounts 37 more operations than default. Customer Demo adds 4 more routes and its handoff filters out the 30 default Admin operations. The combined local target covers the union. Some Postman methods and paths have multiple examples, and the Batch 03 design includes additional reference schemas. The live controlled document uses only schema metadata produced by the Nest composition. Existing Postman collections with identical generated content remained byte-for-byte unchanged.

### Cleanup query plan

PostgreSQL 18.7 ran the bounded delete (batch 100) on 250,000 synthetic rows, five runs each, inside rolled-back transactions. Without the index, the original CTE used `Seq Scan -> Sort -> LockRows -> Limit`. With the index, the cutoff function decides whether the expired range bounds the scan:

| Distribution | Cutoff | Index use | Rows removed by filter | Index buffers | Median execution |
| --- | --- | --- | ---: | ---: | ---: |
| Sparse: 9 expired | `statement_timestamp()` | `Index Cond` | 0 | 4 | 1.433 ms |
| Sparse: 9 expired | `clock_timestamp()` | Filter only | 249,991 | 6,791 | 38.495 ms |
| Dense: 50,000 expired, 10,000 of them internal receipts | `statement_timestamp()` | `Index Cond` | 24 | 18 | 3.750 ms |
| Dense: 50,000 expired, 10,000 of them internal receipts | `clock_timestamp()` | Filter only | 24 | 18 | 3.740 ms |

Neither variant sorts, and both use primary-key lookups for the delete and the same scope policy. The statement-stable cutoff never deletes more than the clock cutoff would, because `statement_timestamp() <= clock_timestamp()`. Rows that expire during the statement wait for the next batch. Admission (`begin`) and replay lookup (`findCompletedRequest`) still compare with `clock_timestamp()`, so every row cleanup removes is already expired for every reader. These timings describe the local benchmark.

## Readiness assessment

| Area | Classification | Evidence and remaining conditions |
| --- | --- | --- |
| Source Code Readiness | CONDITIONAL PASS | TypeScript, build, formatting scope and automated regressions pass. The 156 carried-forward lint diagnostics are enumerated below. |
| Database Integrity Readiness | PASS | Disposable fresh and historical migrations, trusted File stage, strict constraints and zero TypeORM drift. Rehearse on an isolated copy of the destination before upgrading business data. |
| Security Readiness | CONDITIONAL PASS | Local regression evidence covers Staff Host, Origin, CSRF, OTP replay, session and MFA fences, ownership, permissions, File evidence, Provider Operations and Audit. Provider settings and deployment remain prerequisites. |
| API Contract Readiness | CONDITIONAL PASS | Current and controlled artifacts reconcile, including the DEC-01 recovery operation. Frontend adoption of that operation is unverified. |
| Frontend Integration Readiness | UNVERIFIED | Controlled backend HTTP passed. The reported frontend proxy and runtime configuration were unavailable. |
| Development Readiness | PASS | All four demo journeys exercised real PostgreSQL and HTTP. Routing and Auth0 used fixture boundaries for the journeys. Assessment, resources and order closure are simulated. |
| Production Readiness | UNVERIFIED | Release approvals, transport topology, live provider and private scanner checks, Finance pricing policy and the operational recovery rehearsal are outstanding. |

## Code quality review

The formatter-only inventory below lists files whose final content matches Prettier output from the audited source. The 13 historical migrations omitted from formatter scope retain their original bytes. No lint rules, blanket suppressions or type assertions were introduced to silence the quality checks.

The remaining diagnostics cover intentional plain-object projections and snapshots in runtime code, with the balance in automated fixtures. Passing controller handlers as values preserves identity for Nest metadata checks. Mock method references are read by assertion or configuration utilities. The three stateless fixture adapters close over their dependencies and have no receiver requirement. The following entries list each diagnostic location.

### Runtime data projections and snapshots (31)

- `project/src/geography/dto/address-view.dto.ts` — 73:7
- `project/src/geography/dto/admin-area-view.dto.ts` — 29:7
- `project/src/geography/services/addresses.service.ts` — 93:7
- `project/src/geography/services/admin-address-reader.ts` — 102:11
- `project/src/geography/services/areas.service.ts` — 339:35
- `project/src/geography/services/delivery-zones.service.ts` — 196:11
- `project/src/catalog/packages.service.ts` — 124:18, 206:41, 224:24, 299:14, 304:7
- `project/src/catalog/service-components.service.ts` — 81:32, 81:46
- `project/src/catalog/services.service.ts` — 72:11, 163:41, 163:53, 203:14, 213:14, 218:7
- `project/src/files/services/file-workflow.service.ts` — 408:15, 443:14, 460:14, 496:14
- `project/src/files/services/files.service.ts` — 259:7
- `project/src/orders/services/orders.service.ts` — 375:18, 1085:18, 1294:23, 1335:7
- `project/src/staff-onboarding/admin-invitations.service.ts` — 370:15, 411:15
- `test/e2e/admin-geography.e2e-spec.ts` — 114:8

### Test fixture data copies (69)

- `project/src/geography/controllers/geography-controllers-access.spec.ts` — 230:22, 235:13, 236:21
- `project/src/geography/services/addresses.service.spec.ts` — 91:7, 227:7
- `project/src/geography/services/delivery-zones.service.spec.ts` — 55:57, 391:9, 461:24
- `project/src/catalog/controllers/admin-catalog.controller.spec.ts` — 178:7, 178:27, 179:7
- `project/src/catalog/packages.service.spec.ts` — 191:37, 207:43, 241:39, 242:43, 255:31, 257:7, 300:48, 302:34, 318:39, 319:48, 415:9
- `project/src/catalog/services.service.spec.ts` — 141:31, 157:23, 232:23, 258:7, 285:7, 302:33, 341:33, 362:34
- `project/src/files/services/file-publication-policy.spec.ts` — 46:11, 116:29, 133:31, 165:7, 175:29
- `project/src/files/services/file-workflow.service.spec.ts` — 97:67, 102:12, 103:13, 107:14, 119:28, 189:12
- `project/src/files/services/files.service.spec.ts` — 199:32, 200:32, 202:9, 228:38, 238:7, 273:9, 301:9, 312:38, 339:32
- `project/src/quotes/furniture-quote-issuance.spec.ts` — 906:9, 923:9, 982:15, 1011:11, 1023:11
- `test/unit/audit/admin-audit.spec.ts` — 371:38, 604:7, 630:7
- `test/unit/audit/audit-projections.spec.ts` — 109:55, 543:9, 566:7, 594:29, 912:7
- `test/unit/auth/access-policy.spec.ts` — 69:3, 293:50, 318:7
- `test/unit/auth/staff-invitations.spec.ts` — 109:53
- `test/unit/auth/staff-security-persistence.spec.ts` — 96:8, 103:8

### Decorator metadata references (30)

- `project/src/geography/controllers/geography-controllers-access.spec.ts` — 147:54, 152:54, 157:50, 162:50, 167:50, 172:47, 177:47, 182:50
- `project/src/inventory/admin-warehouses.controller.spec.ts` — 61:42, 65:42, 69:42, 73:42, 77:52
- `test/unit/auth/access-policy.spec.ts` — 75:53, 156:70, 168:37, 184:36, 249:65, 351:37, 393:38, 471:36, 472:36, 562:38, 584:52
- `test/unit/customer/admin-customers.spec.ts` — 215:42, 216:42
- `test/unit/roles/rbac-inspection-policy.spec.ts` — 50:55, 54:37, 59:31, 290:51

### Stateless fixture adapters (3)

- `project/src/catalog/controllers/admin-catalog.controller.spec.ts` — 89:36
- `project/src/files/services/file-publication-policy.spec.ts` — 114:48
- `test/e2e/admin-catalog.e2e-spec.ts` — 53:62

### Mock inspection and setup (23)

- `project/src/geography/services/delivery-zones.service.spec.ts` — 184:31
- `project/src/geography/services/geography-access.service.spec.ts` — 169:20, 217:22
- `project/src/quotes/furniture-quote-issuance.spec.ts` — 777:24, 883:28, 912:29, 1153:24
- `project/src/orders/adapters/catalog.adapter.spec.ts` — 123:25
- `test/integration/audit/admin-audit.spec.ts` — 374:26
- `test/integration/catalog/catalog-audit.spec.ts` — 312:23, 345:25, 379:23, 566:25
- `test/integration/customer/admin-directory.spec.ts` — 387:28
- `test/integration/database/quotes.spec.ts` — 740:25, 744:22, 854:25, 862:25, 869:25
- `test/integration/geography/geography-audit.spec.ts` — 774:34, 819:30
- `test/unit/auth/staff-ceremony-transactions.spec.ts` — 119:16
- `test/unit/auth/staff-provider-browser.spec.ts` — 468:21

## Change inventory

This inventory is relative to the audited commit at the Codex hand-off. Later ORD-01, OPS-01, CFG-01, DB-02 and SCH-01 changes are recorded in the [ledger](audit-remediation-ledger.md).

The schema change is the expiration index on `idempotency_keys (expires_at, id)`. The File preparation restores safe lifecycle state before strict evidence enforcement using the existing M05 and M06 migrations. The environment and API changes are recorded above and in the contract changelog. There are no deleted files.

### Modified for remediation, tests, or documentation (59)

- `.env.example`
- `API_ERROR_CODES.md`
- `FRONTEND_INTEGRATION.md`
- `FRONTEND_ORDERS_HANDOFF.md`
- `README.md`
- `docs/file-evidence-rollout.md`
- `docs/frontend/batch-03/CONTRACT_CHANGELOG.md`
- `docs/frontend/batch-03/FRONTEND_INTEGRATION.md`
- `docs/frontend/batch-03/LIVE_VERIFICATION.md`
- `docs/frontend/batch-03/contract-verification.json`
- `docs/frontend/batch-03/openapi.controlled.json`
- `docs/frontend/batch-03/openapi.current.json`
- `docs/frontend/batch-03/openapi.target.json`
- `docs/frontend/customer-demo/README.md`
- `docs/frontend/customer-demo/openapi.json`
- `openapi.json`
- `project/src/app.controller.ts`
- `project/src/auth/access.guard.ts`
- `project/src/auth/staff-auth.controller.ts`
- `project/src/auth/staff-browser-flows.ts`
- `project/src/auth/staff-browser.ts`
- `project/src/auth/staff-interactive-auth.ts`
- `project/src/auth/staff-session-revalidator.ts`
- `project/src/common/filters/global-exception.filter.ts`
- `project/src/config/env.validation.ts`
- `project/src/database/database.config.ts`
- `project/src/database/database.module.ts`
- `project/src/geography/controllers/addresses.controller.ts`
- `project/src/geography/controllers/locations.controller.ts`
- `project/src/geography/services/geography-access.service.ts`
- `project/src/idempotency/idempotency-key.entity.ts`
- `project/src/idempotency/idempotency.service.ts`
- `project/src/assessments/assessments.controller.ts`
- `project/src/booking/booking.controller.ts`
- `project/src/booking/demo-booking-resources.ts`
- `project/src/files/services/file-workflow.service.ts`
- `project/src/quotes/README.md`
- `project/src/quotes/controllers/quotes.controller.ts`
- `project/src/scheduling/availability.service.spec.ts`
- `project/src/scheduling/demo-availability-windows.ts`
- `project/src/orders/controllers/orders.controller.ts`
- `project/src/orders/services/demo-order-execution.service.ts`
- `project/src/orders/services/orders.service.ts`
- `project/src/redis/redis.service.ts`
- `swagger.json`
- `test/README.md`
- `test/e2e/app.e2e-spec.ts`
- `test/e2e/staff-browser.e2e-spec.ts`
- `test/integration/catalog/package-display-names.spec.ts`
- `test/integration/database/batch-01-security.spec.ts`
- `test/integration/database/database.spec.ts`
- `test/integration/database/migration-upgrade.spec.ts`
- `test/integration/database/quotes.spec.ts`
- `test/support/postgres.ts`
- `test/unit/admin/admin-composition.spec.ts`
- `test/unit/app.controller.spec.ts`
- `test/unit/auth/staff-provider-browser.spec.ts`
- `test/unit/config/env.validation.spec.ts`
- `test/unit/customer-demo/customer-contract.spec.ts`

### Modified by formatting only (57)

- `project/src/database/seeds/pricing-development.seed.spec.ts`
- `project/src/database/seeds/pricing-development.seed.ts`
- `project/src/database/seeds/service-components.seed.ts`
- `project/src/geography/constants/address.enums.ts`
- `project/src/geography/controllers/areas.controller.ts`
- `project/src/geography/controllers/geography-controllers-access.spec.ts`
- `project/src/geography/controllers/governorates.controller.ts`
- `project/src/geography/dto/address-view.dto.ts`
- `project/src/geography/dto/admin-area-view.dto.ts`
- `project/src/geography/dto/admin-delivery-zone-view.dto.ts`
- `project/src/geography/dto/admin-governorate-view.dto.ts`
- `project/src/geography/dto/area-view.dto.ts`
- `project/src/geography/dto/assign-areas-to-delivery-zone.dto.ts`
- `project/src/geography/dto/create-address.dto.ts`
- `project/src/geography/dto/create-delivery-zone.dto.ts`
- `project/src/geography/dto/delivery-zone-id-param.dto.ts`
- `project/src/geography/dto/governorate-id-param.dto.ts`
- `project/src/geography/dto/governorate-view.dto.ts`
- `project/src/geography/dto/rename-delivery-zone.dto.ts`
- `project/src/geography/dto/resolve-location.dto.ts`
- `project/src/geography/dto/resolved-location-view.dto.ts`
- `project/src/geography/dto/update-address.dto.ts`
- `project/src/geography/dto/update-delivery-zone-status.dto.ts`
- `project/src/geography/entities/address.entity.ts`
- `project/src/geography/entities/area.entity.ts`
- `project/src/geography/entities/delivery-zone.entity.ts`
- `project/src/geography/entities/governorate.entity.ts`
- `project/src/geography/services/addresses.service.spec.ts`
- `project/src/geography/services/addresses.service.ts`
- `project/src/geography/services/areas.service.spec.ts`
- `project/src/geography/services/areas.service.ts`
- `project/src/geography/services/coverage.service.spec.ts`
- `project/src/geography/services/coverage.service.ts`
- `project/src/geography/services/delivery-zones.service.spec.ts`
- `project/src/geography/services/delivery-zones.service.ts`
- `project/src/geography/services/geography-access.service.spec.ts`
- `project/src/geography/services/governorates.service.spec.ts`
- `project/src/geography/services/governorates.service.ts`
- `project/src/geography/services/routing.service.spec.ts`
- `project/src/geography/services/routing.service.ts`
- `project/src/geography/validators/geographic.validator.spec.ts`
- `project/src/geography/validators/geographic.validator.ts`
- `project/src/catalog/constants/service-component-code.ts`
- `project/src/catalog/entities/package.entity.ts`
- `project/src/catalog/entities/service-component.entity.ts`
- `project/src/catalog/entities/service.entity.ts`
- `project/src/quotes/furniture-quote-issuance.spec.ts`
- `project/src/quotes/furniture-quote-lines.spec.ts`
- `project/src/quotes/quotes.module.spec.ts`
- `project/src/orders/dto/draft-contacts.dto.ts`
- `project/src/orders/dto/draft-time-window.dto.ts`
- `project/src/orders/dto/orders-dto.spec.ts`
- `project/src/orders/entities/order-property-details.entity.ts`
- `project/src/orders/entities/order-transport-details.entity.ts`
- `project/src/roles/permission-grant.interface.ts`
- `project/src/sms/sms.constants.ts`
- `test/e2e/customer-iam.e2e-spec.ts`

### Added (12)

- `.prettierignore`
- `docs/audit-remediation.md`
- `docs/frontend/customer-demo/openapi.target.json`
- `docs/frontend/customer-demo/postman.target.json`
- `project/src/common/time/bookable-window.ts`
- `project/src/database/migration-identity.ts`
- `project/src/database/migrations/1796342400003-IndexIdempotencyExpiration.ts`
- `project/src/database/prepare-file-evidence.cli.ts`
- `project/src/database/prepare-file-evidence.ts`
- `project/src/database/schema-readiness.ts`
- `project/src/files/services/legacy-file-evidence.ts`
- `test/e2e/customer-demo.e2e-spec.ts`
