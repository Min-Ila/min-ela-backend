import { randomUUID } from 'node:crypto';
import { HttpStatus } from '@nestjs/common';
import { BusinessException } from '../../common/exceptions/business.exception.js';
import type { QuoteStorageSelection } from '../../orders/services/order-quote-reader.types.js';
import { calculateStorageDays } from '../../orders/validators/draft-storage.js';
import { asFourDecimals, quoteMoney } from './furniture-quote-lines.js';

// A server-owned development fixture, NOT an approved production tariff.
// No fake staff actor, price_rates entry, warehouse or storage reservation.
export const DEMO_STORAGE_DAILY_RATE = '200.0000';
export const DEMO_STORAGE_POLICY_VERSION = 'storage-demo-v1';

export function demoStorageTarget(
  selection: QuoteStorageSelection | undefined,
  enabled: boolean,
) {
  if (!selection) return undefined;
  if (!enabled)
    throw new BusinessException(
      'MANUAL_PRICE_REQUIRED',
      'Temporary storage requires manual pricing.',
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  const days = calculateStorageDays(
    selection.storageStartDate,
    selection.storageEndDate,
  );
  if (days === null || days !== selection.storageDays)
    throw new BusinessException(
      'QUOTE_PRICING_MISMATCH',
      'Invalid storage duration.',
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  const dailyRate = asFourDecimals(DEMO_STORAGE_DAILY_RATE);
  if (dailyRate === null) throw new Error('Invalid development storage rate');
  const amount = quoteMoney(BigInt(days) * dailyRate);
  return {
    id: randomUUID(),
    charge: { kind: 'TEMPORARY_STORAGE', exactAmount: amount },
    terms: {
      schema_version: 1,
      initial_period: {
        start_date: selection.storageStartDate,
        end_date: selection.storageEndDate,
      },
      billing_days: days,
      initial_total: { amount, currency_code: 'SYP' },
      daily_rate: {
        amount: DEMO_STORAGE_DAILY_RATE,
        currency_code: 'SYP',
        pricing_unit: 'PER_DAY',
      },
      pricing_provenance: {
        initial_total_source: 'DEVELOPMENT_SIMULATED',
        policy_version: DEMO_STORAGE_POLICY_VERSION,
        duration_rule: 'CALENDAR_END_EXCLUSIVE',
      },
    },
  } as const;
}
export type DemoStorageTarget = NonNullable<
  ReturnType<typeof demoStorageTarget>
>;
