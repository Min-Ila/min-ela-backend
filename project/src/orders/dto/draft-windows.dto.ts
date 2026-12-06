import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsObject, IsOptional, ValidateNested } from 'class-validator';

import { DraftTimeWindowDto } from './draft-time-window.dto.js';

/**
 * One window for the entire moving phase; the backend maps it to the
 * pickup/dropoff stops. Explicit null clears that phase's two timestamps.
 */
export class DraftWindowsDto {
  @ApiPropertyOptional({ type: () => DraftTimeWindowDto, nullable: true })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => DraftTimeWindowDto)
  boxDelivery?: DraftTimeWindowDto | null;

  @ApiPropertyOptional({ type: () => DraftTimeWindowDto, nullable: true })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => DraftTimeWindowDto)
  moving?: DraftTimeWindowDto | null;

  @ApiPropertyOptional({ type: () => DraftTimeWindowDto, nullable: true })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => DraftTimeWindowDto)
  boxReturn?: DraftTimeWindowDto | null;
}
