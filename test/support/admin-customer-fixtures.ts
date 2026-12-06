import { type ExecutionContext } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { DataSource } from 'typeorm';

import {
  AuthenticationIntent,
  type ProtectedAuthenticationIntent,
} from '../../project/src/auth/access-policy.js';
import { AccountAccessService } from '../../project/src/auth/account-access.service.js';
import type {
  AuthRequest,
  BearerIdentityContext,
} from '../../project/src/auth/auth-request.interface.js';
import { JwtAuthGuard } from '../../project/src/auth/jwt-auth.guard.js';
import type { JwtIdentity } from '../../project/src/auth/jwt-identity.interface.js';
import { JwtVerificationService } from '../../project/src/auth/jwt-verification.service.js';
import type { Environment } from '../../project/src/config/env.validation.js';
import { UsersService } from '../../project/src/users/users.service.js';
import {
  ElevatorType,
  PropertyType,
} from '../../project/src/geography/constants/address.enums.js';
import { Address } from '../../project/src/geography/entities/address.entity.js';
import { Area } from '../../project/src/geography/entities/area.entity.js';
import { DeliveryZone } from '../../project/src/geography/entities/delivery-zone.entity.js';
import { Governorate } from '../../project/src/geography/entities/governorate.entity.js';
import { RoleCode } from '../../project/src/roles/role-code.enum.js';
import { RoleEntity } from '../../project/src/roles/role.entity.js';
import { UserEntity } from '../../project/src/users/user.entity.js';
import { UserStatus } from '../../project/src/users/user-status.enum.js';
import {
  adminMigrations,
  connectEmptyTestDatabase,
  migrations,
  preAuditEnforcementMigrations,
} from './postgres.js';

const fixture = (
  sequence: number,
  role: RoleCode,
  firstName: string,
  lastName: string,
  status: UserStatus,
  day: string,
) => ({
  role,
  id: `10000000-0000-4000-8000-${String(sequence).padStart(12, '0')}`,
  auth0Id: `auth0|directory-fixture-${sequence}`,
  email: `directory-fixture-${sequence}@example.test`,
  phone: `+9639400000${String(sequence).padStart(2, '0')}`,
  firstName,
  lastName,
  status,
  createdAt: new Date(`2026-01-${day}T09:30:00Z`),
});

const { ADMIN, CUSTOMER, OPERATIONS } = RoleCode;
const { ACTIVE, SUSPENDED, DEACTIVATED } = UserStatus;

export const directoryFixtures = {
  active: fixture(2, CUSTOMER, 'Samer', 'Haddad', ACTIVE, '08'),
  suspended: fixture(3, CUSTOMER, 'ليلى', 'أحمد', SUSPENDED, '08'),
  deactivated: fixture(1, CUSTOMER, 'Nour', "O'Neil", DEACTIVATED, '07'),
  punctuation: fixture(4, CUSTOMER, 'Rates%_!\\End', 'Fixture', ACTIVE, '06'),
  similar: fixture(5, CUSTOMER, 'RatesXY!\\End', 'Fixture', ACTIVE, '05'),
  staff: fixture(6, OPERATIONS, 'Samer', 'Haddad', ACTIVE, '09'),
  admin: fixture(7, ADMIN, 'Admin', 'Fixture', ACTIVE, '10'),
};

export async function prepareAdminCustomerDatabase(
  database:
    | 'min_ela_admin_customer_test'
    | 'min_ela_admin_customer_http_test'
    | 'min_ela_admin_audit_test'
    | 'min_ela_admin_audit_http_test'
    | 'min_ela_admin_rbac_http_test'
    | 'min_ela_admin_geography_http_test'
    | 'min_ela_admin_catalog_http_test',
  seedHistoricalAudit?: (db: DataSource) => Promise<void>,
): Promise<DataSource> {
  const db = await connectEmptyTestDatabase(
    database,
    seedHistoricalAudit ? preAuditEnforcementMigrations : migrations,
  );
  try {
    await db.runMigrations();
    const roles = new Map(
      (await db.getRepository(RoleEntity).find()).map(({ code, id }) => [
        code,
        id,
      ]),
    );
    await db.getRepository(UserEntity).insert(
      Object.values(directoryFixtures).map(({ role, ...account }) => ({
        ...account,
        roleId: roles.get(role),
      })),
    );
    if (seedHistoricalAudit) {
      await seedHistoricalAudit(db);
      await db.destroy();
      // This fixture verifies the historical Admin Audit upgrade and its old rows.
      db.setOptions({ migrations: adminMigrations });
      await db.initialize();
      await db.runMigrations();
    }
    return db;
  } catch (error) {
    if (db.isInitialized) await db.destroy();
    throw error;
  }
}

export async function seedAdminCustomerAddresses(db: DataSource) {
  const governorate = await db.getRepository(Governorate).save({
    name: 'Disclosure fixture governorate',
    code: 'SY-ZZ',
    isActive: true,
  });
  const zone = await db.getRepository(DeliveryZone).save({
    name: 'Disclosure fixture zone',
    isServiceable: true,
  });
  const areaId = '9007199254740993';
  await db.getRepository(Area).insert({
    id: areaId,
    name: 'Disclosure fixture area',
    governorateId: governorate.id,
    deliveryZoneId: zone.id,
  });
  const older = '20000000-0000-4000-8000-000000000001';
  const latest = '20000000-0000-4000-8000-000000000002';
  const other = '20000000-0000-4000-8000-000000000003';
  const staff = '20000000-0000-4000-8000-000000000004';
  const createdAt = new Date('2026-01-02T15:04:05+03:00');
  const accessNotes = 'Private fixture instructions';
  const addressLine = 'Private fixture address';
  await db.getRepository(Address).insert(
    [
      { id: older, userId: directoryFixtures.active.id },
      { id: latest, userId: directoryFixtures.active.id },
      { id: other, userId: directoryFixtures.suspended.id },
      { id: staff, userId: directoryFixtures.staff.id },
    ].map((owner) => ({
      ...owner,
      areaId,
      label: 'Fixture',
      addressLine,
      building: 'Fixture building',
      floorNo: 2,
      elevatorType: ElevatorType.PASSENGER,
      propertyType: PropertyType.APARTMENT,
      latitude: 33.513807,
      longitude: 36.276528,
      accessNotes,
      createdAt,
      updatedAt: createdAt,
    })),
  );
  return {
    older,
    latest,
    other,
    staff,
    areaId,
    governorate,
    createdAt,
    accessNotes,
    addressLine,
  };
}

// Register test-owned sessions while keeping the global guard and persisted grant lookup.
export function adminStaffAdmission() {
  const admitted = new Map<
    BearerIdentityContext,
    { sessionId: string; account: UserEntity }
  >();
  const cookies = new Map<string, BearerIdentityContext>();

  return {
    attach(sessionId: string, account: UserEntity, identity: JwtIdentity) {
      const bearer = { kind: 'bearer-identity', identity } as const;
      const cookie = `__Host-staff_session=${sessionId}`;
      admitted.set(bearer, { sessionId, account });
      cookies.set(cookie, bearer);
      return cookie;
    },
    provider: {
      inject: [JwtVerificationService, UsersService, ConfigService],
      factory(
        jwt: JwtVerificationService,
        users: UsersService,
        config: ConfigService<Environment, true>,
      ) {
        const production = new AccountAccessService(
          new JwtAuthGuard(jwt),
          users,
          config,
        );
        return {
          selectCredential: production.selectCredential.bind(production),
          async verifyIdentity(
            context: ExecutionContext,
            intent: AuthenticationIntent,
            challengeWhenMissing?: boolean,
          ) {
            const { headers } = context
              .switchToHttp()
              .getRequest<AuthRequest>();
            if (
              intent === AuthenticationIntent.STAFF_PROTECTED &&
              headers.authorization === undefined &&
              headers.cookie !== undefined
            ) {
              const bearer = cookies.get(headers.cookie);
              if (bearer) return bearer;
            }
            return production.verifyIdentity(
              context,
              intent,
              challengeWhenMissing,
            );
          },
          async admitAccount(
            bearer: BearerIdentityContext,
            intent: ProtectedAuthenticationIntent,
          ) {
            if (intent === AuthenticationIntent.STAFF_PROTECTED) {
              const session = admitted.get(bearer);
              if (session)
                return { kind: 'staff-session', ...session } as const;
            }
            return production.admitAccount(bearer, intent);
          },
        };
      },
    },
  };
}
