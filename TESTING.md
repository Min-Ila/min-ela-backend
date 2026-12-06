# Min-Ila | Testing Strategy and Verification Evidence

## 1. Objective and scope

The verification strategy checks domain invariants, authorization and failure behavior, persistence and migration compatibility, and the published API contracts. It uses Vitest and Supertest, with real disposable PostgreSQL and Redis for applicable suites. Live external providers are not required for the automated regression; test doubles must not be confused with real provider acceptance.

The [remediation ledger](docs/audit-remediation-ledger.md) records the historical PR #22 regression. The post-refactoring local results below are a separate verification record.

## 2. Suite organization

| Suite | Canonical files | Command | Coverage of behavior |
| --- | --- | --- | --- |
| Unit | `project/src/**/*.spec.ts`, `test/unit/**/*.spec.ts` | `npm test` | Services, validators, policies, adapters, guards, configuration and contract composition |
| Unit coverage | Same unit discovery | `npm run test:cov` | V8 coverage for exercised unit code |
| Integration | `test/integration/**/*.spec.ts`, `test/warehouses.e2e-spec.ts` | `npm run test:integration` | Actual PostgreSQL and Redis behavior, constraints, schema drift, upgrades, audit, concurrency, provider fixtures |
| HTTP / E2E | `test/e2e/**/*.e2e-spec.ts` | `npm run test:e2e` | Nest request/response, authentication, authorization, customer journeys, errors, cookies and contract checks |
| Smoke compilation | `test/smoke/`, `tsconfig.smoke.json` | `npm run test:smoke:build` | Compile diagnostic scripts and copy GeoJSON asset; compilation is not a live smoke run |
| Local launcher | `tools/frontend-local/config.test.mjs` | `node --test tools/frontend-local/config.test.mjs` | Nonproduction integration launcher configuration |

Run all commands from the repository root. [test/](test/) is the canonical executable test tree and its [README](test/README.md) covers test types, scope and fixtures. The [unit config](vitest.config.ts) also discovers the colocated specs under `project/src/`. The [integration config](vitest.config.integration.ts) includes the legacy-named `test/warehouses.e2e-spec.ts`, while the [HTTP E2E config](vitest.config.e2e.ts) runs specs under `test/e2e/`.

## 3. Risk-based verification

| Risk | Representative evidence in the repository |
| --- | --- |
| Unauthorized access and resource ownership | AccessGuard and policy tests, customer IAM and admin HTTP suites, current grant and Staff session revalidation |
| Customer/Staff identity | JWT claims, provisioning, OTP, contact changes, flow recovery, HTTPS authority, CSRF, MFA, invitation and logout regression |
| Order/quote integrity | Customer Demo HTTP journeys, order/quote recovery tests, expected-version and competing-draft checks, idempotent replay and quote history preservation |
| Scheduling consistency | Shared `isFutureBookableWindow` boundary tests at −1 ms, 0, +1 ms; exact-start Draft, Booking and Recovery behavior |
| Database evolution | Fresh schema, historical upgrade cases, legacy File evidence remediation, index rollback/reapply, schema drift and seed checks |
| Transaction and audit integrity | Atomic writes and audit, constraint and rollback tests, protection of internal receipts and proof consumption |
| Concurrent maintenance | Sparse/dense expiration plans, six cleanup workers, locked-row skip, protected records surviving cleanup |
| API compatibility | Unit contract and composition specs against saved OpenAPI/Postman files, live default `/docs-json` comparison in the Customer IAM HTTP suite, controlled/target composition contracts, sanitized error codes |
| Release controls | Default Staff/Admin restrictions, nonproduction demo admission, verified TLS requirements, File publication evidence |

Representative paths: [database integration](test/integration/database/database.spec.ts), [migration upgrades](test/integration/database/migration-upgrade.spec.ts), [customer IAM HTTP](test/e2e/customer-iam.e2e-spec.ts), [Staff browser HTTP](test/e2e/staff-browser.e2e-spec.ts), [Customer Demo HTTP](test/e2e/customer-demo.e2e-spec.ts), [bookable window](project/src/common/time/bookable-window.spec.ts), [order recovery](project/src/quotes/services/order-recovery.service.spec.ts), [contract checks](test/unit/admin/admin-contract.spec.ts) and [Customer contract](test/unit/customer-demo/customer-contract.spec.ts).

## 4. Post-refactoring local verification

At the Phase 2 revision `e43842b`, local verification recorded 2,308 passing unit-suite tests across 110 files, with zero failures. The unit suite combines root tests under [test/](test/) with 72 colocated specs under [project/src/](project/src/).

| Check | Result |
| --- | --- |
| Frontend-local configuration | 4/4 passed |
| TypeScript, NestJS build and smoke compilation | Passed |
| Lint | 156 warnings, zero errors |
| Admin and Customer contract tests | Passed with no additional Swagger or Postman drift |
| Isolated database | All 37 migrations applied, zero pending |
| Local HTTPS smoke | Readiness 200 and expected unauthenticated 401 responses on protected routes |

The local run used Node 26.13.1. Node 24, the full integration and E2E suites, and fresh coverage evidence remain pending for the relocated revision. See the [backend test guide](test/README.md) for executable fixture instructions.

## Historical PR #22 regression

The following counts and coverage are for `551982c`, as recorded in the [remediation ledger](docs/audit-remediation-ledger.md).

| Check | Results |
| --- | --- |
| Targeted appointment regression | 102 unit tests passed / 8 files (subset of final total) |
| New DB-02 integration regression | 4 passed (subset of final total) |
| Unit | **2,308 passed** / 110 files |
| Integration | **224 passed, 8 skipped** / 17 files (16 passed, one skipped file) |
| HTTP/E2E | **142 passed**, 0 skipped / 9 files |
| Total | **2,674 passed; 0 failed in final run; 8 skipped** |
| TypeScript | 0 errors |
| Scoped Prettier check | Passed; 13 historical migrations intentionally excluded by `.prettierignore` |
| Oxlint | 0 errors; 156 inherited warnings (100 `no-misused-spread`, 56 `unbound-method`, mostly in tests) |
| Runtime build and smoke compilation | Passed |
| Database | 37 migrations with unique timestamps, fresh 37/37, zero schema drift; expiration index reverts/reapplies |
| Schema inventory | 31 application tables, 356 columns, 53 foreign keys, 117 indexes; excludes migration ledger table |

| Unit coverage metric | Recorded value |
| --- | ---: |
| Statements | 76.18% |
| Branches | 70.28% |
| Functions | 75.04% |
| Lines | 77.23% |

The ledger records zero failures in the completed final suite runs. This is not represented as a zero-failure development history: the earlier baseline in the [audit report](docs/audit-remediation.md) records concurrent-run setup timeouts that were resolved by bounded worker parallelism and separate reruns. The latest run did not repeat the earlier successful Redis smoke, read-only OSRM diagnostic, or frontend-local launcher/Staff smoke; those are separate carried-forward results. The record reports no remaining source-code blocker for owner merge review, not proof of defect-free software or production readiness.

### Skips and external dependencies

- One Staff SMTP loopback TLS case in `test/integration/staff-iam/staff-adapters.spec.ts`, requiring explicit `STAFF_TEST_SMTP_PORT` and authenticated TLS fixture settings.
- Seven private ClamAV cases in `test/integration/files/clamav-catalog-image-scanner.spec.ts`, requiring an explicitly enabled isolated scanner fixture (`RUN_PRIVATE_CLAMAV_INTEGRATION=true`).

These skips do not establish external SMTP or malware-scanner acceptance. Disabling PostgreSQL or Staff adapter fixture settings would introduce additional skips; that is not equivalent to the recorded final regression. Do not enable the private provider tests with production credentials.

## 5. Reproduction instructions

### Static, unit and build checks

```bash
npm ci
npx --no-install tsc --noEmit
npm run lint
npx --no-install prettier --check "project/src/**/*.ts" "test/**/*.ts"
npm run test:cov
npm run build
npm run test:smoke:build
node --test tools/frontend-local/config.test.mjs
```

Use Node 24 meeting the manifest's engine range, and ensure OpenSSL is installed for the actual TLS adapter fixtures. Keep contract-write flags unset (the `ADMIN_CONTRACT_WRITE` and `CUSTOMER_DEMO_CONTRACT_WRITE` flags are regeneration tools, not verification flags).

### Database and Redis fixtures

The tests explicitly require a fresh, dedicated loopback PostgreSQL port other than 5432, user and owner `min_ela_test`, and an empty catalog. The full fixture database name union is defined in [test/support/postgres.ts](test/support/postgres.ts) (26 names in the supplied archive). Redis uses loopback database 15 on a dedicated port. The Staff IAM Redis and Staff browser HTTP fixtures explicitly reject port 6379, so the test guide and GitHub Actions workflow use `127.0.0.1:16379`. The `redis://127.0.0.1:6379/15` values in other HTTP suites are stub configuration for mocked `RedisService` instances and do not open a connection. Do not replace loopback validation with a bypass to run on CI.

The following Bash example is for a machine where ports 15432 and 16379 are free. It does not touch a developer Redis on 6379. The password is a disposable fixture value, never a production credential.

```bash
# From the repository root. Run separately for each suite with fresh containers.
docker run --rm -d --name minila-eval-pg -p 127.0.0.1:15432:5432 \
  -e POSTGRES_USER=min_ela_test -e POSTGRES_DB=min_ela_test \
  -e POSTGRES_PASSWORD=local-test-only postgres:18-alpine
docker run --rm -d --name minila-eval-redis -p 127.0.0.1:16379:6379 redis:7.4-alpine
# Wait for both services. Interrupt and investigate if readiness does not arrive.
until docker exec minila-eval-pg pg_isready -U min_ela_test -d min_ela_test; do sleep 1; done
until docker exec minila-eval-redis redis-cli ping | grep -q PONG; do sleep 1; done
# Provision all dedicated databases from the actual test source.
sed -n "s/^  | '\(min_ela_[a-z0-9_]*\)';\{0,1\}$/\1/p" test/support/postgres.ts |
while read -r db; do
  if [ "$db" != min_ela_test ]; then docker exec minila-eval-pg createdb -U min_ela_test "$db" || exit 1; fi
done
export POSTGRES_TEST_PORT=15432 POSTGRES_TEST_PASSWORD=local-test-only
export OTP_TEST_REDIS_URL=redis://127.0.0.1:16379/15 STAFF_TEST_REDIS_PORT=16379
export STAFF_TEST_ADAPTER_DEPENDENCIES=1
unset STAFF_TEST_SMTP_PORT ADMIN_CONTRACT_WRITE CUSTOMER_DEMO_CONTRACT_WRITE
export RUN_PRIVATE_CLAMAV_INTEGRATION=false
npm run test:integration  # or npm run test:e2e on a separately recreated fixture
# Stop only the named disposable containers created above.
docker stop minila-eval-pg minila-eval-redis
```

For PowerShell, follow the [test guide](test/README.md). GitHub Actions provisions disposable PostgreSQL databases and runs E2E and integration in sequence in the same checks job. The test helpers enforce fixture safety and isolate database contents.

## 6. Demo versus real system acceptance

The four service journeys exercise HTTP against real PostgreSQL with test-controlled identity/routing and simulated assessments, resource confirmation and execution. They provide evidence for the implemented workflow, not physical delivery, real reservations, payment processing or production finance. Before releasing externally gated functions, independently validate Auth0, MsgPlus, Cloudinary, SMTP, private ClamAV, trusted TLS topology, Finance pricing policy and recovery operations. Confirm the Staff proxy fix in the actual frontend environment. Do not use automated test success to bypass those gates.
