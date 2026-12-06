import type { ConfigService } from '@nestjs/config';
import { describe, expect, it } from 'vitest';
import type { Environment } from '../config/env.validation.js';
import {
  DemoCustomerFlowPolicy,
  isDemoCustomerFlowEnabled,
} from './demo-customer-flow.policy.js';

describe('DemoCustomerFlowPolicy', () => {
  it.each([
    ['development', 'true', true],
    ['test', 'true', true],
    ['production', 'true', false],
    ['development', 'false', false],
    ['development', undefined, false],
    [undefined, 'true', false],
  ] as const)(
    'mounts only by explicit non-production opt-in (%s, %s)',
    (NODE_ENV, DEMO_CUSTOMER_FLOW, expected) => {
      expect(isDemoCustomerFlowEnabled({ NODE_ENV, DEMO_CUSTOMER_FLOW })).toBe(
        expected,
      );
    },
  );

  it.each([
    ['development', true, true],
    ['test', true, true],
    ['production', true, false],
    ['development', false, false],
  ] as const)(
    'enforces the validated runtime gate (%s, %s)',
    (env, enabled, expected) => {
      const policy = new DemoCustomerFlowPolicy({
        getOrThrow: (key: string) => (key === 'NODE_ENV' ? env : enabled),
      } as unknown as ConfigService<Environment, true>);
      if (expected) expect(() => policy.assertEnabled()).not.toThrow();
      else expect(() => policy.assertEnabled()).toThrow('disabled');
    },
  );
});
