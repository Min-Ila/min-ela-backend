import { describe, expect, it } from 'vitest';
import { demoStorageTarget } from './demo-storage-price.js';

describe('development storage selection', () => {
  const selection = {
    storageStartDate: '2098-12-01',
    storageEndDate: '2098-12-04',
    storageDays: 3,
  };
  it('uses duration and a fixed, traceable daily amount', () => {
    expect(demoStorageTarget(selection, true)).toMatchObject({
      charge: { kind: 'TEMPORARY_STORAGE', exactAmount: '600.0000' },
      terms: { billing_days: 3, daily_rate: { amount: '200.0000' } },
    });
  });
  it('does not add charges when storage is not requested', () => {
    expect(demoStorageTarget(undefined, true)).toBeUndefined();
  });
  it('never uses the fixture outside the opt-in flow', () => {
    expect(() => demoStorageTarget(selection, false)).toThrow();
  });
  it.each([
    { ...selection, storageDays: 4 },
    { ...selection, storageEndDate: '2098-12-01' },
    { ...selection, storageStartDate: '2098-02-30' },
  ])('rejects inconsistent dates/duration: %j', (invalid) => {
    expect(() => demoStorageTarget(invalid, true)).toThrow();
  });
});
