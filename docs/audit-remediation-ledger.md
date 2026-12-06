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
| Prettier check (`src/**/*.ts`, `test/**/*.ts`) | pass |
| `npm run lint` | 0 errors, 156 warnings |
| Unit (`vitest run`) | 2,256 passed / 108 files |
| Integration | 218 passed, 8 skipped (external providers) / 17 files |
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

## Git checkpoint (DEC-03): owner action required

Waiting for the owner to create `fix/backend-audit-remediation`, commit the checkpoint and merge `origin/develop`.

## Next steps after the checkpoint

1. Recheck branch, HEAD, diff and migration ledger.
2. ORD-01 implementation (see the design in the session report).
3. CFG-01 CLI guard, OPS-01 reasons, DB-02 reversible down and plan measurement.
4. Contracts regeneration, docs, final regression and the remaining readiness report items.
