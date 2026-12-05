import { ConfigService } from '@nestjs/config';
import { describe, expect, it, vi } from 'vitest';
import { DemoCustomerFlowPolicy } from '../../demo/demo-customer-flow.policy.js';
import type { OrderQuoteReader } from '../../orders/services/order-quote-reader.js';
import type { OrdersService } from '../../orders/services/orders.service.js';
import type { FurnitureQuoteIssuance } from '../quotes/furniture-quote-issuance.js';
import { DemoAssessmentWorker } from './demo-assessment-worker.js';

const job = { orderId: 'order1', customerId: 'customer1', expectedVersion: 6 };
const other = { ...job, orderId: 'order2' };

function setup(enabled = true) {
  const orders = {
    listDemoAssessmentJobs: vi.fn().mockResolvedValue([job, other]),
  };
  const reader = {} as OrderQuoteReader;
  const issuance = { issueAssessmentQuote: vi.fn().mockResolvedValue({}) };
  const worker = new DemoAssessmentWorker(
    new DemoCustomerFlowPolicy(
      new ConfigService({ NODE_ENV: 'test', DEMO_CUSTOMER_FLOW: enabled }),
    ),
    orders as unknown as OrdersService,
    reader,
    issuance as unknown as FurnitureQuoteIssuance,
  );
  return { worker, orders, reader, issuance };
}
describe('Server-driven development inspection processing', () => {
  it('processes persistent requests without a customer token, retries failures, and does not overlap batches', async () => {
    const c = setup();
    c.issuance.issueAssessmentQuote.mockRejectedValueOnce(
      new Error('OSRM stopped'),
    );
    const first = c.worker.runOnce();
    expect(c.worker.runOnce()).toBe(first);
    await first;
    expect(c.issuance.issueAssessmentQuote).toHaveBeenNthCalledWith(
      1,
      job,
      c.reader,
    );
    expect(c.issuance.issueAssessmentQuote).toHaveBeenNthCalledWith(
      2,
      other,
      c.reader,
    );
    c.orders.listDemoAssessmentJobs.mockResolvedValueOnce([]);
    await c.worker.runOnce();
    expect(c.orders.listDemoAssessmentJobs).toHaveBeenLastCalledWith(
      other.orderId,
    );
    c.orders.listDemoAssessmentJobs.mockResolvedValueOnce([job]);
    await c.worker.runOnce();
    expect(c.orders.listDemoAssessmentJobs).toHaveBeenLastCalledWith(undefined);
    expect(c.issuance.issueAssessmentQuote).toHaveBeenLastCalledWith(
      job,
      c.reader,
    );
    await c.worker.onModuleDestroy();
    await c.worker.runOnce();
    expect(c.orders.listDemoAssessmentJobs).toHaveBeenCalledTimes(3);
  });

  it('starts polling automatically without a customer request and stops its timer on shutdown', async () => {
    vi.useFakeTimers();
    const c = setup();
    try {
      c.worker.onApplicationBootstrap();
      expect(c.orders.listDemoAssessmentJobs).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(3000);
      expect(c.issuance.issueAssessmentQuote).toHaveBeenCalledWith(
        job,
        c.reader,
      );
      await c.worker.onModuleDestroy();
      await vi.advanceTimersByTimeAsync(9000);
      expect(c.orders.listDemoAssessmentJobs).toHaveBeenCalledTimes(1);
    } finally {
      await c.worker.onModuleDestroy();
      vi.useRealTimers();
    }
  });

  it('never starts work with the flag disabled', async () => {
    const c = setup(false);
    c.worker.onApplicationBootstrap();
    await c.worker.runOnce();
    expect(c.orders.listDemoAssessmentJobs).not.toHaveBeenCalled();
    expect(c.issuance.issueAssessmentQuote).not.toHaveBeenCalled();
    await c.worker.onModuleDestroy();
  });
});
