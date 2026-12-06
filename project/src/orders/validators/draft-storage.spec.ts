import { describe, expect, it } from 'vitest';
import { readDraftConfig } from '../services/draft-request-config.js';
import {
  calculateStorageDays,
  checkStorageRequirements,
  mergeDraftStorage,
  projectDraftStorage,
  validateStoragePatch,
} from './draft-storage.js';

const now = new Date('2026-12-01T21:30:00Z'); // Dec 2 in Damascus.

describe('storage calendar dates', () => {
  it('calculates exclusive calendar duration across months and leap days', () => {
    expect(calculateStorageDays('2026-12-10', '2026-12-13')).toBe(3);
    expect(calculateStorageDays('2028-02-28', '2028-03-01')).toBe(2);
    expect(calculateStorageDays('2026-12-10', '2026-12-10')).toBeNull();
    expect(calculateStorageDays('2026-02-30', '2026-03-02')).toBeNull();
  });

  it('rejects past or reversed dates on a changed field, but allows a partial date and reports stale saved dates', () => {
    expect(
      validateStoragePatch(
        undefined,
        { requested: true, storageStartDate: '2026-12-01' },
        now,
      ),
    ).toMatchObject([{ code: 'STORAGE_START_IN_PAST' }]);
    expect(
      validateStoragePatch(
        undefined,
        { requested: true, storageStartDate: '2026-12-02' },
        now,
      ),
    ).toEqual([]);
    const current = {
      requested: true as const,
      storageStartDate: '2026-12-03',
    };
    expect(
      validateStoragePatch(
        current,
        { requested: true, storageEndDate: '2026-12-02' },
        now,
      ).map((i) => i.code),
    ).toEqual(['STORAGE_END_NOT_FUTURE', 'STORAGE_DATES_OUT_OF_ORDER']);
    const stale = { requested: true as const, storageStartDate: '2026-12-01' };
    expect(
      validateStoragePatch(
        stale,
        { requested: true, storageEndDate: '2026-12-05' },
        now,
      ),
    ).toEqual([]);
    expect(checkStorageRequirements(stale, now)).toMatchObject({
      missingFields: ['temporaryStorage.storageEndDate'],
      issues: [{ code: 'STORAGE_START_IN_PAST' }],
    });
  });

  it('merges omitted dates, explicitly clears null, and removes storage when disabled', () => {
    const first = { requested: true as const, storageStartDate: '2026-12-10' };
    const both = mergeDraftStorage(first, {
      requested: true,
      storageEndDate: '2026-12-13',
    });
    expect(projectDraftStorage(both).storageDays).toBe(3);
    expect(
      mergeDraftStorage(both, { requested: true, storageStartDate: null }),
    ).toEqual({ requested: true, storageEndDate: '2026-12-13' });
    expect(mergeDraftStorage(both, { requested: false })).toBeUndefined();
  });

  it('preserves legacy timestamps for read/unrelated edits without guessing calendar dates and rejects mixed schema versions', () => {
    const period = {
      startAt: '2026-12-10T08:00:00.000Z',
      endAt: '2026-12-13T10:00:00.000Z',
    };
    const v1 = readDraftConfig({
      schema_version: 1,
      temporaryStorage: { requested: true, period },
    });
    expect(projectDraftStorage(v1.temporaryStorage)).toMatchObject({
      period,
      storageDays: null,
      storageStartDate: null,
      storageEndDate: null,
    });
    expect(
      checkStorageRequirements(v1.temporaryStorage, now).missingFields,
    ).toHaveLength(2);
    expect(mergeDraftStorage(v1.temporaryStorage, { requested: true })).toEqual(
      v1.temporaryStorage,
    );
    const dated = mergeDraftStorage(v1.temporaryStorage, {
      requested: true,
      storageStartDate: '2026-12-10',
      storageEndDate: '2026-12-13',
    });
    expect(
      readDraftConfig({ schema_version: 2, temporaryStorage: dated })
        .temporaryStorage,
    ).toEqual(dated);
    expect(() =>
      readDraftConfig({ schema_version: 1, temporaryStorage: dated }),
    ).toThrow();
    expect(() =>
      readDraftConfig({
        schema_version: 2,
        temporaryStorage: { requested: true, period },
      }),
    ).toThrow();
  });
});
