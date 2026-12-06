import { Module } from '@nestjs/common';

import { IdempotencyService } from './idempotency.service.js';
import { InternalStaffReceipts } from './internal-staff-receipts.js';

@Module({
  providers: [IdempotencyService, InternalStaffReceipts],
  exports: [IdempotencyService, InternalStaffReceipts],
})
export class IdempotencyModule {}
