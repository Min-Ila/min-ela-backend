# Geography Audit Validation Report

> Historical verification record. Relative links point to the current repository where applicable. Paths to local evidence describe the original run.

**READY FOR MERGE REVIEW** (2026-12-02)

All four administrative Geography mutations commit with their central audit records and now require a server-generated UUID v4 before invoking the write service. The final regression run passed 801 tests across 42 files, preserving all 785 tests from the independent review baseline and adding 16 request ID cases. The compiled TypeORM schema check returned zero changes on the fresh database and both upgrade paths. Production Geography administration remains gated by Staff IAM and trusted Admin MFA.

## Initial findings

- The repository was on `feature/geography-osrm` at `3546b6d`. The tracked working tree was clean. `docs/OSRM_VALIDATION_REPORT.md` and `osrm-smoke.mjs` were already untracked.
- `AuditModule` exported the existing `AuditService`. `AuditLogEntity` and migration `1796071285073-CreateAuditLogs` both defined nullable `before_value` and `after_value` JSONB columns. `AuditService.append` already required an active transaction and accepted `afterValue`. Its production callers were Customer provisioning, Users profile updates and Contact updates.
- Catalog and Files had their own audit and MFA integration points. Geography already used a transaction and ordered area locks for bulk assignment. Governorate and delivery-zone services used their injected repositories for writes, and the Geography guard rejected all writes after MFA because central Geography auditing was unavailable.
- `configureApp` generates `X-Request-Id` on the response. `GeographyAccessService.requireAdmin` resolves the authenticated subject to a local account and returns its UUID after checking role and scope. The merge validation report recorded 775 passing tests. The IAM decision register scoped the current IAM implementation to customers.

## Implemented changes and audit contracts

`AuditService.append` now accepts an optional `beforeValue`. The transaction requirement and the `USER` actor type continue to apply. Callers that omit the field still store a null before snapshot. Geography imports the existing module and supplies the authorized local UUID and the response's server-generated request ID. All four writes use a shared helper to require a single UUID v4 from the response header that `configureApp` sets with `randomUUID()`. Missing or invalid context returns the existing sanitized `500 INTERNAL_SERVER_ERROR` before the write service is called. The helper reads the response header exclusively, and the HTTP suite verifies that a client-supplied UUID never reaches the audit log. The audit service retains its existing database timestamp convention.

| Existing endpoint | Action | Entity type and ID | Before snapshot | After snapshot |
|---|---|---|---|---|
| `PATCH /v1/admin/governorates/{id}/status` | `GOVERNORATE_STATUS_CHANGED` | `governorate`, ID as a decimal string | `{ isActive }` | `{ isActive }` |
| `POST /v1/admin/delivery-zones` | `DELIVERY_ZONE_CREATED` | `delivery_zone`, ID as a decimal string | SQL `NULL` | `{ name, isServiceable }`, with `isServiceable` initially `false` |
| `PATCH /v1/admin/delivery-zones/{id}/status` | `DELIVERY_ZONE_STATUS_CHANGED` | `delivery_zone`, ID as a decimal string | `{ isServiceable }` | `{ isServiceable }` |
| `PATCH /v1/admin/areas/delivery-zone` | `AREA_DELIVERY_ZONE_ASSIGNMENT_CHANGED` | `area`, full bigint ID as a decimal string | `{ deliveryZoneId }` | `{ deliveryZoneId }`, with JSON `null` on unassignment |

Each changed area gets one audit row. Rows from the same request share the request ID. The snapshots use the fields listed above and exclude tokens, credentials, customer addresses, contact data, and coordinates. The server supplies the actor and request metadata.

## Transactions, concurrency and rollback

- Each write uses one TypeORM transaction. The service obtains write repositories from its transaction manager and passes that same manager to `AuditService.append`. Audit errors propagate to the transaction boundary. Missing records, rejected inputs, duplicate zone names and no-op updates produce no audit rows. Duplicate names continue to return `409 DELIVERY_ZONE_NAME_ALREADY_EXISTS`.
- Status updates lock the targeted row before comparing or capturing its previous value. Competing requests setting the same state create one audit row. Bulk assignments lock all requested areas in ascending PostgreSQL bigint ID order, regardless of input order, then validate that all areas exist and update only changed rows. PostgreSQL's foreign key enforces the target-zone reference. Coverage continues to use the governorate and zone status when the response is read.
- Isolated PostgreSQL tests injected an exception after a real audit insert for each operation. All mutations and audit inserts rolled back, including both area changes and both inserted audit rows when bulk append failed on the second row. A separate test verified that a database constraint rejection left no audit row. A concurrent bulk test with opposing input order and different zones verified that the second writer's before snapshot matched the first writer's committed after snapshot for both areas.

## Authorization and API behavior

The four operations still pass the global default-deny `AccessGuard`, eligible Staff application and connection checks, active local account validation, route-specific `ALL` grants, the `ADMIN` check, trusted MFA verification and `GeographyAccessService`. The production JWT verifier supplies no Admin MFA attestation. Test-only identities returned by the E2E verifier exercised the authorized paths and demonstrated that actor, request, role and MFA values in client input cannot supply trusted context.

The temporary Geography write prohibition was removed after the first isolated PostgreSQL audit run passed. The HTTP contract still returns `401` for unauthenticated requests and `403` for insufficient authorization or missing trusted MFA. A failed audit append returns the existing sanitized `500 INTERNAL_SERVER_ERROR` response with `X-Request-Id`. The live Swagger and checked-in OpenAPI matched in E2E, and Postman continued to cover all 45 operations.

The regression run exercised public Geography reads, location resolution and its rate limits, customer address ownership, and Customer IAM. The same suite exercised the Catalog and Files Admin MFA gates. Staff onboarding and production Admin MFA verification remain deferred dependencies for operational access.

## Validation results

| Suite | Independent review files / passes | Final files / passes | Failed | Skipped | Todo |
|---|---:|---:|---:|---:|---:|
| Unit | 35 / 656 | 35 / 672 | 0 | 0 | 0 |
| Integration | 5 / 49 | 5 / 49 | 0 | 0 | 0 |
| E2E | 2 / 80 | 2 / 80 | 0 | 0 | 0 |
| **Total** | **42 / 785** | **42 / 801** | **0** | **0** | **0** |

The final Vitest JSON reports match every baseline case by file, full test name and occurrence count. The 16 new unit cases cover missing, malformed, numeric and multi-valued response header values across the four administrative writes. Existing unit cases check that each service receives a valid request ID, and the existing E2E cases verify server-generated IDs and reject injected audit context. `test/warehouses.e2e-spec.ts` remains part of integration discovery and is counted once. The repository's three npm test commands ran with explicit worker limits and JSON reporting. PostgreSQL 18 and Redis 7.4 ran in dedicated loopback test containers.

| Check | Observed result |
|---|---|
| TypeScript | `npx --no-install tsc --noEmit --incremental false` passed. |
| Lint | `npm run lint` passed with the 43 baseline warnings and zero errors. |
| Build | `npm run build` and `npm run test:smoke:build` passed. The prior `.tmp/smoke/` directory was moved aside before building into an absent output path. The smoke build copied `areas.geojson` automatically, and its SHA-256 matched the source and the Nest build copy. |
| PostgreSQL schema | All 18 existing migrations passed on the fresh test database. Both merge-parent upgrade paths passed. The compiled TypeORM `schema:log` returned zero changes on all three databases. The existing pg concurrent-query deprecation warning appeared during validation. |
| Redis smoke | `node .tmp/smoke/test/smoke/redis-smoke-test.js` passed from the clean smoke output against isolated Redis and PostgreSQL. It verified application startup, connection, reads and writes, TTL, counters, conditional writes and deletion of its own test keys. |
| Real OSRM smoke | The existing `osrm-smoke.mjs` passed all four scenarios using the running loopback OSRM container. The Damascus route returned 4321.6 m and 362.3 s. The invalid-coordinate, no-segment and connection-refused cases returned their expected business errors. |
| Auth0 Management and JWT live smoke | Compiled with the smoke build. Live execution requires a designated test tenant user ID and a fresh test access token. These inputs were unavailable. The Auth0 and JWT automated tests ran in the full suites. |

Final local evidence includes the unit tests (`.tmp/geography-audit-final-review/unit.json`, historical local output), integration tests (`.tmp/geography-audit-final-review/integration.json`, historical local output), E2E tests (`.tmp/geography-audit-final-review/e2e.json`, historical local output), Redis smoke (`.tmp/geography-audit-final-review/redis-smoke.log`, historical local output) and real OSRM smoke (`.tmp/geography-audit-final-review/osrm.log`, historical local output).

## Database impact and files

The implementation reuses `audit_logs` and its existing actor foreign key and snapshot columns. Database impact is additional audit rows from successful Geography changes. The entity, migration set and schema remain at the baseline. CI now provisions an extra isolated test database for the audit suite.

| Change | Files |
|---|---|
| Central audit contract | `project/src/audit/audit.service.ts` |
| Geography module | `project/src/geography/geography.module.ts` |
| Transactional mutations | `project/src/geography/services/governorates.service.ts`, `project/src/geography/services/delivery-zones.service.ts`, `project/src/geography/services/areas.service.ts` |
| Controller context and write gate | `project/src/geography/controllers/admin-governorates.controller.ts`, `project/src/geography/controllers/delivery-zones.controller.ts`, `project/src/geography/controllers/admin-areas.controller.ts`, `project/src/geography/controllers/geography-admin.guard.ts` |
| Server request ID validation | `project/src/common/require-server-request-id.ts` |
| Unit tests | `project/src/geography/services/governorates.service.spec.ts`, `project/src/geography/services/delivery-zones.service.spec.ts`, `project/src/geography/services/areas.service.spec.ts`, `project/src/geography/controllers/geography-controllers-access.spec.ts` |
| Integration and E2E | Added `test/integration/geography/geography-audit.spec.ts`. Updated `test/e2e/customer-iam.e2e-spec.ts`, `test/support/postgres.ts`, `.github/workflows/ci.yml` and `test/README.md`. |
| Reproducible smoke build | `package.json`, `test/smoke/copy-assets.mjs`, `test/README.md` |
| API and access documentation | `README.md`, `AUTH_FLOW.md`, `FRONTEND_INTEGRATION.md`, `API_ERROR_CODES.md`, `openapi.json`, `postman_collection.json` |
| Validation handoff | Added `GEOGRAPHY_AUDIT_VALIDATION_REPORT.md`. |

The OSRM smoke script and earlier OSRM report matched their initial SHA-256 hashes. The existing OSRM and Redis containers, developer database and `.env` were preserved. Git remained on `feature/geography-osrm` with an empty staged diff.

## Remaining limitations

Production enablement depends on Staff IAM provisioning and a trusted server-side Admin MFA verifier. Authorized write evidence comes from the isolated PostgreSQL integration suite and the trusted test verifier at the HTTP boundary. Live Auth0 diagnostics and hosted CI were outside the completed local run.

**Recommended commit message**

```text
feat(geography): audit admin writes in their database transactions
```
