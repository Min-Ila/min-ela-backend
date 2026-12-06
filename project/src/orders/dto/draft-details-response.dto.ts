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
import { DraftContactsDto } from './draft-contacts.dto.js';
import { DraftPropertyDetailsDto } from './draft-property-details.dto.js';
import {
  DraftReadinessIssueDto,
  DraftSubmissionValidationReportDto,
} from './draft-readiness-response.dto.js';
import { DraftStorageResponseDto } from './draft-storage.dto.js';
import { DraftTimeWindowDto } from './draft-time-window.dto.js';
import { DraftWindowsDto } from './draft-windows.dto.js';
import { OrderSummaryResponseDto } from './order-summary-response.dto.js';

/**
 * Consumer-owned display projection, not the database snapshot schema.
 * Geography's eventual adapter explicitly maps each known snapshot version.
 * The public contract still awaits the project's API Specification.
 */
export class DraftAddressSnapshotResponseDto {
  @ApiProperty()
  label!: string;

  @ApiProperty()
  addressLine!: string;

  @ApiProperty({
    type: String,
    description: 'BIGINT identifier as a decimal string',
  })
  areaId!: string;

  @ApiPropertyOptional()
  areaName?: string;

  @ApiPropertyOptional()
  governorateName?: string;

  @ApiProperty({ type: String, nullable: true })
  building!: string | null;

  @ApiProperty()
  floorNo!: number;

  @ApiProperty()
  elevatorType!: string;

  @ApiProperty()
  propertyType!: string;

  @ApiProperty()
  latitude!: number;

  @ApiProperty()
  longitude!: number;

  @ApiProperty({ type: String, nullable: true })
  accessNotes!: string | null;
}

export class DraftAddressSelectionResponseDto {
  @ApiProperty({
    type: String,
    format: 'uuid',
    nullable: true,
    description:
      'NULL when the address-book source was deleted; the snapshot remains valid.',
  })
  addressId!: string | null;

  @ApiProperty({ type: DraftAddressSnapshotResponseDto })
  snapshot!: DraftAddressSnapshotResponseDto;
}

export class DraftAddressSelectionsResponseDto {
  @ApiPropertyOptional({ type: DraftAddressSelectionResponseDto })
  origin?: DraftAddressSelectionResponseDto;

  @ApiPropertyOptional({ type: DraftAddressSelectionResponseDto })
  destination?: DraftAddressSelectionResponseDto;

  @ApiPropertyOptional({ type: DraftAddressSelectionResponseDto })
  boxDelivery?: DraftAddressSelectionResponseDto;

  @ApiPropertyOptional({ type: DraftAddressSelectionResponseDto })
  boxReturn?: DraftAddressSelectionResponseDto;
}

export class DraftStopResponseDto extends DraftAddressSelectionResponseDto {
  @ApiProperty({ enum: OrderStopType, enumName: 'OrderStopType' })
  stopType!: OrderStopType;

  @ApiProperty()
  sequenceNo!: number;

  @ApiProperty({
    description:
      'False for preserved stop data outside the current package scope.',
  })
  applicable!: boolean;

  @ApiProperty({ type: DraftTimeWindowDto, nullable: true })
  window!: DraftTimeWindowDto | null;

  @ApiProperty({ type: String, nullable: true })
  contactName!: string | null;

  @ApiProperty({ type: String, nullable: true })
  contactPhone!: string | null;
}

export class DraftLocalRequirementsResponseDto {
  @ApiProperty({ type: [String] })
  missingFields!: string[];

  @ApiProperty({ type: [DraftReadinessIssueDto] })
  issues!: DraftReadinessIssueDto[];

  @ApiProperty({ type: DraftSubmissionValidationReportDto })
  validation!: DraftSubmissionValidationReportDto;
}

/** Saved editable selection, not a quotation, reservation or final order. */
@ApiExtraModels(BoxCalculatorSnapshotDto, LegacyBoxCalculatorSnapshotDto)
export class DraftDetailsResponseDto extends OrderSummaryResponseDto {
  @ApiProperty({ type: String, nullable: true })
  customerNotes!: string | null;

  @ApiProperty({ type: DraftAddressSelectionsResponseDto })
  addresses!: DraftAddressSelectionsResponseDto;

  @ApiProperty({ type: [DraftStopResponseDto] })
  stops!: DraftStopResponseDto[];

  @ApiProperty({ type: DraftWindowsDto })
  windows!: DraftWindowsDto;

  @ApiProperty({ type: DraftContactsDto })
  contacts!: DraftContactsDto;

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

  @ApiProperty({
    type: Boolean,
    nullable: true,
    description: 'NULL when no explicit choice was saved.',
  })
  inspectionRequested!: boolean | null;

  @ApiProperty({ type: [String] })
  extraComponentCodes!: string[];

  @ApiProperty({ type: DraftStorageResponseDto })
  temporaryStorage!: DraftStorageResponseDto;

  @ApiProperty({
    type: DraftLocalRequirementsResponseDto,
    description: 'Local checks only; not authorization to quote or book.',
  })
  requirements!: DraftLocalRequirementsResponseDto;
}
