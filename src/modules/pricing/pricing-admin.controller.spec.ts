import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Response } from 'express';
import { describe, expect, it, vi } from 'vitest';

import { AccessPolicy } from '../../auth/access-policy.js';
import type { AuthRequest } from '../../auth/auth-request.interface.js';
import { PermissionRegistry as P } from '../../permissions/permission-registry.js';
import { PermissionScope } from '../../roles/permission-scope.enum.js';
import { RoleCode } from '../../roles/role-code.enum.js';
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

function context(request: object, method: keyof PricingAdminController = 'listPriceRates') {
  return {
    getHandler: () => PricingAdminController.prototype[method],
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
}

const access = {
  userId: actorId,
  auth0Id: subject,
  role: RoleCode.ADMIN,
  scope: PermissionScope.ALL,
  permission: P.PRICING_RATES_READ.code,
};
const identity = { auth0Id: subject, mfaVerified: true };

describe('Pricing administration authorization', () => {
  const guard = new PricingAdminGuard(reflector);
  it.each(operations)('requires the exact ALL permission for %s', (method, permission) => {
    const handler = PricingAdminController.prototype[method];
    expect(reflector.get(AccessPolicy, handler)).toEqual({
      kind: 'permission', code: permission, scopes: [PermissionScope.ALL],
    });
    expect(guard.canActivate(context({ identity, access: { ...access, permission } }, method))).toBe(true);
  });

  it.each([
    {},
    { identity },
    { identity, access: { ...access, role: RoleCode.CUSTOMER } },
    { identity, access: { ...access, scope: PermissionScope.OWN } },
    { identity, access: { ...access, permission: P.PRICING_RATES_CREATE.code } },
    { identity: { ...identity, auth0Id: 'other' }, access },
  ])('denies invalid access context', (request) => {
    expect(() => guard.canActivate(context(request))).toThrow('Access denied');
  });

  it.each([undefined, false, 'true'])('requires verified MFA, not %s', (mfaVerified) => {
    expect(() => guard.canActivate(context({ identity: { auth0Id: subject, mfaVerified }, access }))).toThrow('Verified MFA is required');
  });
});

describe('Pricing administration HTTP mapping', () => {
  const queries = {
    listPriceRates: vi.fn(),
    listTaxRates: vi.fn(),
  };
  const commands = { create: vi.fn(), replace: vi.fn(), retire: vi.fn() };
  const controller = new PricingAdminController(
    queries as unknown as PricingAdminQueries,
    commands as unknown as PricingRateCommands,
  );
  const request = { identity, access } as unknown as AuthRequest;
  const response = { getHeader: () => requestId } as unknown as Response;

  it('maps pages to the documented envelope', async () => {
    const page = { items: [{ id: 'rate' }], page: 1, limit: 20, total: 1, totalPages: 1 };
    queries.listPriceRates.mockResolvedValueOnce(page);
    queries.listTaxRates.mockResolvedValueOnce(page);
    const expected = { data: page.items, meta: { page: 1, limit: 20, total: 1, totalPages: 1 }, requestId };
    await expect(controller.listPriceRates({ page: 1, limit: 20 }, response)).resolves.toEqual(expected);
    await expect(controller.listTaxRates({ page: 1, limit: 20 }, response)).resolves.toEqual(expected);
  });

  it('passes server-owned actor and request IDs and the idempotency key', async () => {
    const input = { rateType: 'BOX_RENTAL_DAILY', amount: '20' };
    const rate = { id: 'new-rate' };
    commands.create.mockResolvedValueOnce(rate);
    await expect(controller.create(input, request, 'key-1', response)).resolves.toEqual({ data: rate, requestId });
    expect(commands.create).toHaveBeenCalledWith(input, { actorId, subject, requestId, idempotencyKey: 'key-1' });
    commands.replace.mockResolvedValueOnce({ retiredRateId: 'old', newRate: rate });
    await expect(controller.replace('old', input, request, 'key-2', response)).resolves.toEqual({
      data: { retiredRateId: 'old', newRate: rate }, requestId,
    });
  });

  it('rejects unknown retirement body fields and never invokes the command', async () => {
    await expect(controller.retire('id', { reason: 'replace', actorId }, request, 'key', response)).rejects.toThrow('Invalid pricing administration input');
    expect(commands.retire).not.toHaveBeenCalled();
  });
});
