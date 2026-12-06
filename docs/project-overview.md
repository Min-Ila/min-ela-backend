# Min-Ela Backend — Project Overview

> Baseline: `develop`, commit `660147d` (3 December 2026). This overview describes the submitted integration baseline, not the complete planned MVP. Implementation status is based on the repository README, package manifest and application module at that revision; runtime verification is separate.

## 1. Project purpose

Min-Ela (من إلى) is a moving and box-rental service platform designed to coordinate customer requests, service offerings, geographical coverage, operational resources and service execution. The broader product design covers full moving, moving with boxes, box rental and temporary storage. The current backend establishes identity, access control, catalog, image management, geography and warehouse persistence foundations.

## 2. Architecture

The backend follows a **modular monolith** built with NestJS and TypeScript. Feature modules encapsulate their responsibilities and collaborate through dependency injection and service contracts within one application. This avoids distributed-service complexity while keeping boundaries explicit.

Clients communicate through versioned REST endpoints under `/v1`. PostgreSQL stores durable relational data through TypeORM; Redis supports short-lived OTP evidence, rate limits and readiness checks. Auth0 provides identity verification, MsgPlus handles SMS delivery, Cloudinary supports catalog image storage, and OSRM handles road routing. Availability of external integrations depends on environment configuration and provider verification.

## 3. Technology stack

| Technology | Purpose |
| --- | --- |
| Node.js 24 (>=24.15, <25) | Application runtime |
| NestJS 12 / TypeScript ESM (NodeNext) | Modular backend and REST API |
| PostgreSQL 18 / TypeORM | Relational persistence and migrations |
| Redis / ioredis | OTP storage and HTTP rate limiting |
| Auth0 / jose | Access-token verification and identity integration |
| MsgPlus | SMS delivery |
| Cloudinary / sharp | Catalog image storage and image processing tooling |
| OSRM / Turf | Road routing and geographic validation |
| Swagger / OpenAPI | API documentation |
| Vitest / Supertest | Automated testing |
| GitHub Actions | CI workflow configuration |

Versions reflect the documented environment and dependency manifest, not independently verified installed versions.

## 4. Implemented foundations

| Area | Responsibility and current scope |
| --- | --- |
| Identity and accounts | Auth0 token verification, local identity, customer registration/provisioning and self-account management |
| Authorization | Roles, permissions, explicit access policies and resource scope checks |
| OTP and SMS | Phone verification, rate limiting, proof management and SMS adapter |
| Audit and idempotency | Transactional audit records and request replay for supported sensitive operations |
| Geography | Governorates, areas, delivery zones, customer addresses and OSRM routing |
| Catalog | Public active services and packages; administrative catalog contracts subject to authorization gates |
| Files | Cloudinary-backed catalog image operations; credentials required for storage operations |
| Inventory | Warehouse persistence foundation; the baseline README states that no Inventory HTTP routes are exposed |
| Infrastructure | Configuration validation, database migrations, Redis and health endpoints |

These areas include modules imported directly or indirectly by the application. This table is not an exhaustive route inventory.

## 5. Security and data integrity

- Authentication and authorization are separate. Protected requests use a verified identity, current local account and applicable permission.
- Access policies are explicit and fail closed when required metadata or supported scope is absent.
- OWN and ALL are supported on endpoints declaring them; ownership is enforced at resource level. WAREHOUSE and ASSIGNED require corresponding resource predicates, and TEAM fails closed in this baseline.
- Administrative actions requiring verified Admin MFA remain restricted where the production verifier cannot provide that evidence.
- Sensitive workflows use transactional audit and idempotency where implemented; Redis supports time-limited OTP evidence.
- Environment credentials are external to source control; the repository provides an example environment file.
- Database schema changes use migrations rather than runtime schema synchronization.

## 6. API and verification

The baseline README describes 45 documented operations in the frontend handoff. The authoritative operation count for submission should be obtained from the regenerated OpenAPI contract. Development Swagger UI is available at `/docs`, and the JSON contract at `/docs-json` when enabled. Production disables Swagger.

The repository includes unit, integration, end-to-end and smoke tests, along with a GitHub Actions workflow. Test results, coverage and workflow outcomes require separate execution and reporting; the existence of these files does not establish a passing release.

## 7. Scope and limitations

- The pricing feature branch is intentionally excluded from this delivery baseline.
- The broader design includes booking, quotes, scheduling, execution and financial workflows. This document does not claim their complete implementation or activation.
- The final ERD should distinguish the intended schema from the schema actually created by the submitted migrations.
- Social contact features and restricted administrative flows remain subject to provider verification and authorization gates documented in the repository.
- No production deployment, performance benchmark or full end-to-end service-completion claim is made by this overview.

## 8. Repository guide

- [README and setup](../README.md)
- [Source code](../project/src/)
- [Tests and execution instructions](../test/README.md)
- [OpenAPI contract](../openapi.json)
- [Frontend integration](../FRONTEND_INTEGRATION.md)
- [Authentication flow](../AUTH_FLOW.md)
- [API error codes](../API_ERROR_CODES.md)
- [OSRM setup](osrm-setup.md)
- [Engineering references and full system design](design-reference/)
- [CI configuration](../.github/workflows/ci.yml)
