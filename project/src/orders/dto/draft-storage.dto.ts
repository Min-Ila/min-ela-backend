import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsISO8601,
  IsOptional,
  IsString,
  Matches,
} from 'class-validator';
import { DraftTimeWindowDto } from './draft-time-window.dto.js';

const CALENDAR_DATE = /^(?!0000)\d{4}-\d{2}-\d{2}$/;

/** Partial calendar dates; only an explicit null clears an existing date. */
export class DraftStorageDto {
  @ApiProperty({ example: true })
  @IsBoolean()
  requested!: boolean;

  @ApiPropertyOptional({
    type: String,
    format: 'date',
    nullable: true,
    example: '2026-12-10',
  })
  @IsOptional()
  @IsString()
  @Matches(CALENDAR_DATE)
  @IsISO8601({ strict: true, strictSeparator: true })
  storageStartDate?: string | null;

  @ApiPropertyOptional({
    type: String,
    format: 'date',
    nullable: true,
    example: '2026-12-13',
    description: 'Exclusive end date (exit day)',
  })
  @IsOptional()
  @IsString()
  @Matches(CALENDAR_DATE)
  @IsISO8601({ strict: true, strictSeparator: true })
  storageEndDate?: string | null;
}

/** Server-owned projection. Duration is never accepted in the request DTO. */
export class DraftStorageResponseDto {
  @ApiProperty()
  requested!: boolean;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  storageStartDate!: string | null;

  @ApiProperty({ type: String, format: 'date', nullable: true })
  storageEndDate!: string | null;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 3,
    description:
      'Calendar days, end date exclusive; null if dates are incomplete or not strictly ordered',
  })
  storageDays!: number | null;

  @ApiPropertyOptional({
    type: DraftTimeWindowDto,
    description:
      'Legacy saved time window, read-only. Select explicit storage dates to replace it.',
  })
  period?: DraftTimeWindowDto;
}
