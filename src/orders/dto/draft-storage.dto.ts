import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsObject, IsOptional, ValidateNested } from 'class-validator';

import { DraftTimeWindowDto } from './draft-time-window.dto.js';

/** Separate storage request; prices and confirmed storage terms are server-owned. */
export class DraftStorageDto {
  @ApiProperty({ example: true })
  @IsBoolean()
  requested!: boolean;

  @ApiPropertyOptional({
    type: () => DraftTimeWindowDto,
    nullable: true,
    description: 'Requested period, which may be incomplete during DRAFT',
  })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => DraftTimeWindowDto)
  period?: DraftTimeWindowDto | null;
}
