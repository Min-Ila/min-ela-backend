import { ConfigService } from '@nestjs/config';
import { describe, expect, it, vi } from 'vitest';
import { DemoCustomerFlowPolicy } from '../../demo/demo-customer-flow.policy.js';
import type { DemoOrderExecutionService } from '../../orders/services/demo-order-execution.service.js';
import { DemoOrderExecutionWorker } from './demo-order-execution.worker.js';

function fixture(enabled = true) {
  const job = { id: 'order1', version: 6 };
  const other = { id: 'order2', version: 2 };
  const execution = {
    listReady: vi.fn().mockResolvedValue([job, other]),
    advance: vi.fn().mockResolvedValue(true),
  };
  const worker = new DemoOrderExecutionWorker(
    new DemoCustomerFlowPolicy(
      new ConfigService({ NODE_ENV: 'test', DEMO_CUSTOMER_FLOW: enabled }),
    ),
    execution as unknown as DemoOrderExecutionService,
  );
  return { job, other, execution, worker };
}

describe('Demo execution polling worker', () => {
  it('polls without an HTTP request and stops cleanly', async () => {
    vi.useFakeTimers();
    const c = fixture();
    try {
      c.worker.onApplicationBootstrap();
      await vi.advanceTimersByTimeAsync(3000);
      expect(c.execution.advance).toHaveBeenCalledWith(c.job);
      expect(c.execution.advance).toHaveBeenCalledWith(c.other);
      await c.worker.onModuleDestroy();
      await vi.advanceTimersByTimeAsync(9000);
      expect(c.execution.listReady).toHaveBeenCalledTimes(1);
    } finally {
      await c.worker.onModuleDestroy();
      vi.useRealTimers();
    }
  });

  it('avoids overlapping batches and continues past failures', async () => {
    const c = fixture();
    c.execution.advance.mockRejectedValueOnce(new Error('temporary'));
    const running = c.worker.runOnce();
    expect(c.worker.runOnce()).toBe(running);
    await running;
    expect(c.execution.advance).toHaveBeenCalledTimes(2);
    c.execution.listReady.mockResolvedValueOnce([]);
    await c.worker.runOnce();
    expect(c.execution.listReady).toHaveBeenLastCalledWith(c.other.id);
    await c.worker.runOnce();
    expect(c.execution.listReady).toHaveBeenLastCalledWith(undefined);
  });

  it('does not query when disabled', async () => {
    const c = fixture(false);
    c.worker.onApplicationBootstrap();
    await c.worker.runOnce();
    expect(c.execution.listReady).not.toHaveBeenCalled();
    await c.worker.onModuleDestroy();
  });
});
