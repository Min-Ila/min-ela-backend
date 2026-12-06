# Min-Ila | Continuous Integration and Controlled Deployment

The existing [GitHub Actions workflow](.github/workflows/ci.yml) runs on pushes to `develop` and `main`, and on pull requests targeting either branch. It uses Ubuntu, read-only repository permissions, checkout without persisted credentials, and Node 24 from [.nvmrc](.nvmrc). The manifest requires Node 24.15 or later within major version 24.

## Checks and fixtures

| Stage | What runs |
| --- | --- |
| Install | `npm ci` at the repository root using the committed lockfile and npm cache |
| Static and unit checks | `tsc --noEmit`, type-aware lint, and `npm test`, including saved-contract checks |
| Disposable services | PostgreSQL 18 on loopback port 15432 and Redis 7.4 on loopback port 16379, with service health checks |
| Isolated databases | The workflow reads the allowlisted fixture names from [test/support/postgres.ts](test/support/postgres.ts) and provisions them in its PostgreSQL container |
| HTTP and integration | E2E runs first, followed by integration with its database and Redis fixtures. The PostgreSQL test guard rejects unsafe targets. The documented credentials are disposable fixture values |
| Build | `npm run build` emits `dist/` and `npm run test:smoke:build` compiles diagnostics and copies the Geography asset |

Each command must succeed for the checks job to pass. Use the failing step's logs to diagnose a check and rerun it after correction. The workflow compiles smoke diagnostics. It has no coverage-report upload, build-artifact publication, live-provider smoke, or automatic production deployment stage. Coverage can be collected separately with `npm run test:cov`.

The root workflow remains compatible with `project/src/` because it delegates source discovery and compilation to the root npm scripts and configs. [TESTING.md](TESTING.md) records the historical PR #22 suite and coverage evidence and the post-refactoring local checks. A GitHub Actions run on the final refactored revision has not been verified. When it runs, record the workflow run, commit and suite results, including any fixture-dependent skips.

## Controlled deployment

No deployment host, container registry credentials, target database or approved production topology was provided. The workflow builds and verifies the application. Production deployment is a separate operator procedure. Deployment requires a separate, explicitly authorized job or operator runbook with protected environment approvals and secret injection. This is a documented delivery process, not a claimed production release.

For a selected, reviewed candidate:

1. Verify the commit, passing pipeline, artifact integrity, Node runtime compatibility and dependency lock. Build/package a deployment unit with production dependencies (`npm ci --omit=dev` for a runtime package) and the runtime artifacts. Migration tooling uses dev dependencies, so execute migration commands from an appropriately provisioned release/maintenance workspace, not a runtime-only package.
2. Configure the target environment using the [environment example](.env.example); supply real credentials via approved secret storage, not repository variables visible to untrusted merge requests. Configure verified TLS for remote PostgreSQL/Redis/OSRM, exact trusted proxies and allowed origins. Keep release flags closed unless approved.
3. Verify the destination and take a tested backup. Inspect `npm run migration:show` before starting the candidate. Stop if the ledger is unreadable. Apply pending migrations only with explicit operator approval after verifying the backup. For a fresh database or compatible schema with M06 recorded, apply the pending migrations; for a pre-M06 historical baseline, use the [File evidence rollout](docs/file-evidence-rollout.md) with paused writers and `node dist/database/prepare-file-evidence.cli.js --apply` at the documented 22/23-migration checkpoint before ordinary pending migration execution. Earlier baselines need the approved staged upgrade path.
4. Measure the new index creation on a restored copy, schedule the write-blocking index build appropriately, verify the final ledger and run `npx --no-install typeorm-ts-node-esm schema:log -d project/src/database/data-source.ts` to check for drift. Do not enable TypeORM synchronize or auto-migration through the readiness endpoint.
5. Seed intentionally required reference data for a fresh installation under an approved policy. The compiled Catalog seed entry point is `node dist/database/seeds/seed.js`. Do not reseed existing production data indiscriminately. Start with `npm run start:prod` using the compiled build; keep Swagger disabled in production. Check `/v1/health/live`, `/v1/health/ready`, and controlled non-destructive smoke tests.
6. Monitor logs, dependency health and rollback criteria. If readiness fails, review the logs before restoring the previous application build. Restore that build only if it is compatible with the applied schema. Application rollback leaves the migration ledger and schema in place. Some historical migrations are irreversible and require a tested database restore for schema rollback. Do not weaken File evidence, TLS or authorization to recover availability.

Before enabling production capabilities, independently verify real Auth0, MsgPlus, Cloudinary, SMTP and scanner behavior, frontend TLS proxy configuration, Finance pricing approval and recovery rehearsal. The demo flow remains nonproduction. CI success is necessary evidence for release review, not authorization to open gates.
