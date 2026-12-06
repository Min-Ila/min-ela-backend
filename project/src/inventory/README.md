# InventoryModule � M14

## Current Scope

This implementation establishes the warehouse reference
foundation required by dependent modules.

Implemented:

- WarehouseEntity.
- InventoryModule registration.
- PostgreSQL migration.
- Database constraints and indexes.
- Warehouse identity protection.
- Database integration tests.

## Table Ownership

InventoryModule owns:

- warehouses (implemented)
- boxes (future implementation)
- inventory_movements (future implementation)

## Dependencies

WarehouseEntity depends on GeographyModule's areas table.

Relationship:

warehouses.area_id -> areas.id

Cardinality: Many-to-One.

ON DELETE RESTRICT and ON UPDATE RESTRICT.

## Database Rules

- Warehouse IDs are generated UUIDs.
- Warehouse codes are unique and immutable.
- Names and addresses cannot be blank.
- Coordinates must be provided together or remain null.
- Coordinates must be within valid geographical ranges.
- Active warehouses require valid coordinates.
- Active warehouses cannot be deleted.
- Warehouses default to inactive.

Protection of inactive warehouses with operational history
must be completed when dependent inventory and order
relationships are implemented.

## Migration

1796219017809-CreateWarehouses.ts

The migration must run after the Geography migrations.

## Seeding

No warehouse seed is required.

Warehouses represent operational business data rather than
fixed system reference values.

## Future Integration

OrdersModule will reference warehouses through the nullable
orders.warehouse_id foreign key.

Additional consumers include UsersModule, Reservations,
Inventory and operational resource management.

Cross-module warehouse operations must use explicit
application services or read ports.

Inactive warehouses must not be used for new commitments.

## Integration Tests

Follow the isolated PostgreSQL setup in the [backend test guide](../../../test/README.md).
Start each suite run with an empty `min_ela_warehouse_test` database owned by
`min_ela_test`. Set `POSTGRES_TEST_PORT` to the dedicated loopback port (other
than 5432) and set `POSTGRES_TEST_PASSWORD` for that user.

```sh
npm run test:integration -- test/warehouses.e2e-spec.ts
```

The fixture applies migrations before running the suite. Each test runs in
a transaction and rolls back its changes.

## References

- Naqlah Sahlah ERD
- Naqlah Sahlah System Handbook � M14
- Technical Feature Flows
- Backend Engineering Playbook