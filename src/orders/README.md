# OrdersModule (M11) — starter, not yet integrated

Baseline: `feature/orders` at `dad79b3` (NestJS, ESM, TypeORM, PostgreSQL).
Extract the outer archive and copy the `orders/` directory into the existing project's `src/` directory. If `src/orders/` already exists, merge its contents carefully; do not delete unrelated files.

## Included
- The six owned ERD entities with column types, nullability, internal relations, and available Users relations.
- The three Orders-owned enums and the local actor-type storage declaration in order-status-history.
- The unregistered NestJS module with TypeORM feature entities.
- Core documented checks and internal unique constraints, plus the approved partial unique index: only one DRAFT per customer and service.

## Not ready for migration or execution
Do NOT run migration:generate or migration:run based on these entities yet. Do not enable synchronize. In the target baseline, Geography, Catalog, Inventory, Quotes, Audit and Idempotency are absent. No table substitutes, migration files, AppModule changes, secrets, services or controllers are included.

Deferred until dependencies and contracts are confirmed:
- Required Orders foreign keys to services, the composite package/service reference, warehouse and accepted quote (the quote FK is installed by Quotes migration). Order stop address relation must use ON DELETE SET NULL. The proposed storage completion pair rule and final runtime/DB checks must be reviewed.
- Sequence-based order number generation (ORD-000001 format), lifecycle state enforcement, aggregate version compare-and-swap, append-only history trigger, protected-reference draft deletion and transactional restart.
- Typed, versioned JSONB contracts for request_config and address_snapshot. The generic TypeScript storage types in this starter are NOT authorization to accept arbitrary JSON from clients.
- Shared workflow_actor_type_enum coordination with Audit prior to creating SQL enum types.
- Catalog/Geography validation, per-service rules, quote readiness, permissions and audit/idempotency integration.
- Final index/constraint names and migrations after the owning modules are integrated.
- API specification and actual build/test in the user's local dependency-installed project.

The starter uses database snake_case columns and camelCase TypeScript properties. It follows the existing ESM .js import convention and never creates any rows or runs migrations.
