import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

export class DraftContactDto {
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  @Matches(/\S/, { message: 'contactName must not be blank' })
  contactName?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '+963912345678',
  })
  @IsOptional()
  @IsString()
  @Matches(/^\+[1-9][0-9]{1,14}$/, {
    message: 'contactPhone must use E.164 format',
  })
  contactPhone?: string | null;
}

/** Optional contact overrides per applicable stop, not a profile update. */
export class DraftContactsDto {
  @ApiPropertyOptional({ type: () => DraftContactDto })
  @ValidateIf((_object, value) => value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => DraftContactDto)
  boxDelivery?: DraftContactDto;

  @ApiPropertyOptional({ type: () => DraftContactDto })
  @ValidateIf((_object, value) => value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => DraftContactDto)
  pickup?: DraftContactDto;

  @ApiPropertyOptional({ type: () => DraftContactDto })
  @ValidateIf((_object, value) => value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => DraftContactDto)
  dropoff?: DraftContactDto;

  @ApiPropertyOptional({ type: () => DraftContactDto })
  @ValidateIf((_object, value) => value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => DraftContactDto)
  boxReturnPickup?: DraftContactDto;
}
