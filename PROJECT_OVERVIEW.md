# Min-Ila | Project Overview and Engineering Decisions

**Baseline:** supplied `develop` archive, recorded HEAD `551982c4653bba2dc7578a7d083a4bc36632ef9c`. This overview describes the implementation present in the archive, not the full product roadmap. The verification status refers to the repository ledger dated 6 December 2026.

## 1. Product purpose and scope

Min-Ila (من إلى) is a service platform for organizing moving and reusable-box rental requests. It connects customer identity and addresses, geographic coverage, services and packages, pricing, quotes, appointment selection and controlled administrative operations. The backend owns business invariants; the client presents user choices rather than deciding authorization, eligibility or pricing.

The four service journeys exercised in the nonproduction Customer Demo are Box Rental, Box Rental + Moving, Furniture Moving and Full Moving. The supported steps depend on the service and package: box quantity or property inputs, coverage, time windows, assessment choice, calculation, quotation and simulated booking/execution. Temporary storage is a conditional design concern rather than an independently released fifth journey. No claim is made that payment, real capacity allocation, delivery execution or field accounting is implemented for production.

## 2. System architecture

The design is a **modular monolith** built on NestJS dependency injection, REST controllers, domain services and persistence adapters. It deliberately uses one application and a shared relational transaction boundary rather than distributed transactions. Module boundaries and service contracts constrain coupling and allow later separation if operational evidence justifies it.

```mermaid
flowchart TB
  C[Customer client] -->|Bearer JWT / HTTPS| API[Versioned REST API /v1]
  S[Staff browser] -->|Session cookies / CSRF / HTTPS| API
  API --> G[Global access guard and request validation]
  G --> IAM[Identity, Users, RBAC, OTP, Staff IAM]
  G --> COM[Catalog, Orders, Pricing, Quotes]
  G --> GEO[Geography and Inventory]
  G --> ADM[Admin, Files, Audit]
  COM --> DEMO[Opt-in nonproduction scheduling, booking, assessments, box calculator]
  IAM --> PG[(PostgreSQL)]
  COM --> PG
  GEO --> PG
  ADM --> PG
  IAM --> R[(Redis)]
  IAM --> A[Auth0 / MsgPlus / SMTP]
  GEO --> O[OSRM]
  COM -->|Routing through Geography| GEO
  ADM --> F[Cloudinary / private ClamAV]
```

This conceptual view omits internal provider-level edges. It does not imply that every route or provider binding is released. The [system architecture SVG](docs/architecture/system-architecture.svg) shows the request path, default runtime, gated compositions and provider boundaries. The [database ERD](docs/architecture/database-erd.svg) shows persistent entities and relationships, and the [RBAC diagram](docs/architecture/roles-permissions.svg) maps stored grants to effective runtime access. Sources: [AppModule](project/src/app.module.ts), [bootstrap](project/src/main.ts), [HTTP configuration](project/src/config/), [feature modules](project/src/).

### Technology stack

| Layer | Implementation |
| --- | --- |
| Runtime | Node.js 24 (>=24.15.0 and <25), TypeScript ESM / NodeNext, NestJS 12, Express |
| Relational storage | PostgreSQL 18, TypeORM 1.1.x as declared in `package.json`, explicit forward migrations |
| Transient state | Redis 7.4, ioredis; OTP, flow/contact state and rate limiting |
| Identity | Auth0, jose JWT verification; local users, roles and grant records; Staff browser sessions and TOTP |
| Providers | MsgPlus SMS, Nodemailer SMTP, Cloudinary, sharp, private ClamAV, OSRM and Turf/GeoJSON |
| Verification | Vitest, Supertest, Oxlint, Prettier, TypeScript, OpenAPI and Postman contract checks |

Exact installed dependency versions are determined by [package-lock.json](package-lock.json). Run dependency installation and backend commands from the repository root.

## 3. Module responsibilities and availability

| Domain | Responsibility | Admission / scope |
| --- | --- | --- |
| Auth, Auth0, Customer, Users, OTP | JWT verification, provisioning, account/contact updates, one-time evidence and Staff security | Customer paths supported; sensitive social contact features remain opt-in; Staff release-controlled |
| Roles and Permissions | Local role catalog and grant resolution; `ALL` and `OWN` checks | Code-managed permissions; do not infer runtime grants from enum values alone |
| Geography | Governorates, areas, zones, coverage, customer addresses and routing | Public coverage reads, owner-scoped address access, gated administrative mutations |
| Catalog and Files | Active services/packages, components, image storage and evidence-aware publication | Public reads; administrative writes and publication require their respective gates and trusted evidence |
| Orders and Quotes | Draft lifecycle, versioned updates, quote history, rejection and recovery | Customer ownership and grants; automatic quote policy depends on approved configuration |
| Pricing | Price-rate and tax records, effective pricing and controlled rate commands | Administrative pricing production admission remains closed; Finance approval outstanding |
| Scheduling, Booking, Assessments, Box Calculator | Availability candidates, booking confirmation, assessment workflows and box calculation | Demo composition only; fixtures do not reserve real resources |
| Inventory | Warehouse data and reference/eligibility foundation | `InventoryModule` registers no routes; the admin warehouse controller is mounted by `AdminModule` only under the controlled Staff release and is absent from the default contract |
| Audit and Idempotency | Typed transaction audit, durable replay receipts, bounded expiration cleanup | Shared infrastructure for eligible commands |
| Database, Redis, configuration | Migrations, connection management, liveness/readiness and environment validation | Explicitly validated environment; no runtime schema synchronization |

## 4. Representative order lifecycle

1. A customer authenticates and provisions or resolves a local account. The service validates addresses and coverage, active service/package eligibility, and inputs owned by the customer.
2. The customer creates a `DRAFT`, progressively supplies the relevant data and windows, and submits it to the appropriate next-action path. Optimistic `expectedVersion` protects against lost updates; incomplete drafts remain editable.
3. Pricing and quote issuance use validated server-side facts and policy. An issued quote is recorded rather than overwritten. `AWAITING_APPROVAL` is the state where the customer can act on the current quote.
4. In the opt-in demo, acceptance checks current order facts, quote eligibility, resource windows, routing and concurrency before recording simulated confirmation. Demo workers can advance eligible journeys to simulated closure. This is not real booking or settlement.
5. If a saved appointment has started before an unaccepted quoted order can be confirmed, `POST /v1/orders/{orderId}/recover-for-rescheduling` recovers the **same** order to `DRAFT`. It requires `expectedVersion`, `Idempotency-Key` and the existing customer `orders.update` OWN grant. The active obsolete quote becomes `SUPERSEDED` or `EXPIRED` as appropriate, retaining its historical content. Obsolete appointment and consent state is invalidated. The customer selects a new window and obtains a new quote. Ineligible orders, accepted quotes, other-owner requests and competing drafts are rejected.

Order and quote mutations, status history, audit and replay receipt commit atomically where implemented. Recovery and acceptance share order locking and version checks so both cannot succeed against the same obsolete state. Draft validation, Scheduling, Booking and Recovery share `now < startAt < endAt` for bookable windows; the exact start instant is no longer bookable.

Sources: [Orders](project/src/orders/), [Quotes and recovery](project/src/quotes/), [Booking](project/src/booking/), [frontend orders handoff](docs/frontend/FRONTEND_ORDERS_HANDOFF.md).

## 5. Relational persistence and integrity

PostgreSQL is the durable authority for accounts, grants, geography, warehouse references, service/package data, orders, pricing, quotes, provider-operation records, file evidence and audit. The recorded schema has 31 application tables, 356 columns, 53 foreign keys and 117 indexes, excluding the TypeORM ledger table. The current source contains 37 migration files with unique timestamp prefixes. The recorded fresh migration run applied all 37 without unexpected schema drift.

Foreign keys, check constraints, unique and partial indexes, immutable evidence rules and transaction-level locks reinforce application validation. The `roles` and `permissions` tables are retained, joined through `role_permissions`; users reference a local role. A uniqueness invariant prevents two drafts for the same customer and service. The quote model preserves issued facts and allows controlled state changes. Audit write enforcement and File evidence rollout protect durable historical records.

The migration CLI and runtime share [database configuration](project/src/database/database.config.ts); both disable `synchronize` and automatic migrations. Upgrades involving legacy READY files must follow the [staged evidence rollout](docs/file-evidence-rollout.md). It preserves File IDs and Catalog associations, quarantines unverified content and records audit events without fabricating scanner evidence. The newest expiration index is reversible; some historical evidence/containment migrations are intentionally irreversible and require backup-based recovery.

## 6. Security model and request boundaries

- **Authentication and authorization are separate.** Customer JWT identity is verified using Auth0 issuer, audience and applicable claims. The backend resolves a current local account and role, rather than treating client assertions as permissions.
- **Explicit route policy.** The global `AccessGuard` distinguishes public, identity-only, active-account, permission and restricted Staff flows. Absent or unsupported policy fails closed. Resource ownership is enforced by queries and domain services, not only by route metadata.
- **RBAC.** Seeded role codes are ADMIN, CUSTOMER, OPERATIONS, INVENTORY and FIELD_TEAM_LEADER. The grant model includes `ALL`, `OWN`, `WAREHOUSE`, `ASSIGNED` and `TEAM`; endpoint policies explicitly admit supported scopes. Warehouse/assignment predicates are required before those scopes are activated; TEAM does not imply access. The default runtime does not release the full Staff capability set.
- **Staff browser security.** Controlled Staff authentication uses flow/session cookies, HTTPS authority and origin checks, CSRF, MFA, current grants and generation checks. Transactional revalidation uses the shared Staff grant/session logic. Missing definitive flow state may recover anonymously; ambiguous credentials or unavailable dependencies fail closed.
- **Transport and secrets.** Remote production PostgreSQL and Redis require verified TLS; OSRM requires HTTPS across remote/untrusted production boundaries. Explicitly isolated local loopback fixtures may use plaintext. Private CAs are supported. No global TLS bypass or unverified certificate fallback is authorized. Credentials are supplied through ignored local environment files or deployment secret storage.
- **Data and request safeguards.** Redis quotas and short-lived OTP/proofs constrain abuse; validation, request IDs, sanitized public errors and typed Audit limit unintended disclosure and support traceability. File publication requires trusted evidence, not the READY label alone.

Sources: [AccessGuard](project/src/auth/access.guard.ts), [roles](project/src/roles/), [permissions](project/src/permissions/), [Staff security](project/src/auth/staff-security/), [environment validation](project/src/config/env.validation.ts), [API errors](API_ERROR_CODES.md).

## 7. API contracts and compositions

| Composition / artifact | Operations | Meaning |
| --- | ---: | --- |
| [Default OpenAPI](openapi.json) / root [swagger.json](swagger.json) | 70 | Default mounted contract; mounted does not mean every restricted operation is admitted |
| Customer Demo runtime | 74 | Default + four opt-in nonproduction operations; ledger and composition tests |
| [Customer-only handoff](docs/frontend/customer-demo/openapi.json) | 44 | Selected Customer Demo documentation, not the entire runtime |
| [Controlled Staff](docs/frontend/batch-03/openapi.controlled.json) | 107 | Controlled verification composition |
| [Batch 03 target](docs/frontend/batch-03/openapi.target.json) | 107 | Staff design target; different schema presentation from controlled runtime |
| [Combined local target](docs/frontend/customer-demo/openapi.target.json) | 111 | Controlled Staff + demo contract reference, not a production release |

Root `swagger.json` and the root `openapi.json` are byte-identical OpenAPI documents. Static inspection found 70 operations and 102 component schemas. The 111-operation source inventory and the combined target are not the default API count. Tests compare actual application compositions with checked-in contracts and Postman data. Development exposes `/docs` and `/docs-json`; production disables Swagger.

## 8. Engineering decisions and trade-offs

| Decision | Rationale | Trade-off / validation |
| --- | --- | --- |
| Modular monolith | Lower deployment and coordination overhead; single database transaction boundary | Module dependency discipline is essential; distribution is not claimed |
| Migrations instead of synchronization | Predictable schema evolution and auditability | Historical data upgrades and rollback require planned operations |
| PostgreSQL plus Redis | Durable domain state versus short-lived proofs, quotas and flow state | Two dependencies; Redis failure must not silently weaken security |
| Explicit RBAC with resource predicates | Enforce least privilege and distinguish authentication from authorization | Policy and seed changes require regression and grant review |
| Versioning, idempotency and transactions | Avoid duplicate commands, lost updates and partial state changes | Additional indexes, receipts, lock-order and cleanup requirements |
| Evidence-based File publication | Prevent unverified original content from becoming public | Provider/scanner release verification and legacy reconciliation required |
| Shared strict time-window rule | Consistent booking and recovery boundary behavior | Exact-start acceptance now fails at Draft validation; frontend handles documented errors |
| Gated demo and Staff compositions | Verify features without implicitly granting production authority | Evaluation must distinguish simulation, mounted routes and actual release admission |

## 9. Verification and open release conditions

[TESTING.md](TESTING.md) records 2,674 passing tests and eight opt-in skips, scoped formatting/build success and residual lint warnings. [PERFORMANCE_OPTIMIZATION.md](PERFORMANCE_OPTIMIZATION.md) records measured PostgreSQL plans and clearly separates other expected benefits from measured results. Both rely on the repository's final remediation evidence, not a new execution during document preparation.

Real provider configuration and tenant validation, private scanner and SMTP evidence, production TLS topology, Finance-approved quote policy, operational recovery rehearsal, final index build timing and the actual frontend proxy integration are outstanding. A reproduced proxy TLS trust failure returned 502; a trusted CA resolved that reproduction without disabling certificate verification. The actual frontend remains to be confirmed. Production release gates remain closed. No production deployment or full product completion is asserted.


## Repository consolidation

Phase 1 moved 150 tracked files across seven feature modules (Assessments, Booking, Catalog, Files, Pricing, Quotes and Scheduling) into the common source layout. The subsequent PR #22 merge resolved eight conflicts while preserving the incoming behavior, security remediation, migration, tests and API artifacts.

Phase 2 moved 505 tracked files into [project/src/](project/src/), including 72 colocated specs. All 37 migration Git blobs and the original Geography GeoJSON dataset were preserved. Production output stays under `dist/`, and root npm commands and frontend-local integration were verified after the move.

The primary [database ERD](docs/architecture/database-erd.svg) depicts the schema recorded at PR #22. It contains 31 application tables and excludes the TypeORM ledger. The [conceptual MVP model notes](docs/design-reference/Min_Ela_ERD.md) document the earlier design. The [authorization diagram](docs/architecture/roles-permissions.svg) separates seeded grants, active guard scopes and Staff admission.
