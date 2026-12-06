import { describe, expect, it } from 'vitest';

import type { DemoCustomerFlowPolicy } from '../../demo/demo-customer-flow.policy.js';
import { DemoBookingResources } from '../../modules/booking/demo-booking-resources.js';
import { demoWindowsForDate } from '../../modules/scheduling/demo-availability-windows.js';
import {
  checkDraftRequirements,
  validateDraftPatch,
} from '../../orders/validators/draft-rules.js';
import { isFutureBookableWindow } from './bookable-window.js';

// The local 09:00-11:00 (+03:00) demo slot, i.e. 06:00-08:00 UTC.
const DATE = '2026-12-10';
const slot = {
  startAt: `${DATE}T09:00:00+03:00`,
  endAt: `${DATE}T11:00:00+03:00`,
};
const START = Date.parse(slot.startAt);
const at = (offsetMs: number) => new Date(START + offsetMs);

const booking = new DemoBookingResources({
  assertEnabled: () => undefined,
} as unknown as DemoCustomerFlowPolicy);

function draftAccepts(
  window: { startAt: string; endAt: string },
  now: Date,
): boolean {
  const patchIssues = validateDraftPatch(
    'BOX_RENTAL',
    { addressFields: [] },
    { expectedVersion: 1, windows: { boxDelivery: window } },
    now,
  );
  const completion = checkDraftRequirements(
    'BOX_RENTAL',
    { addressFields: [], windows: { boxDelivery: window } },
    now,
  ).issues.filter((issue) => issue.code === 'WINDOW_IN_PAST');
  // Both Draft entry points must agree with each other.
  expect(patchIssues.length === 0).toBe(completion.length === 0);
  return patchIssues.length === 0;
}

function bookingAccepts(
  window: { startAt: string; endAt: string },
  now: Date,
): boolean {
  try {
    booking.confirm(window, now);
    return true;
  } catch (error) {
    expect(error).toMatchObject({ code: 'BOOKING_WINDOW_UNAVAILABLE' });
    return false;
  }
}

describe('shared appointment eligibility (now < startAt < endAt)', () => {
  it.each([
    ['one millisecond before start', -1, true],
    ['exactly at start', 0, false],
    ['one millisecond after start', 1, false],
  ])('Draft, Scheduling and Booking agree %s', (_label, offset, bookable) => {
    const now = at(offset);
    expect(isFutureBookableWindow(slot, now)).toBe(bookable);
    expect(draftAccepts(slot, now)).toBe(bookable);
    expect(
      demoWindowsForDate(DATE, now).some(
        (window) => window.startAt === slot.startAt,
      ),
    ).toBe(bookable);
    expect(bookingAccepts(slot, now)).toBe(bookable);
  });

  it.each([
    ['ends exactly at start', slot.startAt],
    ['ends one millisecond before start', `${DATE}T05:59:59.999Z`],
  ])('rejects a future window that %s', (_label, endAt) => {
    const window = { startAt: slot.startAt, endAt };
    const now = at(-86_400_000);
    expect(isFutureBookableWindow(window, now)).toBe(false);
    expect(draftAccepts(window, now)).toBe(false);
    expect(bookingAccepts(window, now)).toBe(false);
  });

  it('accepts a one-millisecond window that starts one millisecond ahead', () => {
    const window = {
      startAt: `${DATE}T06:00:00.000Z`,
      endAt: `${DATE}T06:00:00.001Z`,
    };
    expect(isFutureBookableWindow(window, at(-1))).toBe(true);
    expect(bookingAccepts(window, at(-1))).toBe(true);
    expect(draftAccepts(window, at(-1))).toBe(true);
  });

  it('treats unparseable timestamps as not bookable', () => {
    const now = at(-86_400_000);
    expect(
      isFutureBookableWindow({ startAt: 'invalid', endAt: slot.endAt }, now),
    ).toBe(false);
    expect(
      isFutureBookableWindow({ startAt: slot.startAt, endAt: 'invalid' }, now),
    ).toBe(false);
  });

  it('compares instants independently of the written offset', () => {
    const utc = { startAt: `${DATE}T06:00:00Z`, endAt: `${DATE}T08:00:00Z` };
    for (const offset of [-1, 0, 1]) {
      expect(isFutureBookableWindow(utc, at(offset))).toBe(
        isFutureBookableWindow(slot, at(offset)),
      );
    }
  });
});
