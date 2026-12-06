import type { ConfigService } from '@nestjs/config';
import type { DataSource } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';

import { AuditCorrelation } from '../../../project/src/audit/audit-event.js';
import { AuditLogEntity } from '../../../project/src/audit/audit-log.entity.js';
import { AuditService } from '../../../project/src/audit/audit.service.js';
import type { Auth0Service } from '../../../project/src/auth0/auth0.service.js';
import type { Environment } from '../../../project/src/config/env.validation.js';
import { CustomerService } from '../../../project/src/customer/customer.service.js';
import type { IdempotencyService } from '../../../project/src/idempotency/idempotency.service.js';
import type { OtpService } from '../../../project/src/otp/otp.service.js';
import { RoleCode } from '../../../project/src/roles/role-code.enum.js';
import type { RolesService } from '../../../project/src/roles/roles.service.js';
import { UserStatus } from '../../../project/src/users/user-status.enum.js';
import type { UsersService } from '../../../project/src/users/users.service.js';

describe('Customer provisioning audit', () => {
  const identity = {
    auth0Id: 'auth0|fixture',
    clientId: 'customer',
    connection: 'customer-connection',
    issuedAt: 1,
    expiresAt: 2,
    tokenBinding: 'fixture-binding',
  };
  const request = AuditCorrelation.fromResponse({
    getHeader: () => 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  });
  const input = {
    firstName: 'Test',
    lastName: 'Customer',
    phone: '+963912345678',
  };
  const role = { id: 2, code: RoleCode.CUSTOMER, name: 'Customer' };
  const user = {
    ...input,
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    email: 'fixture@example.test',
    role,
    status: UserStatus.ACTIVE,
  };

  function fixture(replay = false) {
    const configValues = {
      AUTH0_CUSTOMER_CLIENT_IDS: [identity.clientId],
      AUTH0_CUSTOMER_CLIENT_CONNECTIONS: {
        [identity.clientId]: [identity.connection],
      },
    };
    const config = {
      getOrThrow: (key: keyof typeof configValues) => configValues[key],
    };
    const auth0 = {
      findUserById: vi.fn().mockResolvedValue({
        auth0Id: identity.auth0Id,
        blocked: false,
        emailVerified: true,
        email: user.email,
        identities: [
          {
            connection: identity.connection,
            provider: 'auth0',
            userId: 'fixture',
          },
        ],
      }),
    } as unknown as Auth0Service;
    const otp = {
      claimRegistrationPhone: vi
        .fn()
        .mockResolvedValue({ proofId: 'fixture-proof' }),
      assertRegistrationPhoneClaim: vi.fn(),
      finishRegistrationPhoneClaim: vi.fn(),
    };
    const users = {
      findByAuth0Id: vi.fn().mockResolvedValue(replay ? user : null),
      createAccount: vi.fn().mockResolvedValue(user),
    };
    const roles = { getByCodeOrThrow: vi.fn().mockResolvedValue(role) };
    const idempotency = {
      identify: vi.fn(),
      begin: vi.fn().mockResolvedValue({ id: 'attempt', userId: user.id }),
      assertMatchingRequest: vi.fn(),
      response: vi.fn().mockReturnValue(replay ? { status: 201 } : null),
      recordProofConsumption: vi.fn(),
      complete: vi.fn(),
    };
    const manager = {
      queryRunner: { isTransactionActive: true },
      query: vi.fn(),
      insert: vi.fn(),
    };
    const runner = {
      manager,
      isTransactionActive: true,
      connect: vi.fn(),
      startTransaction: vi.fn(),
      commitTransaction: vi.fn(),
      rollbackTransaction: vi.fn(),
      release: vi.fn().mockResolvedValue(undefined),
    };
    const service = new CustomerService(
      config as unknown as ConfigService<Environment, true>,
      auth0,
      otp as unknown as OtpService,
      users as unknown as UsersService,
      roles as unknown as RolesService,
      new AuditService(),
      idempotency as unknown as IdempotencyService,
      { createQueryRunner: () => runner } as unknown as DataSource,
    );
    return {
      manager,
      runner,
      users,
      provision: () => service.provision(identity, 'key', input, request),
    };
  }

  it('audits registration with the new local actor and safe outcome', async () => {
    const { provision, manager, runner } = fixture();
    await expect(provision()).resolves.toMatchObject({
      status: 201,
      body: { id: user.id },
    });
    expect(manager.insert).toHaveBeenCalledExactlyOnceWith(
      AuditLogEntity,
      expect.objectContaining({
        action: 'USER_CREATED',
        actorId: user.id,
        entityId: user.id,
        requestId: request.id,
        eventCategory: 'SECURITY',
        eventVersion: 1,
        beforeValue: null,
        afterValue: { role: RoleCode.CUSTOMER, status: UserStatus.ACTIVE },
      }),
    );
    expect(runner.commitTransaction).toHaveBeenCalledOnce();
  });

  it('does not create a second account or audit on idempotent replay', async () => {
    const { provision, manager, users } = fixture(true);
    await expect(provision()).resolves.toMatchObject({
      status: 201,
      body: { id: user.id },
    });
    expect(users.createAccount).not.toHaveBeenCalled();
    expect(manager.insert).not.toHaveBeenCalled();
  });

  it('aborts registration and requests rollback when Audit insertion fails', async () => {
    const { provision, manager, runner } = fixture();
    const failure = new Error('Audit insert failed');
    manager.insert.mockRejectedValueOnce(failure);

    await expect(provision()).rejects.toBe(failure);
    expect(runner.commitTransaction).not.toHaveBeenCalled();
    expect(runner.rollbackTransaction).toHaveBeenCalledOnce();
  });
});
