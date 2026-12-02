import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayNotContains,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

import { DraftAddressesDto } from './draft-addresses.dto.js';
import { DraftContactsDto } from './draft-contacts.dto.js';
import { DraftPropertyDetailsDto } from './draft-property-details.dto.js';
import { DraftStorageDto } from './draft-storage.dto.js';
import { DraftVersionDto } from './draft-version.dto.js';
import { DraftWindowsDto } from './draft-windows.dto.js';

/**
 * Only supplied fields are patched. Service-specific applicability,
 * eligibility and persisted-state checks happen in the Orders service.
 */
export class UpdateDraftOrderDto extends DraftVersionDto {
  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 1, maximum: 2147483647 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(2147483647)
  packageId?: number | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  customerNotes?: string | null;

  @ApiPropertyOptional({ type: () => DraftAddressesDto })
  @ValidateIf((_object, value) => value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => DraftAddressesDto)
  addresses?: DraftAddressesDto;

  @ApiPropertyOptional({ type: () => DraftWindowsDto })
  @ValidateIf((_object, value) => value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => DraftWindowsDto)
  windows?: DraftWindowsDto;

  @ApiPropertyOptional({ type: () => DraftContactsDto })
  @ValidateIf((_object, value) => value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => DraftContactsDto)
  contacts?: DraftContactsDto;

  @ApiPropertyOptional({ type: () => DraftPropertyDetailsDto })
  @ValidateIf((_object, value) => value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => DraftPropertyDetailsDto)
  propertyDetails?: DraftPropertyDetailsDto;

  @ApiPropertyOptional({ type: Number, example: 20, minimum: 1, maximum: 2147483647 })
  @ValidateIf((_object, value) => value !== undefined)
  @IsInt()
  @Min(1)
  @Max(2147483647)
  boxQuantity?: number;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    example: 2,
    minimum: 1,
    maximum: 2147483647,
    description: 'Customer-entered trips only when allowed by the service',
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(2147483647)
  tripCount?: number | null;

  @ApiPropertyOptional({
    type: Boolean,
    description: 'Explicit draft choice; does not create an assessment task',
  })
  @ValidateIf((_object, value) => value !== undefined)
  @IsBoolean()
  inspectionRequested?: boolean;

  @ApiPropertyOptional({
    type: [String],
    example: ['PACKING'],
    description: 'Complete replacement of selected optional component codes, excluding temporary storage',
  })
  @ValidateIf((_object, value) => value !== undefined)
  @IsArray()
  @ArrayUnique()
  @ArrayNotContains(['TEMPORARY_STORAGE'], {
    message: 'Use temporaryStorage to request temporary storage',
  })
  @IsString({ each: true })
  @MaxLength(50, { each: true })
  @Matches(/^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$/, { each: true })
  extraComponentCodes?: string[];

  @ApiPropertyOptional({ type: () => DraftStorageDto })
  @ValidateIf((_object, value) => value !== undefined)
  @IsObject()
  @ValidateNested()
  @Type(() => DraftStorageDto)
  temporaryStorage?: DraftStorageDto;
}
