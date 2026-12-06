import {
  ApiExtraModels,
  ApiProperty,
  ApiPropertyOptional,
  getSchemaPath,
} from '@nestjs/swagger';

import {
  BoxCalculatorSnapshotDto,
  LegacyBoxCalculatorSnapshotDto,
} from '../box-calculator/box-calculator.dto.js';
import { OrderStopType } from '../enums/order-stop-type.enum.js';
import { DraftAddressSelectionResponseDto } from './draft-details-response.dto.js';
import { DraftContactsDto } from './draft-contacts.dto.js';
import { DraftPropertyDetailsDto } from './draft-property-details.dto.js';
import { DraftStorageResponseDto } from './draft-storage.dto.js';
import { DraftTimeWindowDto } from './draft-time-window.dto.js';
import { DraftWindowsDto } from './draft-windows.dto.js';
import { OrderSummaryResponseDto } from './order-summary-response.dto.js';

/** Persisted stop, without live draft applicability or internal IDs. */
export class OrderStopResponseDto extends DraftAddressSelectionResponseDto {
  @ApiProperty({ enum: OrderStopType, enumName: 'OrderStopType' })
  stopType!: OrderStopType;

  @ApiProperty()
  sequenceNo!: number;

  @ApiProperty({ type: DraftTimeWindowDto, nullable: true })
  window!: DraftTimeWindowDto | null;

  @ApiProperty({ type: String, nullable: true })
  contactName!: string | null;

  @ApiProperty({ type: String, nullable: true })
  contactPhone!: string | null;
}

@ApiExtraModels(BoxCalculatorSnapshotDto, LegacyBoxCalculatorSnapshotDto)
export class OrderRequestDetailsResponseDto {
  @ApiProperty({ type: String, nullable: true })
  customerNotes!: string | null;

  @ApiProperty({ type: Number, nullable: true })
  boxQuantity!: number | null;

  @ApiPropertyOptional({
    oneOf: [
      { $ref: getSchemaPath(BoxCalculatorSnapshotDto) },
      { $ref: getSchemaPath(LegacyBoxCalculatorSnapshotDto) },
    ],
    description:
      'Current v2 calculator snapshot or previously saved v1 snapshot (read only).',
  })
  boxCalculator?: BoxCalculatorSnapshotDto | LegacyBoxCalculatorSnapshotDto;

  @ApiProperty({ type: DraftPropertyDetailsDto, nullable: true })
  propertyDetails!: DraftPropertyDetailsDto | null;

  @ApiProperty({ type: Number, nullable: true })
  tripCount!: number | null;

  @ApiProperty({ type: Boolean, nullable: true })
  inspectionRequested!: boolean | null;

  @ApiProperty({ type: [String] })
  extraComponentCodes!: string[];

  @ApiProperty({ type: DraftStorageResponseDto })
  temporaryStorage!: DraftStorageResponseDto;

  @ApiPropertyOptional({ type: DraftWindowsDto })
  pendingWindows?: DraftWindowsDto;

  @ApiPropertyOptional({ type: DraftContactsDto })
  pendingContacts?: DraftContactsDto;
}

export class OrderMilestonesResponseDto {
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  confirmedAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  completedAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  closedAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  cancelledAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  storageCompletedAt!: string | null;
}

/** CUS-015 core non-DRAFT read; saved request, not the accepted agreement. */
export class OrderDetailsResponseDto extends OrderSummaryResponseDto {
  @ApiProperty({ type: [OrderStopResponseDto] })
  stops!: OrderStopResponseDto[];

  @ApiProperty({ type: OrderRequestDetailsResponseDto })
  requestDetails!: OrderRequestDetailsResponseDto;

  @ApiProperty({ type: OrderMilestonesResponseDto })
  milestones!: OrderMilestonesResponseDto;

  @ApiProperty({
    type: [String],
    description: 'Empty until lifecycle action policies are integrated.',
  })
  allowedActions!: string[];
}
