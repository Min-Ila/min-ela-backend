import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsUUID, ValidateIf } from 'class-validator';

/**
 * Only saved address IDs are accepted. The order service determines the
 * applicable stops, checks ownership/coverage and creates the snapshots.
 */
export class DraftAddressesDto {
  @ApiPropertyOptional({ type: String, format: 'uuid' })
  @ValidateIf((_object, value) => value !== undefined)
  @IsUUID()
  originAddressId?: string;

  @ApiPropertyOptional({ type: String, format: 'uuid' })
  @ValidateIf((_object, value) => value !== undefined)
  @IsUUID()
  destinationAddressId?: string;

  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    description: 'Separate box-delivery address when applicable to the service',
  })
  @ValidateIf((_object, value) => value !== undefined)
  @IsUUID()
  boxDeliveryAddressId?: string;

  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    description: 'Separate box-return address when applicable to the service',
  })
  @ValidateIf((_object, value) => value !== undefined)
  @IsUUID()
  boxReturnAddressId?: string;
}
