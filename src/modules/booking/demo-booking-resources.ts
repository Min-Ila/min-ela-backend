import { HttpStatus, Injectable } from '@nestjs/common';
import { BusinessException } from '../../common/exceptions/business.exception.js';
import { isFutureBookableWindow } from '../../common/time/bookable-window.js';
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
    if (!isFutureBookableWindow(window, now)) {
      throw new BusinessException(
        'BOOKING_WINDOW_UNAVAILABLE',
        'Choose a future valid time window.',
        HttpStatus.CONFLICT,
      );
    }
    return 'DEVELOPMENT_SIMULATED';
  }
}
