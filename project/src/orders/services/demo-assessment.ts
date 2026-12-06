import { HttpStatus } from '@nestjs/common';
import { BusinessException } from '../../common/exceptions/business.exception.js';
import type { OrderEntity } from '../entities/order.entity.js';
import { OrderStatus } from '../enums/order-status.enum.js';
import { readDraftConfig, normalizeWindow } from './draft-request-config.js';

/** Fixture supplied only by the opt-in development customer flow, not a staff report. */
export const DEMO_ASSESSMENT_TRIP_COUNT = 2;

export function requireDemoAssessment(order: OrderEntity, enabled: boolean) {
  const config = readDraftConfig(order.requestConfig);
  const assessment = config.demoAssessment;
  if (
    !enabled ||
    config.inspectionRequested !== true ||
    !assessment ||
    !(
      (order.status === OrderStatus.AWAITING_INSPECTION &&
        assessment.status === 'REQUESTED' &&
        assessment.requestVersion === order.version) ||
      (order.status === OrderStatus.AWAITING_APPROVAL &&
        assessment.status === 'APPROVED' &&
        assessment.requestVersion < order.version)
    )
  ) {
    throw new BusinessException(
      'ASSESSMENT_REQUIRED',
      'An approved inspection report is required before final pricing.',
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }
  return assessment;
}

export function assessmentWindow(
  preferred: { startAt: string; endAt: string } | undefined,
  moving: { startAt: string; endAt: string } | undefined | null,
  now: Date,
) {
  if (!preferred) return undefined;
  const start = Date.parse(preferred.startAt);
  const end = Date.parse(preferred.endAt);
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start <= now.getTime() ||
    end <= start ||
    !moving ||
    end > Date.parse(moving.startAt)
  ) {
    throw new BusinessException(
      'ASSESSMENT_WINDOW_INVALID',
      'Choose a future inspection window before the moving window.',
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }
  return normalizeWindow(preferred);
}
