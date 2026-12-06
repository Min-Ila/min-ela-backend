# Audit remediation continuation ledger

Working ledger for resuming the interrupted remediation. [audit-remediation.md](audit-remediation.md) is the Codex report. This file records independent re-verification and the remaining work. Update it after every phase.

## Phase 00 — Recovered state (2026-12-06)

- Branch `develop`, HEAD `36cf5fedaab2a1acb0e1d53ef87f8ecfc44a0fb6` (the audited commit). There are no stashes and no local commits.
- All Codex work is uncommitted: 116 modified tracked files (+2,385/−1,384, of which 57 are formatting only) and 11 untracked files. Nothing is staged.
- `origin/develop` is at `e2d3e73` (fetched 2026-12-06 14:50). It is 5 commits ahead and adds only `tools/frontend-local/**` (11 files) and one `package.json` script. Those files don't overlap with local changes. `git merge-tree --write-tree HEAD origin/develop` reports no conflicts.
- `e2d3e73` is the merge of PR #21 (`feature/local-frontend-integration`). Merging `origin/develop` under DEC-03 brings that content in as an existing team change.
- Leftover Codex containers: `minila-audit-{pg,final-pg,verify-pg,check-pg,tls-pg,redis,tls-redis}-36cf`. Developer infrastructure, which must not be touched: `min-ela-redis`, `min-ila-osrm`, the native PostgreSQL service and the exited `min-ela-geography-*` containers.

### Independent re-verification of the inherited Codex state

Fresh disposable services: `minila-cc-pg` (127.0.0.1:25532) and `minila-cc-redis` (127.0.0.1:26479).

| Check | Result |
| --- | --- |
| `tsc --noEmit` | 0 errors |
| Prettier check (`project/src/**/*.ts`, `test/**/*.ts`) | pass |
| `npm run lint` | 0 errors, 156 warnings |
| Unit (`vitest run`) | 2,256 passed / 108 files |
| Integration | 218 passed, 8 skipped (1 Staff SMTP loopback TLS, 7 private ClamAV opt-ins) / 17 files |
| HTTP/E2E | 140 passed / 9 files, including the controlled-clock Staff expiry case |

### Classification

| ID | Status | Notes |
| --- | --- | --- |
| AUTH-01 | COMPLETE_AND_VERIFIED | Strict single authority, port 443 normalized, IP and label validation preserved, nondefault ports exact. |
| AUTH-02 | COMPLETE_AND_VERIFIED | Context-only recovery. Compare-and-delete of stale state. Redis errors are 503 with no cookie. The controlled clock mocks `staffDatabaseTime` once at `row.expiresAt`; no constraint or assertion was weakened. |
| DB-01 | COMPLETE_AND_VERIFIED (automated) | `prepare-file-evidence` stages M05, quarantines, audits and applies M06 in one transaction. Re-run the CLI rehearsal in the final regression. |
| DB-02 | IMPLEMENTED_BUT_UNVERIFIED (plan) | Index and migration are present and integration passes. The query plan must be re-measured. `down()` throws; make it reversible. |
| OPS-01 | PARTIALLY_IMPLEMENTED | Schema-aware but binary. Add operator-visible reason classification (empty, behind, incompatible, unavailable, timeout) with a generic public 503. |
| ORD-01 | NOT_STARTED | Was BLOCKED. Approved by DEC-01. |
| SCH-01 | COMPLETE_AND_VERIFIED | Shared `isFutureBookableWindow`. |
| API-01 | COMPLETE_AND_VERIFIED | Six codes allowlisted with fixed 503 messages. |
| API-02 | IMPLEMENTED_BUT_UNVERIFIED | Regenerate after ORD-01 adds an operation. |
| ARC-01 | COMPLETE_AND_VERIFIED | `revalidateStaffGrant` keeps the lock order: grant lock, then session revalidation. |
| CFG-01 | PARTIALLY_IMPLEMENTED | Matches DEC-02, except that `validateDatabaseEnv` (migration CLI) does not reject `NODE_TLS_REJECT_UNAUTHORIZED=0`. |
| REL-01 | COMPLETE_AND_VERIFIED | Re-verify in the final regression. |
| DEMO-SQL (2) | COMPLETE_AND_VERIFIED | Unquoted mixed-case alias adjacent to JSON operators in two `Raw()` filters. No other instance in `src`. |

## Git checkpoint (DEC-03)

The owner created `fix/backend-audit-remediation`, committed the checkpoint `39b2811` and merged `origin/develop` (`e2d3e73`, PR #21) as `935c6ad`. Verified after the merge: `tools/frontend-local/**` and the `start:frontend-local` script are unchanged from upstream, and `node --test tools/frontend-local/config.test.mjs` passes 4 of 4. Everything below is uncommitted on top of `935c6ad`.

## Phase completion after the checkpoint (2026-12-06)

| ID | Final status | Evidence |
| --- | --- | --- |
| AUTH-01 | COMPLETE_AND_VERIFIED | Unit and E2E. The upstream launcher uses the exact `https://127.0.0.1:<port>` portal origin. The Staff smoke passed against the disposable launcher. |
| AUTH-02 | COMPLETE_AND_VERIFIED | Unit and E2E (controlled clock). |
| DB-01 | COMPLETE_AND_VERIFIED | Integration fixtures, plus a compiled CLI rehearsal on a disposable 22-migration baseline. Without `--apply` the CLI refuses. With `--apply`, one legacy READY file moved to PENDING with a `FILE_RECONCILIATION_REVIEW` audit. A rerun reported `alreadyEnforced: true`. The preparation stage recorded M05 (`ExpandFileEvidence`) and M06 (`EnforceTrustedFileEvidence`), and `migration:run` applied the remaining 13, so 22 + 2 + 13 = 37/37 were recorded. `schema:log` reports zero drift. |
| DB-02 | COMPLETE_AND_VERIFIED | `down()` drops `idx_idempotency_expiration` (new, unreleased migration). Integration and CLI revert and reapply pass. Plan on 250,000 rows: Seq Scan + Sort 62.4 ms without the index, Index Scan 0.80 ms with it. Cleanup cutoff verified in the final corrections below. |
| OPS-01 | COMPLETE_AND_VERIFIED | Read-only probe (`SET TRANSACTION READ ONLY`, 750 ms statement timeout) classifies CURRENT, EMPTY, BEHIND, INCOMPATIBLE, UNAVAILABLE and TIMEOUT. The reason is logged once per change; the public response stays generic `503 NOT_READY`. Unit and disposable PostgreSQL tests cover every state. |
| ORD-01 | COMPLETE_AND_VERIFIED | `POST /v1/orders/{orderId}/recover-for-rescheduling` (DEC-01). Unit (35 tests), audit round-trip and HTTP E2E for transport and consultation orders: concurrency, idempotent replay, ownership, stale version, competing draft, quote history preserved, re-quote and acceptance. |
| SCH-01 | COMPLETE_AND_VERIFIED | Draft validation aligned in the final corrections below. |
| API-01 | COMPLETE_AND_VERIFIED | Unchanged since Phase 00. |
| API-02 | COMPLETE_AND_VERIFIED | All OpenAPI, Swagger and Postman artifacts regenerated. Operations: default 70, Customer Demo runtime 74, customer handoff 44, controlled Staff 107, Batch 03 target 107, combined local target 111. Each is one more than the audited commit (the recovery route). Contract tests pass. The launcher serves the recovery route in `/docs-json`. |
| ARC-01 | COMPLETE_AND_VERIFIED | Unchanged since Phase 00. |
| CFG-01 | COMPLETE_AND_VERIFIED | `validateDatabaseEnv` rejects any `NODE_TLS_REJECT_UNAUTHORIZED` other than unset or `1`. The CLI exits 1 for `0` in development, test and production, and for plaintext to a remote host in production. Loopback plaintext is accepted. |
| REL-01 | COMPLETE_AND_VERIFIED | Release-gate suites pass. No gate was opened. |
| DEMO-SQL (2) | COMPLETE_AND_VERIFIED | Customer Demo E2E passes. |

### Final regression (disposable services only)

| Check | Phase 00 | Final |
| --- | --- | --- |
| `tsc --noEmit` | 0 errors | 0 errors |
| Prettier | pass | pass |
| Lint | 0 errors, 156 warnings | 0 errors, 156 warnings (100 `no-misused-spread`, 56 `unbound-method`, all pre-existing and mostly in tests) |
| `npm run build`, `npm run test:smoke:build` | pass | pass |
| Unit | 2,256 / 108 files | 2,297 / 109 files. Coverage: 77.23% lines, 70.28% branches |
| Integration | 218 passed, 8 skipped | 220 passed, 8 skipped (1 Staff SMTP loopback TLS, 7 private ClamAV opt-ins) |
| HTTP/E2E | 140 | 142 |
| Migrations | 36 | 37, unique timestamps. Fresh `migration:run` 37/37, `schema:log` zero drift |
| Schema (excluding the ledger table) | 31 tables, 356 columns, 53 FKs, 116 indexes | 31, 356, 53, 117 |
| Redis smoke | not run | pass (disposable Redis, keys removed) |
| OSRM | not run | read-only route request on the developer OSRM returned `Ok` |
| Frontend-local launcher | not run | Started on disposable PostgreSQL and Redis. Live and ready 200, the served controlled spec has 93 paths (107 operations) including recovery, anonymous recovery is 401, and the Staff smoke (`--provision`) passed. |

### Staff 502 incident

Reproduced with a minimal HTTPS proxy on the portal port. The proxy verifies upstream TLS, but without the backend certificate as a trust anchor it returns `502` (`DEPTH_ZERO_SELF_SIGNED_CERT`). With the CA agent from `tools/frontend-local/vite-https.example.mjs` the same hop returns 200. The fix belongs in the frontend proxy configuration; verification stays enabled. Not yet confirmed in the frontend repository.

### Residual observations

- ~~Draft rules reject `start < now`, while booking requires `start > now`.~~ Resolved in the final corrections.
- ~~DB-02: the cleanup query compares `expires_at` with `clock_timestamp()`.~~ Stale: the checkpoint `39b2811` already used `statement_timestamp()` in the cleanup query. The final corrections verify it.
- Migration 32 is deliberately irreversible ("Retain durable state during containment"). Rollback past it requires restoring a backup.

## Final corrections (2026-12-06)

These are the two approved corrections. Both are uncommitted on top of `935c6ad`, on `fix/backend-audit-remediation`. Nothing was staged, committed or pushed.

### SCH-01: shared appointment eligibility

- `project/src/orders/validators/draft-rules.ts`: `past()` now returns `!isFutureBookableWindow(window, now)` instead of `startAt < now`, for both PATCH validation and completion checks. Draft validation, Scheduling (`demo-availability-windows.ts`), Booking (`demo-booking-resources.ts`) and Order Recovery (`OrdersService.lockQuotedOrderForRecovery`) now share `now < startAt < endAt`. Recovery is eligible when any saved window fails that rule. The issue code (`WINDOW_IN_PAST`) and HTTP mapping are unchanged. The DTO already rejected `endAt <= startAt` structurally.
- Tests. The new `project/src/common/time/bookable-window.spec.ts` (8 cases) runs one fixture through the utility, Draft (patch and completion), Scheduling and Booking at −1 ms, 0 and +1 ms from start, with `endAt` equal to or 1 ms before `startAt`, with a 1 ms window, with unparseable input and with offset independence. `draft-rules.spec.ts` gains 3 boundary cases. The existing Recovery (−1/0/+1 ms) and Scheduling (−1/0/+1 ms) cases still pass. With the old Draft rule restored, 4 of the new cases fail: the at-start case in both specs and the two end ≤ start cases.
- `project/src/orders/validators/README.md` no longer says a window starting exactly at now is accepted. Acceptance reads Draft requirements before Booking confirms, so `API_ERROR_CODES.md` and `FRONTEND_ORDERS_HANDOFF.md` now say: `422 WINDOW_IN_PAST` from the exact start instant onward, and `409 BOOKING_WINDOW_UNAVAILABLE` only if the start passes during acceptance.

### DB-02: statement-stable cleanup cutoff

- Only `cleanupExpiredRequests` uses `statement_timestamp()`. That change was already in `39b2811`, so it needed no code edit in this pass. Admission (`begin`, including takeover of an expired key), replay lookup (`findCompletedRequest`), completion stamps and internal receipts keep `clock_timestamp()`. Because `statement_timestamp() <= clock_timestamp()`, cleanup only removes rows that every reader already treats as expired.
- Four new integration cases in `test/integration/database/database.spec.ts` (`expired request cleanup (DB-02)`):
  - The guard asserts the cleanup SQL uses `statement_timestamp()` with `SKIP LOCKED`, while `begin` and `findCompletedRequest` keep `clock_timestamp()`.
  - Sparse, with 100,000 live and 9 expired rows (rolled back): `EXPLAIN ANALYZE` shows an `Index Scan` on `idx_idempotency_expiration` with `Index Cond: (expires_at <= statement_timestamp())`, no Sort and no Seq Scan. The 9 eligible rows are matched and no row outside the expired range is visited.
  - Dense, with 100,000 rows, 60% expired-eligible and 20% expired `internal.staff.login` (rolled back): a full batch of 100 with at most 50 filtered rows and no Sort. A full drain removes exactly 60,000 and keeps all 20,000 internal and 20,000 live rows.
  - Concurrency (committed, then removed): six workers with batch 97 drain 2,200 eligible rows while one row is locked, deleting exactly 2,199. After unlock, one more is removed. All 300 live rows, 100 expired IN_PROGRESS non-upload rows and 400 expired internal receipts survive: `internal.staff.login`, `internal.staff.recovery`, and `internal.otp.registration.consume` and `internal.staff.activation` under `auth0:` and `user:` actor keys.
- Mutation check: with `clock_timestamp()` restored in the cleanup query, the guard, sparse and dense cases fail and the concurrency case passes. Semantics are equivalent apart from the plan.
- Benchmark on the disposable PostgreSQL 18.7, 250,000 rows, 5 runs, median:

| Distribution | Cutoff | Scan | Rows removed by filter | Index buffers | Median |
| --- | --- | --- | ---: | ---: | ---: |
| Sparse, 9 expired | `statement_timestamp()` | Index Cond | 0 | 4 | 1.433 ms |
| Sparse, 9 expired | `clock_timestamp()` | Filter | 249,991 | 6,791 | 38.495 ms |
| Dense, 50,000 expired (10,000 internal) | `statement_timestamp()` | Index Cond | 24 | 18 | 3.750 ms |
| Dense, 50,000 expired (10,000 internal) | `clock_timestamp()` | Filter | 24 | 18 | 3.740 ms |

### Final verification (fresh disposable PostgreSQL 18.7 `minila-cc2-pg` and Redis 7.4 `minila-cc2-redis`; all 26 test databases recreated before each suite)

| Check | Result |
| --- | --- |
| Targeted unit (time, validators, scheduling, booking, orders service) | 102 passed / 8 files |
| Targeted integration (`DB-02`) | 4 passed |
| `tsc --noEmit` | 0 errors |
| Prettier (`project/src/**/*.ts`, `test/**/*.ts`) | pass |
| Lint | 0 errors, 156 warnings. The same diagnostics as before; 4 `orders.service.ts` locations shifted by ORD-01 were corrected in the report |
| `npm run build`, `npm run test:smoke:build` | pass |
| Unit with coverage | 2,308 passed / 110 files. Statements 76.18%, branches 70.28%, functions 75.04%, lines 77.23% |
| Integration | 224 passed, 8 skipped / 17 files (16 passed, 1 skipped). Skipped: 1 Staff SMTP loopback TLS (`STAFF_TEST_SMTP_PORT` unset), 7 owner-approved private ClamAV |
| HTTP/E2E | 142 passed / 9 files, 0 skipped |
| Total passed | 2,674 |
| Migrations | 37 files, 37 unique timestamps. Fresh `migration:run` 37/37, `schema:log` zero drift, DB-02 revert and reapply pass |
| Schema (excluding the ledger table) | 31 tables, 356 columns, 53 FKs, 117 indexes |
| Source method and path declarations | 111 (110 at the audited commit), 0 duplicates |
| Redis smoke, OSRM, frontend-local launcher | Not rerun: no Redis, routing or launcher code changed in this pass. Earlier results stand |

### Remaining blockers for owner merge review

None in code. Carried-forward external conditions, unchanged: the Staff 502 fix belongs in the frontend proxy, and configured Auth0, MsgPlus, Cloudinary, SMTP and private-scanner checks, production TLS topology, Finance pricing policy and the operational recovery rehearsal are outstanding. Measure the DB-02 index build on a copy of the destination database before scheduling it.

### Cleanup

The Codex containers `minila-audit-*-36cf` and this session's `minila-cc-pg` and `minila-cc-redis` were removed at the end. The final-corrections containers `minila-cc2-pg` and `minila-cc2-redis` were started with `--rm` and stopped at the end. Developer infrastructure (`min-ela-redis`, `min-ila-osrm`, native PostgreSQL, the exited `min-ela-geography-*` containers) was not touched.
