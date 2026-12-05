# Audit write enforcement deployment

I1-W09 prepares M02 and its verification. The owner must authorize PostgreSQL execution, supply the actual runtime, migrator and maintenance identities, and approve release slices separately.

## Deployment and rollback

1. Apply M01 (`ExpandAuditEvents1796219017810`) and commit it. Where it is pending, use an approved migration artifact that ends at M01, or at M03 if that unrelated migration is part of the approved deployment. TypeORM runs all pending migrations in one transaction by default. A full migration command using the latest source includes M02 and belongs at step 4. Keep data writes that use `WORKER` or `BOOTSTRAP` outside the transaction that adds those enum labels. M02 compares the enum as text so its DDL can also be installed on a clean database in one migration transaction.
2. Deploy the compatible typed writers. Drain old HTTP instances, background jobs, operational entry points and any other processes that can write Audit. Keep an inventory of the builds and database identities that remain active.
3. Verify each active writer's stored attribution, correlation and physical purpose against the register below. Verify that required mutations roll back on Audit failure and that Customer and Audit disclosures are held until the transaction commits.
4. Apply M02 (`EnforceAuditWrites1796219017812`) through the authorized migration identity. Check the enabled trigger, its invoker function, the unchanged Audit FK, and the exact index. The transaction builds a non-concurrent B-tree on `(created_at DESC, id DESC)`. The build blocks writes to `audit_logs` until commit, while normal reads can continue. Use a reviewed deployment window and lock budget. If table size requires a concurrent build, obtain approval for a separate plan that builds the exact index outside a transaction, verifies that it is valid and ready, and adjusts the enforcement step to avoid recreating it. Review cleanup for a failed concurrent build and reconcile the migration ledger in that plan. [PostgreSQL `CREATE INDEX`](https://www.postgresql.org/docs/18/sql-createindex.html)
5. Configure and verify the non-owner runtime privilege boundary below. Run the prepared privilege tests in an isolated PostgreSQL installation and verify the effective production roles through the deployment connection path.
6. Enable only individually approved release slices.

M02 deliberately refuses automatic down. For application containment, suspend affected writes and protected disclosure endpoints or roll back to a verified, insert-compatible build. Keep the trigger, grants and historical records in place. Removal of enforcement requires separate operational approval and a reviewed forward change.

## Writer compatibility

All current writers use the caller's transaction and an existing local USER UUID. They supply a server-issued UUIDv4 request ID, version 1, a null `actor_ref` and null `reason_code`. Current call sites use request correlation alone. The contact workflow has two email-update append paths.

| Source and path                                                       | Action                                  | Category | Physical purpose          |
| --------------------------------------------------------------------- | --------------------------------------- | -------- | ------------------------- |
| `users/users.service.ts` profile update                               | `USER_PROFILE_UPDATED`                  | BUSINESS | —                         |
| `customer/customer.service.ts` registration                           | `USER_CREATED`                          | SECURITY | —                         |
| `users/contact.service.ts` verified email sync and email confirmation | `USER_EMAIL_UPDATED`                    | SECURITY | —                         |
| `users/contact.service.ts` phone confirmation                         | `USER_PHONE_UPDATED`                    | SECURITY | —                         |
| `geography/services/governorates.service.ts` status change            | `GOVERNORATE_STATUS_CHANGED`            | BUSINESS | —                         |
| `geography/services/delivery-zones.service.ts` creation               | `DELIVERY_ZONE_CREATED`                 | BUSINESS | —                         |
| `geography/services/delivery-zones.service.ts` status change          | `DELIVERY_ZONE_STATUS_CHANGED`          | BUSINESS | —                         |
| `geography/services/areas.service.ts` zone assignment                 | `AREA_DELIVERY_ZONE_ASSIGNMENT_CHANGED` | BUSINESS | —                         |
| `customer/admin-customer-disclosure.service.ts` contact search        | `CUSTOMER_CONTACT_SEARCHED`             | SECURITY | `CUSTOMER_CONTACT_SEARCH` |
| `customer/admin-customer-disclosure.service.ts` contact reveal        | `CUSTOMER_CONTACT_REVEALED`             | SECURITY | `CUSTOMER_CONTACT_REVEAL` |
| `customer/admin-customer-disclosure.service.ts` address disclosure    | `CUSTOMER_ADDRESSES_DISCLOSED`          | SECURITY | `CUSTOMER_ADDRESS_READ`   |
| `audit/admin-audit-query.service.ts` detail disclosure                | `AUDIT_DETAILS_DISCLOSED`               | SECURITY | `AUDIT_DETAIL_READ`       |

`AuditService.append` is the repository's sole production insert into `audit_logs`. Audit queries use the entity for reads. Historical migrations define the table and expansion. Direct data inserts elsewhere are test fixtures. The legacy fixture rows are written before M02. Recovery, Catalog and Files writers remain future work. Coordinate rollout with every deployment still running a writer that omits the expansion fields.

M02 validates stored structure. If supplied, request IDs match UUIDv4 and operation IDs match the existing `z.uuid()` contract after PostgreSQL UUID normalization, including its accepted nil and max forms. A USER has a local actor ID and no actor reference. SYSTEM, WORKER and BOOTSTRAP actors have an operational reference matching the application format and no local actor ID. USER and SYSTEM require at least one correlation. WORKER and BOOTSTRAP require operation correlation. The three recovery actions require SECURITY and operation correlation. Approval and execution use SYSTEM, and reenrollment uses USER. Receipt identity, principal provenance and approver/executor separation require the application workflow. Customer search retains its null target ID. The application keeps control of typed action/version schemas, reason applicability, public disclosure purposes and JSONB privacy allowlists.

## Runtime privilege application

Use PostgreSQL 18, the repository's documented version. Run the checks for each normal application login and use the approved names in the `runtime`, `migrator` and `maintenance` psql variables. Use a fresh connection for the post-deployment login check. The runtime role must connect with its own credential and the required schema `USAGE`, and have table-level `SELECT` and `INSERT` for Audit, including the values returned by inserts. Keep it separate from the Audit table and function owners, the actor enum and FK target table owners, the schema and database owners, the migrator and controlled maintenance identities. Audit integrity also depends on the roles that runtime can inherit or assume. [PostgreSQL privileges](https://www.postgresql.org/docs/18/ddl-priv.html) · [PostgreSQL `SET ROLE`](https://www.postgresql.org/docs/18/sql-set-role.html)

Before applying changes, inspect the results below, identify the grantors and memberships that supply access, and have the DBA review the exact changes. Use a dedicated runtime identity or remove the offending membership paths when shared roles also carry unrelated permissions. Preserve access other workloads require by using scoped grants on their objects. Audit changes should target only Audit ACLs and the reviewed role relationships needed for isolation.

The following is the table ACL portion of an approved DBA change, using psql identifier quoting. Remove inherited unsafe grants at their source or remove the path to them. Review grant dependencies and existing Audit readers before revoking `PUBLIC` access. Run the read-only catalog checks in the change transaction before committing. Roll back on unexpected results. Role membership fixes and non-Audit permissions depend on the actual deployment and require the DBA's review.

```sql
BEGIN;
GRANT USAGE ON SCHEMA public TO :"runtime";
REVOKE ALL PRIVILEGES ON TABLE public.audit_logs FROM :"runtime", PUBLIC;
REVOKE ALL PRIVILEGES (
  id, actor_id, actor_type, action, entity_type, entity_id, before_value,
  after_value, ip_address, request_id, created_at, actor_ref, event_category,
  event_version, operation_id, reason_code, purpose_code
) ON TABLE public.audit_logs FROM :"runtime", PUBLIC;
GRANT SELECT, INSERT ON TABLE public.audit_logs TO :"runtime";
-- Verify before issuing COMMIT.
```

## Effective-privilege checks

Run the Audit ACL inventory as a DBA before and after the change. Grantee `PUBLIC` is implicit for every role. Reconcile rows from every grantor. Role-level privilege functions in the next query account for inheritance and PUBLIC.

```sql
WITH audit AS (
  SELECT oid, relowner, relacl FROM pg_class WHERE oid = 'public.audit_logs'::regclass
), grants AS (
  SELECT NULL::name AS column_name, x.*
  FROM audit, LATERAL aclexplode(coalesce(relacl, acldefault('r', relowner))) x
  UNION ALL
  SELECT a.attname, x.*
  FROM audit JOIN pg_attribute a ON a.attrelid = audit.oid
  CROSS JOIN LATERAL aclexplode(a.attacl) x
  WHERE a.attnum > 0 AND NOT a.attisdropped
)
SELECT column_name, pg_get_userbyid(grantor) AS grantor,
       CASE WHEN grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(grantee) END AS grantee,
       privilege_type, is_grantable
FROM grants
ORDER BY column_name, grantee, privilege_type;

SELECT member.rolname AS member, parent.rolname AS parent,
       m.inherit_option, m.set_option, m.admin_option
FROM pg_auth_members m
JOIN pg_roles member ON member.oid = m.member
JOIN pg_roles parent ON parent.oid = m.roleid
WHERE member.oid = :'runtime'::regrole
   OR pg_has_role(:'runtime'::regrole, member.oid, 'MEMBER')
ORDER BY member.rolname, parent.rolname;

SELECT pg_get_userbyid(d.defaclrole) AS creator, d.defaclobjtype,
       n.nspname AS schema_name, d.defaclacl
FROM pg_default_acl d LEFT JOIN pg_namespace n ON n.oid = d.defaclnamespace
WHERE (d.defaclnamespace = 0 OR n.nspname = 'public')
  AND d.defaclobjtype IN ('r', 'f', 'T')
ORDER BY creator, d.defaclobjtype, schema_name;
```

The next query checks the login and every role available through `SET ROLE`. Require `schema_usage`, `audit_select` and `audit_insert` on the login row. All remaining flags besides `is_login` and the three access flags must be false for every returned role. Audit schema CREATE access and administrative role options require resolution before acceptance. Inspect membership changes, defaults and grants again after any role or Audit DDL change. [PostgreSQL privilege inquiry functions](https://www.postgresql.org/docs/18/functions-info.html)

```sql
WITH target AS (
  SELECT c.oid AS audit_oid, c.relnamespace AS schema_oid,
         ARRAY[c.relowner, p.proowner, u.relowner, a.typowner, n.nspowner, d.datdba,
               (:'migrator'::regrole)::oid, (:'maintenance'::regrole)::oid] AS protected_roles
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_database d ON d.datname = current_database()
  JOIN pg_proc p ON p.oid = 'public.validate_audit_insert()'::regprocedure
  JOIN pg_class u ON u.oid = 'public.users'::regclass
  JOIN pg_type a ON a.oid = 'public.workflow_actor_type_enum'::regtype
  WHERE c.oid = 'public.audit_logs'::regclass
)
SELECT r.rolname, r.oid = :'runtime'::regrole AS is_login,
       has_schema_privilege(r.oid, t.schema_oid, 'USAGE') AS schema_usage,
       has_table_privilege(r.oid, t.audit_oid, 'SELECT') AS audit_select,
       has_table_privilege(r.oid, t.audit_oid, 'INSERT') AS audit_insert,
       has_any_column_privilege(r.oid, t.audit_oid, 'UPDATE') AS audit_update,
       has_table_privilege(r.oid, t.audit_oid, 'DELETE, TRUNCATE, TRIGGER') AS audit_mutation_or_trigger,
       has_any_column_privilege(r.oid, t.audit_oid, 'REFERENCES') AS audit_references,
       has_table_privilege(r.oid, t.audit_oid, 'MAINTAIN') AS audit_maintain,
       has_any_column_privilege(r.oid, t.audit_oid,
         'SELECT WITH GRANT OPTION, INSERT WITH GRANT OPTION') AS audit_grant,
       has_schema_privilege(r.oid, t.schema_oid, 'CREATE') AS audit_schema_create,
       has_parameter_privilege(r.oid, 'session_replication_role', 'SET') AS bypass_triggers,
       (r.rolsuper OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls
        OR pg_has_role(r.oid, 'pg_write_all_data', 'USAGE')
        OR pg_has_role(r.oid, 'pg_read_server_files', 'USAGE')
        OR pg_has_role(r.oid, 'pg_write_server_files', 'USAGE')
        OR pg_has_role(r.oid, 'pg_execute_server_program', 'USAGE')) AS privileged_role,
       EXISTS (
         SELECT 1 FROM unnest(t.protected_roles) AS p(oid)
         WHERE r.oid = p.oid OR pg_has_role(r.oid, p.oid, 'MEMBER')
       ) AS protected_role_membership,
       EXISTS (
         SELECT 1 FROM pg_auth_members m
         WHERE m.admin_option AND (m.member = r.oid OR pg_has_role(r.oid, m.member, 'USAGE'))
       ) AS membership_admin
FROM pg_roles r CROSS JOIN target t
WHERE r.oid = :'runtime'::regrole OR pg_has_role(:'runtime'::regrole, r.oid, 'SET')
ORDER BY is_login DESC, r.rolname;
```

Review SECURITY DEFINER routines callable by runtime, including those granted to PUBLIC, and definer triggers fired by writes to other tables. Inspect the definitions of candidates through the approved DBA review channel. Resolve any authority to write or rewrite Audit, change the protections, change role/ACL state, or use an owner credential. Include routines and event triggers invoked indirectly by wrappers, rules, views, operators or extensions, writable search paths used by privileged code, and external connections that hold a privileged credential. No production source migration supplies an Audit definer routine.

```sql
WITH reachable AS (
  SELECT oid, rolname FROM pg_roles
  WHERE oid = :'runtime'::regrole OR pg_has_role(:'runtime'::regrole, oid, 'SET')
)
SELECT r.rolname AS as_role, p.oid::regprocedure AS routine,
       pg_get_userbyid(p.proowner) AS routine_owner,
       t.tgrelid::regclass AS enabled_trigger_on
FROM reachable r
CROSS JOIN pg_proc p
LEFT JOIN pg_trigger t ON t.tgfoid = p.oid AND t.tgenabled <> 'D'
WHERE p.prosecdef AND (
  (has_schema_privilege(r.oid, p.pronamespace, 'USAGE')
   AND has_function_privilege(r.oid, p.oid, 'EXECUTE'))
  OR (t.oid IS NOT NULL AND (
    has_any_column_privilege(r.oid, t.tgrelid, 'INSERT, UPDATE')
    OR has_table_privilege(r.oid, t.tgrelid, 'DELETE, TRUNCATE')
  ))
)
ORDER BY as_role, routine, enabled_trigger_on;

SELECT evtname, evtevent, evtenabled, evtfoid::regprocedure AS routine
FROM pg_event_trigger WHERE evtenabled <> 'D';

SELECT schemaname, viewname FROM pg_views
WHERE schemaname NOT IN ('pg_catalog', 'information_schema')
ORDER BY schemaname, viewname;

SELECT schemaname, tablename, rulename FROM pg_rules
WHERE schemaname NOT IN ('pg_catalog', 'information_schema')
ORDER BY schemaname, tablename, rulename;
```

From a fresh runtime connection, verify the actual identity and trigger setting. Check the catalog definitions as DBA, and use the isolated PostgreSQL suite for active permission-denial, malformed-insert, rollback and disclosure tests. Built-in PostgreSQL type and FK errors can include submitted values. Keep raw query parameters and errors out of client responses and shared logs.

```sql
SELECT session_user, current_user, current_setting('session_replication_role') AS replication_role,
       has_table_privilege(current_user, 'public.audit_logs', 'SELECT') AS can_read,
       has_table_privilege(current_user, 'public.audit_logs', 'INSERT') AS can_insert;

SELECT t.tgenabled, pg_get_triggerdef(t.oid), p.prosecdef
FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
WHERE t.tgrelid = 'public.audit_logs'::regclass
  AND t.tgname = 'trg_validate_audit_insert';

SELECT indisvalid, indisready, pg_get_indexdef(indexrelid)
FROM pg_index
WHERE indexrelid = 'public.idx_audit_logs_created_at_id'::regclass;

SELECT convalidated, pg_get_constraintdef(oid)
FROM pg_constraint
WHERE conrelid = 'public.audit_logs'::regclass AND conname = 'FK_audit_actor';
```

Expected results are the approved runtime login for both identities, replication role `origin`, both access flags true, an enabled invoker BEFORE INSERT row trigger, the valid and ready DESC/DESC B-tree, and the validated actor FK to `users(id)`. TypeORM excludes the migration-owned index from synchronization. The PostgreSQL catalog check detects missing or incorrect sort order.

## Isolated verification fixture

The prepared privilege spec requires a fresh `min_ela_audit_write_policy_test` database with the existing loopback port, password, database-owner and empty-catalog safeguards. Use the dedicated PostgreSQL 18 test cluster and its test-only superuser for the privilege case. Test role creation, role grants and table/function ownership changes run in one transaction that rolls back. Runtime checks execute with a distinct session identity, and the fixture also exercises a column-level inherited grant and a role reachable only through `SET ROLE`. Production privilege application and production role verification remain pending.
