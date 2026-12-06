import { HttpStatus } from '@nestjs/common';
import { BusinessException } from '../../common/exceptions/business.exception.js';
import { isFutureBookableWindow } from '../../common/time/bookable-window.js';
import {
  type AvailabilityWindowView,
  AvailabilityPhase,
} from './availability-windows.dto.js';
import { ServiceSlug } from '../catalog/constants/service-components-by-slug.js';

const allPhases = Object.values(AvailabilityPhase);
const phasesByService: ReadonlyMap<string, readonly AvailabilityPhase[]> =
  new Map([
    [
      ServiceSlug.BOX_RENTAL,
      [AvailabilityPhase.BOX_DELIVERY, AvailabilityPhase.BOX_RETURN],
    ],
    [ServiceSlug.BOX_RENTAL_MOVING, allPhases],
    [ServiceSlug.FURNITURE_MOVING, [AvailabilityPhase.MOVING]],
    // Query is service-level. Package-specific applicability remains in Orders.
    [ServiceSlug.FULL_MOVING, allPhases],
  ]);

export function assertDemoAvailabilityPhase(
  slug: string,
  phase: AvailabilityPhase,
): void {
  if (!phasesByService.get(slug)?.includes(phase)) {
    throw new BusinessException(
      'AVAILABILITY_PHASE_NOT_APPLICABLE',
      'This phase is not applicable to the selected service.',
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }
}

/** Demo fixtures only: fixed UTC+03 and four two-hour windows. O04 remains open. */
const demoHours = [
  ['09:00:00', '11:00:00'],
  ['11:00:00', '13:00:00'],
  ['14:00:00', '16:00:00'],
  ['16:00:00', '18:00:00'],
] as const;

export function demoWindowsForDate(
  date: string,
  now: Date,
): AvailabilityWindowView[] {
  const midnight = new Date(`${date}T00:00:00Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
    !Number.isFinite(midnight.getTime()) ||
    midnight.toISOString().slice(0, 10) !== date ||
    !Number.isFinite(now.getTime())
  ) {
    throw new BusinessException(
      'INVALID_AVAILABILITY_DATE',
      'Provide a valid calendar date.',
      HttpStatus.BAD_REQUEST,
    );
  }
  return demoHours
    .map(([start, end]) => ({
      startAt: `${date}T${start}+03:00`,
      endAt: `${date}T${end}+03:00`,
    }))
    .filter((window) => isFutureBookableWindow(window, now));
}
