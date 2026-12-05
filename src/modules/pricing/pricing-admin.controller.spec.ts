import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Response } from 'express';
import type { DataSource, EntityManager } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';

import {
  AccessPolicy,
  AuthenticationIntent,
} from '../../auth/access-policy.js';
import type { AuthRequest } from '../../auth/auth-request.interface.js';
import { PermissionRegistry as P } from '../../permissions/permission-registry.js';
import { PermissionScope } from '../../roles/permission-scope.enum.js';
import { RoleCode } from '../../roles/role-code.enum.js';
import { UserStatus } from '../../users/user-status.enum.js';
import { PricingAdminController } from './pricing-admin.controller.js';
import { PricingAdminGuard } from './pricing-admin.guard.js';
import type { PricingAdminQueries } from './pricing-admin-queries.js';
import type { PricingRateCommands } from './pricing-rate-commands.js';

const requestId = 'c3e1efc0-86a2-42fa-98db-2df190029402';
const actorId = '175a3282-e2fe-4445-a372-3e4c09cd423b';
const subject = 'auth0|pricing-admin';
const reflector = new Reflector();

const operations = [
  ['listPriceRates', P.PRICING_RATES_READ.code],
  ['create', P.PRICING_RATES_CREATE.code],
  ['replace', P.PRICING_RATES_REPLACE.code],
  ['retire', P.PRICING_RATES_RETIRE.code],
  ['listTaxRates', P.PRICING_TAXES_READ.code],
] as const;

function context(
  request: object,
  method: keyof PricingAdminController = 'listPriceRates',
) {
  return {
    getHandler: () => PricingAdminController.prototype[method],
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

const access = {
  userId: actorId,
  auth0Id: subject,
  roleId: 1,
  role: RoleCode.ADMIN,
  scope: PermissionScope.ALL,
  permission: P.PRICING_RATES_READ.code,
};
const identity = { auth0Id: subject, mfaVerified: true };
const authentication = {
  kind: 'staff-session',
  sessionId: 'fixture-session',
  account: {
    id: actorId,
    auth0Id: subject,
    roleId: access.roleId,
    role: { id: access.roleId, code: RoleCode.ADMIN },
    status: UserStatus.ACTIVE,
  },
};
const revalidateStaffWrite = vi.fn();
const staffRequest = { authentication, access, revalidateStaffWrite };

describe('Pricing administration authorization', () => {
  const guard = new PricingAdminGuard(reflector, true);
  it('closes all Pricing admission while its production policy is pending', () => {
    expect(() =>
      new PricingAdminGuard(reflector, false).canActivate(
        context(staffRequest),
      ),
    ).toThrow('Access denied');
  });

  it.each(operations)(
    'requires the exact ALL permission for %s',
    (method, permission) => {
      const handler = PricingAdminController.prototype[method];
      expect(reflector.get(AccessPolicy, handler)).toEqual({
        kind: 'permission',
        intent: AuthenticationIntent.STAFF_PROTECTED,
        code: permission,
        scopes: [PermissionScope.ALL],
      });
      expect(
        guard.canActivate(
          context(
            { ...staffRequest, access: { ...access, permission } },
            method,
          ),
        ),
      ).toBe(true);
    },
  );

  it.each([
    {},
    { identity, access },
    { authentication, access },
    { ...staffRequest, access: { ...access, role: RoleCode.CUSTOMER } },
    { ...staffRequest, access: { ...access, scope: PermissionScope.OWN } },
    {
      ...staffRequest,
      access: { ...access, permission: P.PRICING_RATES_CREATE.code },
    },
    { ...staffRequest, access: { ...access, auth0Id: 'other' } },
  ])('denies invalid access context', (request) => {
    expect(() => guard.canActivate(context(request))).toThrow('Access denied');
  });
});

describe('Pricing administration HTTP mapping', () => {
  const queries = {
    listPriceRates: vi.fn(),
    listTaxRates: vi.fn(),
  };
  const commands = { create: vi.fn(), replace: vi.fn(), retire: vi.fn() };
  const manager = {} as EntityManager;
  const source = {
    transaction: (run: (manager: EntityManager) => Promise<unknown>) =>
      run(manager),
  } as DataSource;
  const controller = new PricingAdminController(
    queries as unknown as PricingAdminQueries,
    commands as unknown as PricingRateCommands,
    source,
  );
  const request = staffRequest as unknown as AuthRequest;
  const response = { getHeader: () => requestId } as unknown as Response;

  it('maps pages to the documented envelope', async () => {
    const page = {
      items: [{ id: 'rate' }],
      page: 1,
      limit: 20,
      total: 1,
      totalPages: 1,
    };
    queries.listPriceRates.mockResolvedValueOnce(page);
    queries.listTaxRates.mockResolvedValueOnce(page);
    const expected = {
      data: page.items,
      meta: { page: 1, limit: 20, total: 1, totalPages: 1 },
      requestId,
    };
    await expect(
      controller.listPriceRates({ page: 1, limit: 20 }, request, response),
    ).resolves.toEqual(expected);
    await expect(
      controller.listTaxRates({ page: 1, limit: 20 }, request, response),
    ).resolves.toEqual(expected);
    expect(revalidateStaffWrite.mock.calls).toEqual([[manager], [manager]]);
  });

  it('withholds both rate histories if transaction-time revalidation fails', async () => {
    const denied = {
      ...staffRequest,
      revalidateStaffWrite: vi.fn().mockRejectedValue(new Error('Revoked')),
    } as unknown as AuthRequest;
    queries.listPriceRates.mockClear();
    queries.listTaxRates.mockClear();
    await expect(
      controller.listPriceRates({ page: 1, limit: 20 }, denied, response),
    ).rejects.toThrow('Revoked');
    await expect(
      controller.listTaxRates({ page: 1, limit: 20 }, denied, response),
    ).rejects.toThrow('Revoked');
    expect(queries.listPriceRates).not.toHaveBeenCalled();
    expect(queries.listTaxRates).not.toHaveBeenCalled();
  });

  it('passes server-owned actor and request IDs and the idempotency key', async () => {
    const input = { rateType: 'BOX_RENTAL_DAILY', amount: '20' };
    const rate = { id: 'new-rate' };
    commands.create.mockResolvedValueOnce(rate);
    await expect(
      controller.create(input, request, 'key-1', response),
    ).resolves.toEqual({ data: rate, requestId });
    expect(commands.create).toHaveBeenCalledWith(input, {
      actorId,
      subject,
      request: expect.objectContaining({ id: requestId }),
      idempotencyKey: 'key-1',
      revalidateAuthorization: revalidateStaffWrite,
    });
    commands.replace.mockResolvedValueOnce({
      retiredRateId: 'old',
      newRate: rate,
    });
    await expect(
      controller.replace('old', input, request, 'key-2', response),
    ).resolves.toEqual({
      data: { retiredRateId: 'old', newRate: rate },
      requestId,
    });
  });

  it('rejects unknown retirement body fields and never invokes the command', async () => {
    await expect(
      controller.retire(
        'id',
        { reason: 'replace', actorId },
        request,
        'key',
        response,
      ),
    ).rejects.toThrow('Invalid pricing administration input');
    expect(commands.retire).not.toHaveBeenCalled();
  });
});
