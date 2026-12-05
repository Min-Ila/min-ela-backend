import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsInt,
  IsString,
  Matches,
  Max,
  Min,
} from 'class-validator';

/** Match the existing DraftWindowsDto property names. */
export enum AvailabilityPhase {
  BOX_DELIVERY = 'boxDelivery',
  MOVING = 'moving',
  BOX_RETURN = 'boxReturn',
}

export class AvailabilityWindowsQueryDto {
  @ApiProperty({ type: Number, minimum: 1, maximum: 2147483647 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && /^[1-9]\d{0,9}$/.test(value)
      ? Number(value)
      : value,
  )
  @IsInt()
  @Min(1)
  @Max(2147483647)
  serviceId!: number;

  @ApiProperty({
    type: String,
    pattern: '^[1-9][0-9]{0,18}$',
    example: '123',
    description: 'Area ID as a positive PostgreSQL bigint decimal string.',
  })
  @IsString()
  @Matches(/^[1-9]\d{0,18}$/)
  areaId!: string;

  @ApiProperty({ type: String, format: 'date', example: '2026-12-10' })
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  @IsDateString({ strict: true })
  date!: string;

  @ApiProperty({ enum: AvailabilityPhase, enumName: 'AvailabilityPhase' })
  @IsEnum(AvailabilityPhase)
  phase!: AvailabilityPhase;
}

/** Same shape as the existing window accepted by PATCH /orders/:orderId. */
export class AvailabilityWindowView {
  @ApiProperty({
    type: String,
    format: 'date-time',
    example: '2026-12-10T09:00:00+03:00',
  })
  startAt!: string;

  @ApiProperty({
    type: String,
    format: 'date-time',
    example: '2026-12-10T11:00:00+03:00',
  })
  endAt!: string;
}
