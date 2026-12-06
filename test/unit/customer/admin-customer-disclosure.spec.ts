import 'reflect-metadata';
import { DataSource, QueryResult } from 'typeorm';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AuditCorrelation } from '../../../project/src/audit/audit-event.js';
import { AuditLogEntity } from '../../../project/src/audit/audit-log.entity.js';
import { AuditService } from '../../../project/src/audit/audit.service.js';
import { AuthenticationIntent } from '../../../project/src/auth/access-policy.js';
import type { AuthenticationContext } from '../../../project/src/auth/auth-request.interface.js';
import { StaffSessionRevalidator } from '../../../project/src/auth/staff-session-revalidator.js';
import { AdminCustomerDisclosureService } from '../../../project/src/customer/admin-customer-disclosure.service.js';
import {
  ElevatorType,
  PropertyType,
} from '../../../project/src/geography/constants/address.enums.js';
import { Address } from '../../../project/src/geography/entities/address.entity.js';
import { Area } from '../../../project/src/geography/entities/area.entity.js';
import { DeliveryZone } from '../../../project/src/geography/entities/delivery-zone.entity.js';
import { Governorate } from '../../../project/src/geography/entities/governorate.entity.js';
import { AdminAddressReader } from '../../../project/src/geography/services/admin-address-reader.js';
import { CoverageService } from '../../../project/src/geography/services/coverage.service.js';
import { PermissionEntity } from '../../../project/src/permissions/permission.entity.js';
import { PermissionScope } from '../../../project/src/roles/permission-scope.enum.js';
import { RoleCode } from '../../../project/src/roles/role-code.enum.js';
import { RolePermissionEntity } from '../../../project/src/roles/role-permission.entity.js';
import { RoleEntity } from '../../../project/src/roles/role.entity.js';
import { RolesService } from '../../../project/src/roles/roles.service.js';
import { UserEntity } from '../../../project/src/users/user.entity.js';
import { UserStatus } from '../../../project/src/users/user-status.enum.js';

class OfflineDataSource extends DataSource {
  loadMetadata() {
    return this.buildMetadatas();
  }
}

const actorId = '10000000-0000-4000-8000-000000000010';
const customerId = '10000000-0000-4000-8000-000000000011';
const staffId = '10000000-0000-4000-8000-000000000012';
const addressId = '10000000-0000-4000-8000-000000000013';
const requestId = '10000000-0000-4000-8000-000000000014';
const roleId = 42;
const areaId = '9007199254740993';
const request = AuditCorrelation.fromResponse({ getHeader: () => requestId });
const authentication = {
  kind: 'staff-session',
  sessionId: 'test-only-session',
  account: Object.assign(new UserEntity(), { id: actorId, roleId }),
} as const;
const purpose = { purpose: 'CUSTOMER_SUPPORT' } as const;
const search = {
  ...purpose,
  kind: 'EMAIL',
  value: 'private@example.test',
} as const;
const addressInput = { ...purpose, page: 2, limit: 1 };
const customerRow = {
  customer_id: customerId,
  customer_first_name: 'Fixture',
  customer_last_name: 'Customer',
  customer_status: UserStatus.SUSPENDED,
  customer_email: 'Private@Example.Test',
  customer_phone: '+963940001234',
};

describe('Customer disclosure transactions and SQL', () => {
  const db = new OfflineDataSource({
    type: 'postgres',
    entities: [
      UserEntity,
      RoleEntity,
      RolePermissionEntity,
      PermissionEntity,
      AuditLogEntity,
      Address,
      Area,
      Governorate,
      DeliveryZone,
    ],
  });
  const runner = db.createQueryRunner();
  const query = vi.spyOn(runner, 'query');
  const release = vi.spyOn(runner, 'release').mockResolvedValue();
  vi.spyOn(db, 'createQueryRunner').mockReturnValue(runner);
  const roles = new RolesService(
    db.getRepository(RoleEntity),
    db.getRepository(RolePermissionEntity),
  );
  const lockedGrant = vi.spyOn(roles, 'lockPermissionScope');
  const sessions = new StaffSessionRevalidator();
  const sessionCheck = vi.spyOn(sessions, 'assertCurrent');
  const addresses = new AdminAddressReader(new CoverageService());
  const readPage = vi.spyOn(addresses, 'readCustomerPage');
  const audit = new AuditService();
  const append = vi.spyOn(audit, 'append');
  const disclosures = new AdminCustomerDisclosureService(
    db,
    roles,
    sessions,
    addresses,
    audit,
  );
  const searchEmail = () =>
    disclosures.searchCustomerContact(authentication, request, search);
  const reveal = (id: string = customerId) =>
    disclosures.revealCustomerContact(authentication, request, id, purpose);
  const readAddresses = (id: string = customerId) =>
    disclosures.readCustomerAddresses(
      authentication,
      request,
      id,
      addressInput,
    );
  const result = (records: object[]) =>
    Object.assign(new QueryResult(), { records });

  let actorRows: object[];
  let grantRows: object[];
  let customerRows: object[];
  let addressRows: object[];

  beforeAll(async () => db.loadMetadata());
  beforeEach(() => {
    for (const mock of [lockedGrant, sessionCheck, readPage, append, release])
      mock.mockClear();
    query.mockReset();
    sessionCheck.mockReset().mockResolvedValue();
    actorRows = [{ actor_id: actorId, actor_role_id: roleId }];
    grantRows = [
      {
        role_grant_role_id: roleId,
        role_grant_permission_id: 8,
        role_grant_scope: PermissionScope.ALL,
      },
    ];
    customerRows = [customerRow];
    addressRows = [];
    query.mockImplementation(async (sql) => {
      if (sql.includes('FROM "users" "actor"')) return result(actorRows);
      if (sql.includes('FROM "role_permissions" "role_grant"'))
        return result(grantRows);
      if (sql.includes('"address_total"')) return result(addressRows);
      if (sql.includes('FROM "users" "customer"')) return result(customerRows);
      return result([]);
    });
  });

  it.each([
    [
      'EMAIL',
      'private@example.test',
      'P***@Example.Test',
      /LOWER\("customer"\."email"\) = LOWER\(\$2\)/,
      'phone',
    ],
    [
      'PHONE',
      '+963940001234',
      '+963******1234',
      /"customer"\."phone" = \$2/,
      'email',
    ],
  ] as const)(
    'uses exact bound %s equality and returns only the searched mask',
    async (kind, value, maskedContact, predicate, excluded) => {
      await expect(
        disclosures.searchCustomerContact(authentication, request, {
          ...purpose,
          kind,
          value,
        }),
      ).resolves.toEqual({
        items: [
          {
            id: customerId,
            firstName: 'Fixture',
            lastName: 'Customer',
            status: UserStatus.SUSPENDED,
            maskedContact,
          },
        ],
      });
      const [sql, parameters] = query.mock.calls.find(([sql]) =>
        sql.includes('FROM "users" "customer"'),
      )!;
      expect(sql).toMatch(/WHERE "role"\."code" = \$1 AND/);
      expect(sql).toMatch(predicate);
      expect(sql).toContain('LIMIT 2');
      expect(sql).not.toMatch(
        new RegExp(`customer"\\."${excluded}"|auth0_id|ILIKE| LIKE `),
      );
      expect(parameters).toEqual([RoleCode.CUSTOMER, value]);
      expect(append).toHaveBeenCalledExactlyOnceWith(
        runner.manager,
        expect.objectContaining({
          action: 'CUSTOMER_CONTACT_SEARCHED',
          entityId: null,
          purposeCode: 'CUSTOMER_CONTACT_SEARCH',
          afterValue: { ...purpose, kind, matched: true },
        }),
      );
      const [, auditParameters] = query.mock.calls.find(([sql]) =>
        sql.startsWith('INSERT INTO "audit_logs"'),
      )!;
      expect(auditParameters).toContain(requestId);
      for (const privateValue of [
        value,
        maskedContact,
        customerId,
        'Fixture',
      ]) {
        expect(JSON.stringify(auditParameters)).not.toContain(privateValue);
      }
    },
  );

  it('commits a repeated search hit and an independently authorized miss', async () => {
    await expect(searchEmail()).resolves.toMatchObject({
      items: [{ id: customerId }],
    });
    customerRows = [];
    await expect(searchEmail()).resolves.toEqual({ items: [] });
    expect(lockedGrant).toHaveBeenCalledTimes(2);
    expect(sessionCheck).toHaveBeenCalledTimes(2);
    expect(append.mock.calls.map(([, event]) => event.afterValue)).toEqual([
      { ...purpose, kind: 'EMAIL', matched: true },
      { ...purpose, kind: 'EMAIL', matched: false },
    ]);
    expect(query.mock.calls.filter(([sql]) => sql === 'COMMIT')).toHaveLength(
      2,
    );
  });

  it.each([
    ['duplicate', [customerRow, { ...customerRow, customer_id: staffId }]],
    [
      'malformed persisted email',
      [{ ...customerRow, customer_email: '<private>' }],
    ],
  ])('fails safely for a %s match', async (_case, rows) => {
    customerRows = rows;
    await expect(searchEmail()).rejects.toThrow(/Customer (contact|email)/);
    expect(append).not.toHaveBeenCalled();
    expect(query.mock.calls.map(([sql]) => sql)).toContain('ROLLBACK');
  });

  it('fails closed when the persisted phone cannot be safely masked', async () => {
    customerRows = [{ ...customerRow, customer_phone: '+12025550125' }];
    await expect(
      disclosures.searchCustomerContact(authentication, request, {
        ...purpose,
        kind: 'PHONE',
        value: customerRow.customer_phone,
      }),
    ).rejects.toThrow('Malformed persisted Customer phone');
    expect(append).not.toHaveBeenCalled();
  });

  it('reveals only persisted fields and uses the same manager for lock checks, lookup and Audit', async () => {
    await expect(reveal()).resolves.toEqual({
      id: customerId,
      email: customerRow.customer_email,
      phone: customerRow.customer_phone,
    });
    const statements = query.mock.calls.map(([sql]) => sql);
    expect(statements.map((sql) => sql.split(' ')[0])).toEqual([
      'START',
      'SET',
      'SELECT',
      'SELECT',
      'SELECT',
      'INSERT',
      'COMMIT',
    ]);
    expect(statements[2]).toMatch(
      /"actor"\."status" = \$3 AND "actor_role"\."code" = \$4 FOR SHARE OF actor, actor_role$/,
    );
    expect(query.mock.calls[2][1]).toEqual([
      actorId,
      roleId,
      UserStatus.ACTIVE,
      RoleCode.ADMIN,
    ]);
    expect(statements[3]).toMatch(
      /"role_grant"\."role_id" = \$1 AND "permission"\."code" = \$2 FOR SHARE OF role_grant, permission$/,
    );
    expect(statements[4]).toMatch(
      /WHERE "role"\."code" = \$1 AND "customer"\."id" = \$2/,
    );
    expect(query.mock.calls[4][1]).toEqual([RoleCode.CUSTOMER, customerId]);
    expect(lockedGrant).toHaveBeenCalledExactlyOnceWith(
      runner.manager,
      roleId,
      'customers.contacts.reveal',
    );
    expect(sessionCheck).toHaveBeenCalledExactlyOnceWith(
      runner.manager,
      authentication,
    );
    expect(append).toHaveBeenCalledExactlyOnceWith(
      runner.manager,
      expect.objectContaining({
        action: 'CUSTOMER_CONTACT_REVEALED',
        entityId: customerId,
        afterValue: purpose,
        purposeCode: 'CUSTOMER_CONTACT_REVEAL',
      }),
    );
  });

  it.each([customerId, staffId])(
    'uses the same 404 for absent and non-Customer targets (%s)',
    async (id) => {
      customerRows = [];
      for (const call of [reveal, readAddresses]) {
        await expect(call(id)).rejects.toMatchObject({
          status: 404,
          message: 'Not Found',
        });
      }
      expect(append).not.toHaveBeenCalled();
    },
  );

  it('reads the bound owner page and count in one Customer snapshot and emits a lossless projection', async () => {
    const at = new Date('2026-01-02T15:04:05+03:00');
    addressRows = [
      {
        customer_id: customerId,
        address_id: addressId,
        address_label: 'Home',
        address_address_line: 'Private address',
        address_building: null,
        address_floor_no: 2,
        address_elevator_type: ElevatorType.PASSENGER,
        address_property_type: PropertyType.APARTMENT,
        address_latitude: '33.513807',
        address_longitude: '36.276528',
        address_created_at: at,
        address_updated_at: at,
        area_id: areaId,
        area_name: 'Fixture area',
        area_governorate_id: 1,
        governorate_id: 1,
        governorate_name: 'Fixture governorate',
        governorate_is_active: true,
        zone_id: 5,
        zone_is_serviceable: true,
        address_total: '3',
      },
    ];
    await expect(readAddresses()).resolves.toEqual({
      items: [
        {
          id: addressId,
          label: 'Home',
          addressLine: 'Private address',
          building: null,
          floorNo: 2,
          elevatorType: 'PASSENGER',
          propertyType: 'APARTMENT',
          latitude: 33.513807,
          longitude: 36.276528,
          areaId,
          areaName: 'Fixture area',
          governorateId: 1,
          governorateName: 'Fixture governorate',
          isCovered: true,
          createdAt: '2026-01-02T12:04:05.000Z',
          updatedAt: '2026-01-02T12:04:05.000Z',
        },
      ],
      total: 3,
      page: 2,
      limit: 1,
      totalPages: 3,
    });
    const [sql, parameters] = query.mock.calls.find(([sql]) =>
      sql.includes('"address_total"'),
    )!;
    expect(sql).toContain(
      'COUNT(*) FROM "addresses" "owned" WHERE "owned"."user_id" = "customer"."id"',
    );
    expect(sql).toContain('"address"."user_id" = "customer"."id"');
    expect(sql).toMatch(
      /"owned"\."user_id" = \$1 ORDER BY "owned"\."created_at" DESC, "owned_id" DESC LIMIT 1 OFFSET 1/,
    );
    expect(sql).toMatch(
      /WHERE "customer"\."id" = \$1 AND "role"\."code" = \$2 ORDER BY "address_created_at" DESC, "address_id" DESC$/,
    );
    expect(parameters).toEqual([customerId, RoleCode.CUSTOMER]);
    expect(sql).not.toMatch(/access_notes|auth0_id|google_place_id/);
    expect(readPage).toHaveBeenCalledExactlyOnceWith(
      runner.manager,
      customerId,
      2,
      1,
    );
    expect(append).toHaveBeenCalledExactlyOnceWith(
      runner.manager,
      expect.objectContaining({
        action: 'CUSTOMER_ADDRESSES_DISCLOSED',
        entityId: customerId,
        afterValue: { ...purpose, returnedCount: 1 },
        purposeCode: 'CUSTOMER_ADDRESS_READ',
      }),
    );
  });

  it.each([0, 1])('audits an empty page with total %i', async (total) => {
    addressRows = [
      {
        customer_id: customerId,
        address_id: null,
        address_total: String(total),
      },
    ];
    await expect(readAddresses()).resolves.toEqual({
      items: [],
      total,
      page: 2,
      limit: 1,
      totalPages: total,
    });
    expect(append).toHaveBeenCalledExactlyOnceWith(
      runner.manager,
      expect.objectContaining({
        afterValue: { ...purpose, returnedCount: 0 },
      }),
    );
  });

  it.each([null, PermissionScope.OWN, PermissionScope.TEAM])(
    'denies a changed persisted grant (%s) before any protected lookup',
    async (scope) => {
      grantRows = scope ? [{ role_grant_scope: scope }] : [];
      await expect(reveal()).rejects.toMatchObject({ status: 403 });
      expect(query.mock.calls.map(([sql]) => sql.split(' ')[0])).toEqual([
        'START',
        'SET',
        'SELECT',
        'SELECT',
        'ROLLBACK',
      ]);
      expect(sessionCheck).not.toHaveBeenCalled();
      expect(append).not.toHaveBeenCalled();
    },
  );

  it('denies when the actor no longer matches current active ADMIN status', async () => {
    actorRows = [];
    await expect(reveal()).rejects.toMatchObject({ status: 403 });
    expect(lockedGrant).not.toHaveBeenCalled();
    expect(sessionCheck).not.toHaveBeenCalled();
    expect(append).not.toHaveBeenCalled();
  });

  it('uses the production session seam to deny unavailable or revoked admission before lookup', async () => {
    const revalidator = new StaffSessionRevalidator();
    const readCurrent = vi.spyOn(revalidator, 'readCurrent');
    sessionCheck.mockImplementationOnce((manager, session) =>
      revalidator.assertCurrent(manager, session),
    );
    await expect(reveal()).rejects.toMatchObject({ status: 403 });
    expect(readCurrent).toHaveBeenCalledTimes(1);
    expect(
      query.mock.calls.some(([sql]) => sql.includes('FROM "users" "customer"')),
    ).toBe(false);
    expect(append).not.toHaveBeenCalled();
  });

  it('denies restricted contexts before opening a transaction', () => {
    const restricted: AuthenticationContext = {
      kind: 'staff-restricted',
      intent: AuthenticationIntent.STAFF_MFA_RESTRICTED,
    };
    expect(() =>
      disclosures.revealCustomerContact(
        restricted,
        request,
        customerId,
        purpose,
      ),
    ).toThrow('Forbidden');
    expect(query).not.toHaveBeenCalled();
  });

  it.each(['audit insertion', 'commit'])(
    'withholds the protected view when %s fails',
    async (failure) => {
      const normalQuery = query.getMockImplementation()!;
      const error = new Error(`Test ${failure} failure`);
      query.mockImplementation(async (...args) => {
        const [sql] = args;
        if (
          failure === 'commit'
            ? sql === 'COMMIT'
            : sql.startsWith('INSERT INTO "audit_logs"')
        )
          throw error;
        return normalQuery(...args);
      });
      const resolved = vi.fn();
      await expect(reveal().then(resolved)).rejects.toBe(error);
      expect(resolved).not.toHaveBeenCalled();
      expect(query.mock.calls.map(([sql]) => sql).at(-1)).toBe('ROLLBACK');
    },
  );

  it('keeps a prepared disclosure pending until commit resolves', async () => {
    const normalQuery = query.getMockImplementation()!;
    let finishCommit!: (value: QueryResult) => void;
    let signalCommitStarted!: () => void;
    const commit = new Promise<QueryResult>((resolve) => {
      finishCommit = resolve;
    });
    const commitStarted = new Promise<void>((resolve) => {
      signalCommitStarted = resolve;
    });
    query.mockImplementation(async (...args) => {
      if (args[0] === 'COMMIT') {
        signalCommitStarted();
        return commit;
      }
      return normalQuery(...args);
    });
    const delivered = vi.fn();
    const pending = reveal().then(delivered);
    await commitStarted;
    expect(append).toHaveBeenCalledTimes(1);
    expect(delivered).not.toHaveBeenCalled();
    finishCommit(result([]));
    await pending;
    expect(delivered).toHaveBeenCalledWith(
      expect.objectContaining({ id: customerId }),
    );
  });
});
