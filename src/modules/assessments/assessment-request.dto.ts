import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsObject, ValidateIf, ValidateNested } from 'class-validator';
import { DraftVersionDto } from '../../orders/dto/draft-version.dto.js';
import { DraftTimeWindowDto } from '../../orders/dto/draft-time-window.dto.js';

export class AssessmentRequestDto extends DraftVersionDto {
  @ApiPropertyOptional({ type: DraftTimeWindowDto })
  @ValidateIf((_object, value: unknown) => value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => DraftTimeWindowDto)
  preferredWindow?: DraftTimeWindowDto;
}
