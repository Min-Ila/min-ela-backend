import { ApiProperty } from '@nestjs/swagger';
import {
  IsISO8601,
  IsString,
  Matches,
  Validate,
  ValidatorConstraint,
} from 'class-validator';
import type {
  ValidationArguments,
  ValidatorConstraintInterface,
} from 'class-validator';

const ISO_TIMESTAMP_WITH_OFFSET =
  /T[0-9]{2}:[0-9]{2}(?::[0-9]{2}(?:\.[0-9]+)?)?(?:Z|[+-][0-9]{2}:[0-9]{2})$/;

@ValidatorConstraint({ name: 'endAfterStart', async: false })
class EndAfterStartConstraint implements ValidatorConstraintInterface {
  validate(endAt: unknown, args: ValidationArguments): boolean {
    const startAt = (args.object as DraftTimeWindowDto).startAt;

    if (typeof startAt !== 'string' || typeof endAt !== 'string') {
      return false;
    }

    const start = Date.parse(startAt);
    const end = Date.parse(endAt);

    return Number.isFinite(start) && Number.isFinite(end) && end > start;
  }

  defaultMessage(): string {
    return 'endAt must be later than startAt';
  }
}

/** A requested time window, not a booking or availability guarantee. */
export class DraftTimeWindowDto {
  @ApiProperty({
    type: String,
    format: 'date-time',
    example: '2026-12-10T09:00:00+03:00',
  })
  @IsString()
  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(ISO_TIMESTAMP_WITH_OFFSET, {
    message: 'startAt must include a time-zone offset or Z',
  })
  startAt!: string;

  @ApiProperty({
    type: String,
    format: 'date-time',
    example: '2026-12-10T11:00:00+03:00',
  })
  @IsString()
  @IsISO8601({ strict: true, strictSeparator: true })
  @Matches(ISO_TIMESTAMP_WITH_OFFSET, {
    message: 'endAt must include a time-zone offset or Z',
  })
  @Validate(EndAfterStartConstraint)
  endAt!: string;
}
