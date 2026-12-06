import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { DemoCustomerFlowPolicy } from '../../demo/demo-customer-flow.policy.js';
import { DemoOrderExecutionService } from '../../orders/services/demo-order-execution.service.js';
import { DEMO_EXECUTION_POLL_MS } from '../../orders/services/demo-order-execution.js';

/** No customer-facing mutation; state advances independently of GET polling. */
@Injectable()
export class DemoOrderExecutionWorker
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(DemoOrderExecutionWorker.name);
  private timer?: ReturnType<typeof setInterval>;
  private running?: Promise<void>;
  private cursor?: string;
  private stopped = false;

  constructor(
    private readonly demo: DemoCustomerFlowPolicy,
    private readonly execution: DemoOrderExecutionService,
  ) {}

  onApplicationBootstrap() {
    if (!this.demo.isEnabled()) return;
    this.timer = setInterval(() => {
      void this.runOnce();
    }, DEMO_EXECUTION_POLL_MS);
    this.timer.unref();
  }

  async onModuleDestroy() {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    await this.running;
  }

  runOnce(): Promise<void> {
    if (this.stopped || !this.demo.isEnabled()) return Promise.resolve();
    if (!this.running)
      this.running = this.processBatch().finally(() => {
        this.running = undefined;
      });
    return this.running;
  }

  private async processBatch() {
    try {
      const jobs = await this.execution.listReady(this.cursor);
      for (const job of jobs) {
        if (this.stopped) break;
        try {
          await this.execution.advance(job);
        } catch {
          this.logger.warn('Demo order execution deferred; will retry.');
        }
        this.cursor = job.id;
      }
      if (!jobs.length) this.cursor = undefined;
    } catch {
      this.logger.warn('Demo order execution queue read failed; will retry.');
    }
  }
}
