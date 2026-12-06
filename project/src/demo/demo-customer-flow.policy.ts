import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { BusinessException } from '../common/exceptions/business.exception.js';
import type { Environment } from '../config/env.validation.js';

/** Explicit opt-in. Neither an unset NODE_ENV nor an unset flag enables demo. */
export function isDemoCustomerFlowEnabled(env: NodeJS.ProcessEnv): boolean {
  return (
    (env.NODE_ENV === 'development' || env.NODE_ENV === 'test') &&
    env.DEMO_CUSTOMER_FLOW === 'true'
  );
}

@Injectable()
export class DemoCustomerFlowPolicy {
  constructor(private readonly config: ConfigService<Environment, true>) {}

  isEnabled(): boolean {
    const environment = this.config.getOrThrow('NODE_ENV', { infer: true });
    return (
      (environment === 'development' || environment === 'test') &&
      this.config.getOrThrow('DEMO_CUSTOMER_FLOW', { infer: true }) === true
    );
  }

  /** Runtime fence in addition to conditional HTTP registration. */
  assertEnabled(): void {
    if (!this.isEnabled()) {
      throw new BusinessException(
        'DEMO_CUSTOMER_FLOW_DISABLED',
        'The development customer flow is disabled.',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
  }
}
