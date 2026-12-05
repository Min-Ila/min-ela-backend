import { HttpStatus, Injectable } from '@nestjs/common';
import { BusinessException } from '../../common/exceptions/business.exception.js';
import { DemoCustomerFlowPolicy } from '../../demo/demo-customer-flow.policy.js';

/** Development-only substitution, not a reservation or staff assignment. */
@Injectable()
export class DemoBookingResources {
  constructor(private readonly demo: DemoCustomerFlowPolicy) {}

  confirm(
    window: { startAt: string; endAt: string },
    now: Date,
  ): 'DEVELOPMENT_SIMULATED' {
    this.demo.assertEnabled();
    if (!(
      Date.parse(window.startAt) > now.getTime() &&
      Date.parse(window.endAt) > Date.parse(window.startAt)
    )) {
      throw new BusinessException(
        'BOOKING_WINDOW_UNAVAILABLE',
        'Choose a future valid time window.',
        HttpStatus.CONFLICT,
      );
    }
    return 'DEVELOPMENT_SIMULATED';
  }
}
