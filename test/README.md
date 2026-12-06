# Backend tests

Use the [Batch 03 integration plan](../docs/frontend/batch-03/LIVE_VERIFICATION.md) for the pre-integration Staff and Admin fixtures and contract evidence. The evidence sections below retain historical checks.

| Suite       | Command                    | Dependencies                                                                                                                                    |
| ----------- | -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit        | `npm test`                 | None. External services are mocked.                                                                                                             |
| E2E         | `npm run test:e2e`         | The HTTP foundation suite uses stubs. The IAM suite uses isolated PostgreSQL and loopback Redis on database 15 with Auth0 and SMS test doubles. |
| Integration | `npm run test:integration` | Loopback Redis on database 15. Database schema, upgrades, warehouse and Geography audit cases use dedicated PostgreSQL databases. SMS is faked. |
| Smoke build | `npm run test:smoke:build` | None. Compiles diagnostics and copies the Geography GeoJSON asset into `.tmp/smoke/`.                                                           |

Also run `npx --no-install tsc --noEmit`, `npm run lint`, and `npm run build`. Use `npm run test:cov` for unit coverage.

## Running PostgreSQL and Redis tests locally

Redis defaults to `redis://127.0.0.1:6379/15`. Prefer a disposable Redis instance. Set `OTP_TEST_REDIS_URL` to override the port; the test only accepts loopback Redis on database 15. OTP keys use a random test namespace and cleanup only scans and removes that namespace. The HTTP limiter uses a random tag namespace and its counters expire.

Start a fresh local test PostgreSQL server separate from development. Use empty databases owned and accessed by `min_ela_test`. The fixtures require an explicit loopback port other than 5432 and verify the database, owner and empty catalog before applying migrations. Integration checks compare the complete migration ledger to the source files and verify foreign keys, uniqueness, TypeORM schema drift, historical upgrades and warehouse identity constraints.

The following PowerShell commands start disposable Docker services.

```powershell
docker run --rm -d --name min-ela-test-redis -p 127.0.0.1:16379:6379 redis:7.4-alpine
docker run --rm -d --name min-ela-test-postgres -p 127.0.0.1:15432:5432 -e POSTGRES_USER=min_ela_test -e POSTGRES_DB=min_ela_test -e POSTGRES_PASSWORD=local-test-only postgres:18-alpine
# Wait for pg_isready -h 127.0.0.1 to report acceptance inside the PostgreSQL container.
foreach ($line in (Select-String -Path 'test/support/postgres.ts' -Pattern "^  \| '(min_ela_[a-z0-9_]+)';?$")) {
  $testDatabase = $line.Matches[0].Groups[1].Value
  if ($testDatabase -eq 'min_ela_test') { continue }
  docker exec min-ela-test-postgres createdb -U min_ela_test $testDatabase
}
$env:OTP_TEST_REDIS_URL = 'redis://127.0.0.1:16379/15'
$env:STAFF_TEST_REDIS_PORT = '16379'
$env:STAFF_TEST_ADAPTER_DEPENDENCIES = '1'
$env:POSTGRES_TEST_PORT = '15432'
$env:POSTGRES_TEST_PASSWORD = 'local-test-only'
npm run test:integration
npm run test:e2e
docker stop min-ela-test-redis min-ela-test-postgres
```

With `POSTGRES_TEST_PORT` unset, Vitest skips the PostgreSQL cases and the database-backed HTTP suite. CI supplies the fresh databases and Redis. The database suite verifies that the test migration and entity lists match the source tree. The HTTP suite exercises the merged Nest application, checks all 69 default operations in the live OpenAPI document and Postman collection, and tests public access, address and quote ownership, quote rejection atomicity, Staff eligibility and the Admin MFA gates. It also checks IAM transaction and cleanup failures. It uses new Redis namespaces per run and removes only its own operation and OTP keys. HTTP rate keys expire on their own.

Run `npm run test:e2e -- test/e2e/staff-browser.e2e-spec.ts` with the same disposable settings and an empty `min_ela_staff_browser_http_test` database for the Staff browser ceremony. The test exercises first-Admin bootstrap and an Operations invitation, the real Nest authorization path, persisted provider work and Audit, and encrypted TOTP and session records. The fixture substitutes Auth0, SMTP and SMS transports and follows the browser cookie and redirect exchange through the loopback HTTP boundary.

The Customer Demo HTTP suite uses `min_ela_customer_demo_http_test`, disposable Redis and fixture Auth0 and OSRM responses. It uses persisted Catalog, Geography, Pricing, Orders, Quotes and Audit. The flow includes simulated assessment and resource confirmation.

Contact tests exercise disabled flags, signed claim parsing, password regression, Google and Apple phone changes, Google email authority and freshness, token and operation binding, conflicting and concurrent confirmations, transaction rollback, ambiguous commit handling and dependency failures. OTP integration uses real Redis and fake SMS. It checks purpose isolation, the 300-second challenge and the 600-second social proof limit and earlier token deadline. The tests exercise the reserved recovery OTP purpose at the service layer. Phone Recovery is a Post-MVP workflow.

## Evidence for End Transitional Mode

- **Project-owner acceptance.** The previous Customer IAM and Contact Management tests are accepted for continuing development, per the project owner's instruction. Historical raw run logs and live-provider evidence did not accompany that acceptance.
- **Evidence reviewed in this phase.** The repository's automated cases and outputs from the local reruns cover production configuration, signed JWT claim handling, the development/test compatibility path, and the registration and contact workflows. IAM HTTP cases use dedicated PostgreSQL and Redis instances with Auth0 and SMS test doubles. Signed JWT unit cases use locally generated RSA keys.
- **Local verification on 2026-12-02.** Vitest passed 386 unit, 63 E2E and 23 integration tests. Type checking, lint, the runtime build and smoke-script compilation passed. The compiled production entry point exited for each missing required customer Auth0 setting. With complete fixture settings, staff unset and recent authentication disabled, readiness returned 200 against the isolated services.
- **Pending tenant evidence.** Verify the deployed Action, exact client/connection pairing, ordinary password and Google/Apple access, renewal behavior, and recent password evidence in the intended tenant before enabling the capability or declaring production readiness. [Auth0 rollout guide](../README.md#contact-management-and-auth0-rollout)

## Evidence for Social Contact Step-up

The local run on 2026-12-02 passed 387 unit, 72 E2E and 26 integration tests. Type checking, lint, formatting, build and smoke-script compilation passed. The compiled production entry point rejected a missing connection namespace, social step-up without that namespace and Google email sync without social step-up. With both social flags off, the fixture returned readiness 200 and anonymous email OTP 401. The suite used isolated PostgreSQL and Redis and Auth0 and MsgPlus test doubles. [Live testing](#live-testing-social-contact-step-up)

## Manual smoke diagnostics

After `npm run test:smoke:build`, use the configured local environment when deliberately checking real services.

```powershell
node .tmp/smoke/test/smoke/redis-smoke-test.js
node .tmp/smoke/test/smoke/auth0-smoke-test.js "YOUR_AUTH0_USER_ID"
Get-Clipboard -Raw | node .tmp/smoke/test/smoke/jwt-smoke-test.js
```

Use stdin for a JWT to keep it out of command history. Do not commit credentials, provider responses, or tokens.

## Live testing Social Contact Step-up

1. Use a staging Auth0 Free tenant, staging application and dedicated Google, Apple and password identities. Use MsgPlus test numbers that the team controls and isolated PostgreSQL and Redis. Validate the existing Action's signed connection claim, client pairing, normal sign-in and renewal. Confirm `read:users` and keep both social flags off for the first pass.
2. Verify ordinary login and no-op sync with the flags off. Confirm sensitive social writes return 503. Enable `SOCIAL_CONTACT_STEP_UP_ENABLED` in staging. Change a phone for Google and for Apple. Verify MsgPlus delivery to both numbers and validate that missing the current code, swapping the token, or expiry stops the change. Verify the password path still requires actual recent password evidence.
3. For Google, use a test account that can change its primary Google Account email. Confirm a fresh Google sign-in propagates the changed address, `email_verified` and any required `idp_tenant_domain` to Auth0 under the same subject. Keep Google email sync disabled for tenants where these reads do not give reliable target evidence. [Google Account email changes](https://support.google.com/accounts/answer/19870?hl=en)
4. Enable `GOOGLE_EMAIL_SYNC_ENABLED` in staging after the profile check. Start email OTP and confirm with the same token, code and key. Check that the local email updates once, the audit and consumption commit once, and the same key replays. Also verify rejection when the address changes mid-flow, when email authority is missing and when attempting an Apple email update.
5. Capture dates, tenant configuration, HTTP statuses and sanitized audit evidence. Keep OTPs, access tokens, provider profiles and secrets out of the evidence. Run the operational checks before enabling either flag in the target deployment.
