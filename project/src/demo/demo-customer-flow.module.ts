import { Module } from '@nestjs/common';
import { DemoCustomerFlowPolicy } from './demo-customer-flow.policy.js';

@Module({
  providers: [DemoCustomerFlowPolicy],
  exports: [DemoCustomerFlowPolicy],
})
export class DemoCustomerFlowModule {}
