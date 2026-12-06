import type {
  DraftStorageDto,
  DraftStorageResponseDto,
} from '../dto/draft-storage.dto.js';
import type {
  DraftIssue,
  DraftRequirements,
  DraftTimeWindowState,
} from './draft-rules.types.js';

/** Persisted request only: no calculated duration, price or reservation. */
export interface DraftStorageState {
  requested: true;
  storageStartDate?: string;
  storageEndDate?: string;
  /** Read-only compatibility for a version 1 saved timestamp window. */
  period?: DraftTimeWindowState;
}

const DAY_MS = 86_400_000;
const businessDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Damascus',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function today(now: Date): string {
  const parts = businessDate.formatToParts(now);
  const value = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((p) => p.type === type)?.value;
  return `${value('year')}-${value('month')}-${value('day')}`;
}

export function isStorageDate(value: string): boolean {
  if (!/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00.000Z');
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
}

/** Calendar duration, exclusive checkout day, unaffected by DST or server TZ. */
export function calculateStorageDays(
  start?: string,
  end?: string,
): number | null {
  if (
    !start ||
    !end ||
    !isStorageDate(start) ||
    !isStorageDate(end) ||
    end <= start
  )
    return null;
  return (Date.parse(end) - Date.parse(start)) / DAY_MS;
}

/** Pure partial update. A legacy window is preserved until an explicit date edit. */
export function mergeDraftStorage(
  current: DraftStorageState | undefined,
  patch: DraftStorageDto,
): DraftStorageState | undefined {
  if (!patch.requested) return undefined;
  if (
    current?.period &&
    patch.storageStartDate === undefined &&
    patch.storageEndDate === undefined
  )
    return current;
  const start =
    patch.storageStartDate === undefined
      ? current?.storageStartDate
      : patch.storageStartDate;
  const end =
    patch.storageEndDate === undefined
      ? current?.storageEndDate
      : patch.storageEndDate;
  return {
    requested: true,
    ...(start != null ? { storageStartDate: start } : {}),
    ...(end != null ? { storageEndDate: end } : {}),
  };
}

function issue(code: string, field: string, message: string): DraftIssue {
  return { code, field: 'temporaryStorage.' + field, message };
}

function dateIssues(
  state: DraftStorageState,
  now: Date,
  changed?: DraftStorageDto,
): DraftIssue[] {
  const issues: DraftIssue[] = [];
  const start = state.storageStartDate;
  const end = state.storageEndDate;
  const date = today(now);
  if (
    start &&
    (!changed || changed.storageStartDate !== undefined) &&
    start < date
  ) {
    issues.push(
      issue(
        'STORAGE_START_IN_PAST',
        'storageStartDate',
        'Choose a storage start date on or after today.',
      ),
    );
  }
  if (
    end &&
    (!changed || changed.storageEndDate !== undefined) &&
    end <= date
  ) {
    issues.push(
      issue(
        'STORAGE_END_NOT_FUTURE',
        'storageEndDate',
        'Choose a storage end date after today.',
      ),
    );
  }
  if (
    start &&
    end &&
    end <= start &&
    (!changed ||
      changed.storageStartDate !== undefined ||
      changed.storageEndDate !== undefined)
  ) {
    issues.push(
      issue(
        'STORAGE_DATES_OUT_OF_ORDER',
        'storageEndDate',
        'The storage end date must be after the start date.',
      ),
    );
  }
  return issues;
}

export function validateStoragePatch(
  current: DraftStorageState | undefined,
  patch: DraftStorageDto,
  now: Date,
): DraftIssue[] {
  if (!patch.requested) {
    const issues: DraftIssue[] = [];
    for (const field of ['storageStartDate', 'storageEndDate'] as const) {
      if (patch[field] != null)
        issues.push(
          issue(
            'STORAGE_DATE_NOT_ALLOWED',
            field,
            'Storage dates require a storage request.',
          ),
        );
    }
    return issues;
  }
  const merged = mergeDraftStorage(current, patch)!;
  return dateIssues(merged, now, patch);
}

export function checkStorageRequirements(
  state: DraftStorageState | undefined,
  now: Date,
): DraftRequirements {
  if (!state) return { missingFields: [], issues: [] };
  const missingFields: string[] = [];
  if (!state.storageStartDate)
    missingFields.push('temporaryStorage.storageStartDate');
  if (!state.storageEndDate)
    missingFields.push('temporaryStorage.storageEndDate');
  return { missingFields, issues: dateIssues(state, now) };
}

export function projectDraftStorage(
  state?: DraftStorageState,
): DraftStorageResponseDto {
  return {
    requested: !!state,
    storageStartDate: state?.storageStartDate ?? null,
    storageEndDate: state?.storageEndDate ?? null,
    storageDays: calculateStorageDays(
      state?.storageStartDate,
      state?.storageEndDate,
    ),
    ...(state?.period ? { period: { ...state.period } } : {}),
  };
}
