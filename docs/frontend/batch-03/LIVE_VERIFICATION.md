# Consolidated integration verification plan

Run this plan after the owner authorizes isolated infrastructure and staging provider use. The current source keeps production release gates and worker scheduling closed.

## Preflight and resource ownership

- Use a disposable PostgreSQL instance bound to an explicit loopback port above 1024 and different from 5432. Use the runtime and migration roles provided for the test instance. The established fixture expects a login named `min_ela_test`, an empty approved database and a matching owner. Precreate the test databases enumerated by the `TestDatabase` union in [test/support/postgres.ts](../../../test/support/postgres.ts). Allow disposable test DDL and role creation only in that instance.
- Use dedicated loopback Redis on database 15. Each suite uses scoped keys. Run SMTP through a dedicated capture-only TLS fixture, a separate TLS port per tested mode, and example.test recipients. Use the actual staging Auth0, Cloudinary, private ClamAV and SMS configuration only in explicitly authorized verification stages. Obtain least-privilege runtime credentials through the approved secret store.
- Prepare an exact Staff Auth0 tenant, application, dedicated database connection, exact callback origin and separately scoped management client. Confirm the signed interactive password evidence, issuer, audience, nonce, client, connection and authentication time. Use a separately scoped Customer lifecycle management credential and verify Customer app scopes.
- Before rehearsing recovery, obtain approved operator credentials, separately trusted approval and executor issuers, an independent identity-reproof authority, protected stdin and a trust bundle containing only the approved RSA public keys and canonical operator allowlists. The production CLI source holds its own R0 and rehearsal checks. Use controlled operational composition during rehearsal.
- Confirm the integration environment is disposable before setting the test variables. Keep the password and provider values in environment/secret-store injection. The following commands show the exact entry points.

```powershell
node --version
npm --version
git --no-optional-locks status --short --branch
npm ls --depth=0
npm audit --json
./node_modules/.bin/tsc.cmd --noEmit --incremental false
npm run build
npm run test:smoke:build
npm test

$env:POSTGRES_TEST_PORT = '15432'
$env:OTP_TEST_REDIS_URL = 'redis://127.0.0.1:16379/15'
if (-not $env:POSTGRES_TEST_PASSWORD) { throw 'Provide the disposable fixture password through the approved secret store.' }
pg_isready -h 127.0.0.1 -p $env:POSTGRES_TEST_PORT -d min_ela_test -U min_ela_test
redis-cli -h 127.0.0.1 -p 16379 -n 15 PING
npm run test:integration -- test/integration/database/database.spec.ts test/integration/database/migration-upgrade.spec.ts
npm run test:integration -- test/integration/database/staff-iam.spec.ts test/integration/database/staff-iam-redis.spec.ts
npm run test:integration
npm run test:e2e
```

## Verification stages

| Stage                          | Acceptance evidence                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Schema and historical upgrades | Apply all 31 migrations to an empty fixture. Upgrade from both historical merge parents. Exercise M01/M02 Audit staging and M05/M06 File staging through their separate writer and legacy-data checks. Record 21 application tables, 236 columns, 27 FKs, five fixed roles, 158 permissions and 196 grants from the migrated fixture.                                                                                                   |
| Runtime Audit                  | Use the actual deployed runtime, migrator and maintenance privilege separation in the fixture. Verify permitted inserts, rejection of raw disclosures, denial of Audit updates/deletes by the runtime user, safe historical projections and rollback on Audit insert failure.                                                                                                                                                           |
| PostgreSQL and Redis ordering  | Verify advisory lock `(1296387137, 1)`, sorted lock waits, no loss of the last eligible Admin on concurrent elective changes, bounded retries and no stale lease finalization. Race role and warehouse changes with eligibility withdrawal, activation and reactivation. Run duplicate proof and Redis browser rotation cases, and reconcile ambiguous commits through durable receipts.                                                |
| SMTP and ClamAV                | Capture both Staff templates over required TLS and authenticated SMTP. Confirm bad certificate, bad login, downgrade and timeout paths. Exercise generation-bound invitations and independent email proof. Run ClamAV policy freshness, clean/failed scan and private TCP tests. Use protected Cloudinary originals with revision read-back, verify no overwrite or reuse, and keep untrusted originals from publication.               |
| Auth0 and SMS                  | Capture signed, tenant-specific password claim evidence without tokens in the report. Verify wrong tenant/client/connection, ordinary Customer SDK code and renewal, Staff callback replay, contact proof, SMTP acceptance versus email ownership, controlled SMS delivery, and verified provider eligibility losses.                                                                                                                   |
| Staff sessions                 | Rehearse initial bootstrap, exact contact proof, enrollment, activation, fresh interactive login, TOTP replay denial, factor owner/generation, idle/absolute/assurance expiry, continuation, logout and cross-credential rejection.                                                                                                                                                                                                     |
| Lifecycle                      | Verify Customer denial immediately after local suspension or deactivation, including old access and refresh lineages, registration, address and contact entry paths. Verify Staff denial, session revocation, provider failure and conflict projections, and Staff-only reactivation after read-back. Race deactivation against the captured unblock response and require continued local denial.                                       |
| Recovery                       | Rehearse independent approval and execution. Reject same actor, wrong subject/generation, stale/expired reproof and duplicate consumption. Validate permanent receipt, separately attributed Audit facts, persistent hold after expiry, current-marker reenrollment, suspended recovery through current provider convergence and fresh subsequent authentication. Exercise an approved contingency if no Admin identity is recoverable. |
| Full target HTTP and frontend  | Start the controlled composition and verify all 90 operations and 91 Postman entries from the actual frontend origin. Exercise every route against allowed and denied roles, schemas, idempotency, CSRF, trusted links, and error shapes. Compare the generated artifacts with the distributed target files when supplied. Verify the default deployment still exposes 53 routes and its Staff gates deny business access.              |

## Evidence and cleanup

Record fixture identities by their dedicated namespace, versions, migration IDs, actor roles, sanitized request IDs, returned codes and observed transitions. Avoid storing authorization tokens, provider traces, contact proof codes or signed links. Stop only the disposable test processes. Delete or revoke only resources created in the tested namespaces, including staging Auth0 users and grants, private Cloudinary files and SMTP captures. Clean the per-run Redis keys, drop only the verified disposable test databases or retire the disposable instance, revoke temporary credentials, and leave production release gates closed.
