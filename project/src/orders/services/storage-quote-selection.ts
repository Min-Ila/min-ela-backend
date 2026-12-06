import { HttpStatus } from '@nestjs/common';
import { BusinessException } from '../../common/exceptions/business.exception.js';
import type { DraftStorageResponseDto } from '../dto/draft-storage.dto.js';
import { calculateStorageDays } from '../validators/draft-storage.js';
import type { QuoteStorageSelection } from './order-quote-reader.types.js';

/** Only the explicitly enabled customer demonstration may use automatic storage. */
export function projectStorageQuoteSelection(
  storage: DraftStorageResponseDto,
  allowDemoStorage: boolean,
): QuoteStorageSelection | undefined {
  if (!storage.requested) return undefined;
  if (!allowDemoStorage)
    throw new BusinessException(
      'MANUAL_PRICE_REQUIRED',
      'Temporary storage requires manual pricing.',
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  const start = storage.storageStartDate;
  const end = storage.storageEndDate;
  const days = calculateStorageDays(start ?? undefined, end ?? undefined);
  if (
    !start ||
    !end ||
    days === null ||
    days !== storage.storageDays ||
    storage.period
  )
    throw new BusinessException(
      'DRAFT_VALIDATION_FAILED',
      'Select valid storage dates before requesting a quote.',
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  return { storageStartDate: start, storageEndDate: end, storageDays: days };
}
