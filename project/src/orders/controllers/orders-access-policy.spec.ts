import { Reflector } from '@nestjs/core';
import { describe, expect, it } from 'vitest';

import {
  AccessPolicy,
  AuthenticationIntent,
} from '../../auth/access-policy.js';
import { PermissionRegistry as P } from '../../permissions/permission-registry.js';
import { PermissionScope } from '../../roles/permission-scope.enum.js';
import { OrdersController } from './orders.controller.js';

describe('Orders controller access policies', () => {
  it('uses the global permission guard with OWN scope on every customer order route', () => {
    const reflector = new Reflector();
    const routes = [
      ['createDraft', P.ORDERS_CREATE.code],
      ['listOrders', P.ORDERS_READ.code],
      ['getOrderDetails', P.ORDERS_READ.code],
      ['getOrderTimeline', P.ORDERS_READ.code],
      ['updateDraft', P.ORDERS_UPDATE.code],
      ['deleteDraft', P.ORDERS_DRAFT_DELETE.code],
      ['restartDraft', P.ORDERS_DRAFT_DELETE.code],
    ] as const;
    for (const [method, code] of routes) {
      expect(
        reflector.get(AccessPolicy, OrdersController.prototype[method]),
      ).toEqual({
        kind: 'permission',
        intent: AuthenticationIntent.CUSTOMER_PROTECTED,
        code,
        scopes: [PermissionScope.OWN],
      });
    }
  });
});
