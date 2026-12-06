# Continuous Integration and Deployment

The [Backend CI workflow](../.github/workflows/ci.yml) runs on pushes to `develop` or `main` and on pull requests targeting either branch. Its single job, `checks`, runs on `ubuntu-latest` with read-only repository contents permission. It starts PostgreSQL 18 and Redis 7.4 service containers with health checks.

## CI stages

| Stage | What runs |
| --- | --- |
| Setup | Check out the repository, select Node 24 from [`.nvmrc`](../.nvmrc), enable npm caching, and install locked dependencies with `npm ci`. |
| Static checks and unit tests | Run `npx --no-install tsc --noEmit`, `npm run lint`, and `npm test`. The [unit configuration](../vitest.config.ts) discovers specs in `test/unit/` and `project/src/`. |
| Database provisioning | Create five additional isolated PostgreSQL databases for Customer IAM, Geography auditing, warehouse persistence, and the two migration upgrade paths. |
| HTTP end-to-end tests | Run `npm run test:e2e` with the [E2E configuration](../vitest.config.e2e.ts), isolated PostgreSQL settings, and loopback Redis on database 15. The database-backed IAM suite uses Auth0 and SMS test doubles. |
| Integration tests | Run `npm run test:integration` with the same service settings. The [integration configuration](../vitest.config.integration.ts) includes PostgreSQL, Geography audit, OTP, and warehouse tests. |
| Build and smoke compilation | Run `npm run build` to produce the NestJS runtime in `dist/`. Run `npm run test:smoke:build` to compile the diagnostics and copy the Geography GeoJSON asset into `.tmp/smoke/`. |

The workflow compiles the smoke diagnostics without executing them. It does not collect coverage or run the formatting check. The [backend test guide](../test/README.md) explains how to reproduce the isolated test setup and run the manual diagnostics.

## Deployment status

Automated deployment is not configured. The workflow ends after build and smoke compilation. It has no artifact publishing, release, or deployment stage, and it does not apply migrations to a deployment environment. [`package.json`](../package.json) defines a `deploy` script that invokes `nest deploy`, but GitHub Actions does not call it. The [project README](../README.md) describes how to build and start the runtime.

This document reflects the workflow configured in `origin/develop` at `660147d`. It does not record a CI run result.
