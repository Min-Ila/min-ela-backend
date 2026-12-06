import type { DataSource, EntityManager } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';

import type { JwtIdentity } from '../../auth/jwt-identity.interface.js';
import { PermissionRegistry as P } from '../../permissions/permission-registry.js';
import { OrderStatus } from '../enums/order-status.enum.js';
import type { OrdersService } from './orders.service.js';
import { OrderQuoteReader } from './order-quote-reader.js';

const ORDER = '00000000-0000-4000-8000-000000000002';
const CUSTOMER = '00000000-0000-4000-8000-000000000001';
const identity: JwtIdentity = {
  auth0Id: 'auth0|customer',
  clientId: 'client',
  issuedAt: 1,
  expiresAt: 2,
  tokenBinding: 'a'.repeat(64),
};

describe('OrderQuoteReader quote ownership boundary', () => {
  it('forwards the exact quote read permission to Orders', async () => {
    const orders = {
      getOwnedQuoteOrderReference: vi.fn().mockResolvedValue({
        orderId: ORDER,
        customerId: CUSTOMER,
      }),
    };
    const reader = new OrderQuoteReader(
      orders as unknown as OrdersService,
      {} as DataSource,
    );

    await expect(
      reader.readOwnedForPermission(ORDER, identity, P.QUOTES_READ.code),
    ).resolves.toEqual({ orderId: ORDER, customerId: CUSTOMER });
    expect(orders.getOwnedQuoteOrderReference).toHaveBeenCalledWith(
      identity,
      ORDER,
      P.QUOTES_READ.code,
    );
  });

  it('delegates rejection locking to Orders using the caller transaction', async () => {
    const manager = {} as EntityManager;
    const locked = {
      orderId: ORDER,
      customerId: CUSTOMER,
      version: 6,
      status: OrderStatus.AWAITING_APPROVAL,
    };
    const orders = {
      lockOwnedQuoteOrderForReject: vi.fn().mockResolvedValue(locked),
    };
    const reader = new OrderQuoteReader(
      orders as unknown as OrdersService,
      {} as DataSource,
    );

    await expect(
      reader.lockForReject(ORDER, identity, 6, manager),
    ).resolves.toEqual(locked);
    expect(orders.lockOwnedQuoteOrderForReject).toHaveBeenCalledWith(
      identity,
      ORDER,
      6,
      manager,
    );
  });
});
