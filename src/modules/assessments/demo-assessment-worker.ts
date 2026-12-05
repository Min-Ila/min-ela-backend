import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { BusinessException } from '../../common/exceptions/business.exception.js';
import { DemoCustomerFlowPolicy } from '../../demo/demo-customer-flow.policy.js';
import { OrderQuoteReader } from '../../orders/services/order-quote-reader.js';
import { OrdersService } from '../../orders/services/orders.service.js';
import { FurnitureQuoteIssuance } from '../quotes/furniture-quote-issuance.js';

/**
 * Development-only polling worker. The pending order marker is the durable
 * work record: no customer token, staff principal, Redis queue or in-memory
 * approval is necessary. Both quote and result commit under the order lock.
 */
@Injectable()
export class DemoAssessmentWorker
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(DemoAssessmentWorker.name);
  private timer?: ReturnType<typeof setInterval>;
  private running?: Promise<void>;
  private cursor?: string;
  private stopped = false;

  constructor(
    private readonly policy: DemoCustomerFlowPolicy,
    private readonly orders: OrdersService,
    private readonly reader: OrderQuoteReader,
    private readonly issuance: FurnitureQuoteIssuance,
  ) {}

  onApplicationBootstrap(): void {
    if (!this.policy.isEnabled()) return;
    this.timer = setInterval(() => {
      void this.runOnce();
    }, 3000);
    this.timer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearInterval(this.timer);
    await this.running;
  }

  runOnce(): Promise<void> {
    if (this.stopped || !this.policy.isEnabled()) return Promise.resolve();
    // Never overlap batches in the same process. Concurrent processes are
    // safe through the final transaction's version and marker checks.
    if (!this.running) {
      this.running = this.processBatch().finally(() => {
        this.running = undefined;
      });
    }
    return this.running;
  }

  private async processBatch(): Promise<void> {
    try {
      const jobs = await this.orders.listDemoAssessmentJobs(this.cursor);
      for (const job of jobs) {
        if (this.stopped) break;
        try {
          await this.issuance.issueAssessmentQuote(job, this.reader);
        } catch (error) {
          // Keep the persisted pending request for the next polling pass.
          const code =
            error instanceof BusinessException
              ? error.code
              : 'ASSESSMENT_PROCESSING_FAILED';
          this.logger.warn(`Assessment processing deferred: ${code}`);
        }
        this.cursor = job.orderId;
      }
      if (!jobs.length) this.cursor = undefined;
    } catch {
      this.logger.warn('Assessment queue read failed; will retry.');
    }
  }
}
