import { randomUUID } from 'node:crypto';
import { IsNull, type DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AuditCorrelation } from '../../../project/src/audit/audit-event.js';
import {
  AuditLogEntity,
  WorkflowActorType,
} from '../../../project/src/audit/audit-log.entity.js';
import { projectAuditEvent } from '../../../project/src/audit/audit-projections.js';
import { AuditService } from '../../../project/src/audit/audit.service.js';
import { StaffSessionRevalidator } from '../../../project/src/auth/staff-session-revalidator.js';
import { AdminCustomerDirectoryService } from '../../../project/src/customer/admin-customer-directory.service.js';
import { AdminCustomerDisclosureService } from '../../../project/src/customer/admin-customer-disclosure.service.js';
import {
  contactSearchSchema,
  type DirectoryQuery,
} from '../../../project/src/customer/dto/admin-customer.dto.js';
import { AdminAddressReader } from '../../../project/src/geography/services/admin-address-reader.js';
import { CoverageService } from '../../../project/src/geography/services/coverage.service.js';
import { PermissionEntity } from '../../../project/src/permissions/permission.entity.js';
import { RolePermissionEntity } from '../../../project/src/roles/role-permission.entity.js';
import { RoleEntity } from '../../../project/src/roles/role.entity.js';
import { RolesService } from '../../../project/src/roles/roles.service.js';
import { UserEntity } from '../../../project/src/users/user.entity.js';
import { UserStatus } from '../../../project/src/users/user-status.enum.js';
import {
  directoryFixtures as fixture,
  prepareAdminCustomerDatabase,
  seedAdminCustomerAddresses,
} from '../../support/admin-customer-fixtures.js';

const purpose = { purpose: 'SECURITY_REVIEW' } as const;
const absentId = '10000000-0000-4000-8000-000000000099';

describe.skipIf(process.env.POSTGRES_TEST_PORT === undefined)(
  'Admin Customer reads (PostgreSQL)',
  () => {
    let db: DataSource;
    let directory: AdminCustomerDirectoryService;
    const list = (query: Partial<DirectoryQuery> = {}) =>
      directory.listCustomers({ page: 1, limit: 20, ...query });

    beforeAll(async () => {
      db = await prepareAdminCustomerDatabase('min_ela_admin_customer_test');
      directory = new AdminCustomerDirectoryService(
        db.getRepository(UserEntity),
      );
    });

    afterAll(async () => {
      if (db?.isInitialized) await db.destroy();
    });

    it('orders ties by id and counts all Customer statuses across pages', async () => {
      const expected = [
        fixture.suspended.id,
        fixture.active.id,
        fixture.deactivated.id,
        fixture.punctuation.id,
        fixture.similar.id,
      ];
      for (const page of [1, 2, 3]) {
        const result = await list({ page, limit: 2 });
        expect(result).toMatchObject({
          total: 5,
          page,
          limit: 2,
          totalPages: 3,
        });
        expect(result.items.map(({ id }) => id)).toEqual(
          expected.slice((page - 1) * 2, page * 2),
        );
      }
      expect(await list({ page: 1000, limit: 2 })).toEqual({
        items: [],
        total: 5,
        page: 1000,
        limit: 2,
        totalPages: 3,
      });
    });

    it.each([
      ['sAM', fixture.active.id],
      ['ADdaD', fixture.active.id],
      ['mer Ha', fixture.active.id],
      ['ليلى أحمد', fixture.suspended.id],
      ["o'neil", fixture.deactivated.id],
      ['rates%_!\\', fixture.punctuation.id],
    ])(
      'matches %s literally across the approved name fields',
      async (name, expectedId) => {
        const result = await list({ name });
        expect(result.total).toBe(1);
        expect(result.items.map(({ id }) => id)).toEqual([expectedId]);
      },
    );

    it('applies exact ID, name and status using AND to both page and total', async () => {
      const query = {
        id: fixture.suspended.id,
        name: 'ليلى',
        status: UserStatus.SUSPENDED,
      };
      const matching = await list(query);
      expect(matching.total).toBe(1);
      expect(matching.items.map(({ id }) => id)).toEqual([
        fixture.suspended.id,
      ]);
      for (const filters of [
        { ...query, status: UserStatus.ACTIVE },
        { ...query, name: 'Samer' },
        { ...query, id: fixture.active.id },
        { id: fixture.staff.id },
        { status: UserStatus.SUSPENDED, name: 'unmatched' },
      ]) {
        expect(await list(filters)).toEqual({
          items: [],
          total: 0,
          page: 1,
          limit: 20,
          totalPages: 0,
        });
      }
    });

    it('returns the safe projection and the same 404 for Staff, Admin and absent targets', async () => {
      const { id, firstName, lastName, status, createdAt } = fixture.suspended;
      await expect(directory.getCustomer(id)).resolves.toEqual({
        id,
        firstName,
        lastName,
        status,
        createdAt: createdAt.toISOString(),
        providerOperation: 'NONE',
      });
      for (const hidden of [
        fixture.staff.id,
        fixture.admin.id,
        '10000000-0000-4000-8000-000000000099',
      ]) {
        await expect(directory.getCustomer(hidden)).rejects.toMatchObject({
          status: 404,
          message: 'Not Found',
        });
      }
    });

    describe('Protected disclosures', () => {
      let disclosure: AdminCustomerDisclosureService;
      let authentication: {
        kind: 'staff-session';
        sessionId: string;
        account: UserEntity;
      };
      let addresses: Awaited<ReturnType<typeof seedAdminCustomerAddresses>>;
      const audit = new AuditService();
      const sessions = new StaffSessionRevalidator();
      const correlation = () =>
        AuditCorrelation.fromResponse({ getHeader: () => randomUUID() });
      const logs = () => db.getRepository(AuditLogEntity);

      beforeAll(async () => {
        addresses = await seedAdminCustomerAddresses(db);
        authentication = {
          kind: 'staff-session',
          sessionId: randomUUID(),
          account: await db
            .getRepository(UserEntity)
            .findOneByOrFail({ id: fixture.admin.id }),
        };
        vi.spyOn(sessions, 'assertCurrent').mockResolvedValue();
        disclosure = new AdminCustomerDisclosureService(
          db,
          new RolesService(
            db.getRepository(RoleEntity),
            db.getRepository(RolePermissionEntity),
          ),
          sessions,
          new AdminAddressReader(new CoverageService()),
          audit,
        );
      });

      it('commits exact normalized email/phone hits and a Staff-only miss as non-target Audit rows', async () => {
        for (const [kind, value, maskedContact] of [
          [
            'EMAIL',
            ` ${fixture.active.email.toUpperCase()} `,
            'd***@example.test',
          ],
          ['PHONE', '0940 000-002', '+963******0002'],
          ['EMAIL', fixture.staff.email, undefined],
        ] as const) {
          const request = correlation();
          const result = await disclosure.searchCustomerContact(
            authentication,
            request,
            contactSearchSchema.parse({ ...purpose, kind, value }),
          );
          expect(result.items).toEqual(
            maskedContact
              ? [
                  {
                    id: fixture.active.id,
                    firstName: fixture.active.firstName,
                    lastName: fixture.active.lastName,
                    status: fixture.active.status,
                    maskedContact,
                  },
                ]
              : [],
          );
          const row = await logs().findOneByOrFail({
            requestId: request.id,
            entityId: IsNull(),
          });
          expect(row).toMatchObject({
            action: 'CUSTOMER_CONTACT_SEARCHED',
            actorType: 'USER',
            actorId: fixture.admin.id,
            entityType: 'customer_contact_search',
            eventCategory: 'SECURITY',
            eventVersion: 1,
            purposeCode: 'CUSTOMER_CONTACT_SEARCH',
            beforeValue: null,
          });
          expect(row.afterValue).toEqual({
            ...purpose,
            kind,
            matched: maskedContact !== undefined,
          });
        }
      });

      it('reveals canonical contacts and persists only public purpose plus target attribution', async () => {
        const request = correlation();
        const { id, email, phone } = fixture.active;
        await expect(
          disclosure.revealCustomerContact(
            authentication,
            request,
            id,
            purpose,
          ),
        ).resolves.toEqual({ id, email, phone });
        const row = await logs().findOneByOrFail({ requestId: request.id });
        expect(row).toMatchObject({
          entityId: id,
          purposeCode: 'CUSTOMER_CONTACT_REVEAL',
          beforeValue: null,
        });
        expect(row.afterValue).toEqual(purpose);
      });

      it('counts only owned addresses and audits pages including an existing Customer with none', async () => {
        for (const [page, id] of [
          [1, addresses.latest],
          [2, addresses.older],
        ] as const) {
          const request = correlation();
          const view = await disclosure.readCustomerAddresses(
            authentication,
            request,
            fixture.active.id,
            { ...purpose, page, limit: 1 },
          );
          expect(view).toMatchObject({
            items: [
              {
                id,
                areaId: addresses.areaId,
                isCovered: true,
                createdAt: addresses.createdAt.toISOString(),
              },
            ],
            total: 2,
            page,
            limit: 1,
            totalPages: 2,
          });
          expect(view.items[0]).not.toHaveProperty('accessNotes');
          const row = await logs().findOneByOrFail({ requestId: request.id });
          expect(row).toMatchObject({
            entityId: fixture.active.id,
            purposeCode: 'CUSTOMER_ADDRESS_READ',
            beforeValue: null,
          });
          expect(row.afterValue).toEqual({ ...purpose, returnedCount: 1 });
        }
        const request = correlation();
        await expect(
          disclosure.readCustomerAddresses(
            authentication,
            request,
            fixture.similar.id,
            { ...purpose, page: 1, limit: 20 },
          ),
        ).resolves.toEqual({
          items: [],
          total: 0,
          page: 1,
          limit: 20,
          totalPages: 0,
        });
        expect(
          (await logs().findOneByOrFail({ requestId: request.id })).afterValue,
        ).toEqual({ ...purpose, returnedCount: 0 });
      });

      it('returns the same 404 without a disclosure Audit for absent and Staff targets', async () => {
        for (const id of [absentId, fixture.staff.id]) {
          const request = correlation();
          await expect(
            disclosure.revealCustomerContact(
              authentication,
              request,
              id,
              purpose,
            ),
          ).rejects.toMatchObject({ status: 404 });
          await expect(
            disclosure.readCustomerAddresses(authentication, request, id, {
              ...purpose,
              page: 1,
              limit: 20,
            }),
          ).rejects.toMatchObject({ status: 404 });
          expect(await logs().countBy({ requestId: request.id })).toBe(0);
        }
      });

      it.each(['foreign key', 'insert guard'] as const)(
        'rolls back an inserted Audit row on real %s failure and withholds the contact view',
        async (failure) => {
          const request = correlation();
          const original = audit.append.bind(audit);
          const append = vi
            .spyOn(audit, 'append')
            .mockImplementationOnce(async (manager, event) => {
              await original(manager, event);
              if (failure === 'insert guard') {
                await manager.insert(AuditLogEntity, {
                  ...projectAuditEvent(event),
                  purposeCode: null,
                });
                return;
              }
              if (event.action !== 'CUSTOMER_CONTACT_REVEALED')
                throw new Error('Expected a USER audit fixture');
              await original(manager, {
                ...event,
                principal: {
                  type: WorkflowActorType.USER,
                  actorId: randomUUID(),
                },
              });
            });
          try {
            await expect(
              disclosure.revealCustomerContact(
                authentication,
                request,
                fixture.active.id,
                purpose,
              ),
            ).rejects.toMatchObject({
              driverError: {
                code: failure === 'insert guard' ? '23514' : '23503',
              },
            });
            expect(await logs().countBy({ requestId: request.id })).toBe(0);
          } finally {
            append.mockRestore();
          }
        },
      );

      it('holds current actor and exact grant locks through the audited transaction', async () => {
        const request = correlation();
        const roleId = authentication.account.roleId;
        const definition = await db
          .getRepository(PermissionEntity)
          .findOneByOrFail({ code: 'customers.contacts.reveal' });
        const scopeCheck = vi
          .mocked(sessions.assertCurrent)
          .mockImplementationOnce(async () => {
            await expect(
              db.transaction((manager) =>
                manager
                  .getRepository(UserEntity)
                  .createQueryBuilder('account')
                  .where({ id: fixture.admin.id })
                  .setLock('pessimistic_write')
                  .setOnLocked('nowait')
                  .getOne(),
              ),
            ).rejects.toMatchObject({ driverError: { code: '55P03' } });
            await expect(
              db.transaction((manager) =>
                manager
                  .getRepository(RolePermissionEntity)
                  .createQueryBuilder('rp')
                  .where({ roleId, permissionId: definition.id })
                  .setLock('pessimistic_write')
                  .setOnLocked('nowait')
                  .getOne(),
              ),
            ).rejects.toMatchObject({ driverError: { code: '55P03' } });
          });
        scopeCheck.mockClear();
        await expect(
          disclosure.revealCustomerContact(
            authentication,
            request,
            fixture.active.id,
            purpose,
          ),
        ).resolves.toMatchObject({ id: fixture.active.id });
        expect(scopeCheck).toHaveBeenCalledTimes(1);
        expect(await logs().countBy({ requestId: request.id })).toBe(1);
      });
    });
  },
);
