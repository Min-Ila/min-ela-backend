import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { PackagePropertyCategory } from '../entities/package.entity.js';

export class PackagePublicResponseDto {
  @ApiPropertyOptional({
    format: 'uri',
    description: 'Temporary authorized cover URL',
  })
  imageUrl?: string;

  @ApiProperty({ type: 'integer' })
  id: number;

  @ApiProperty({ type: 'integer' })
  serviceId: number;

  @ApiProperty()
  code: string;

  @ApiProperty()
  nameAr: string;

  @ApiProperty()
  nameEn: string;

  @ApiProperty()
  description: string;

  @ApiProperty({
    enum: PackagePropertyCategory,
    enumName: 'PackagePropertyCategory',
    nullable: true,
  })
  propertyCategory: PackagePropertyCategory | null;

  @ApiProperty({ type: String, nullable: true, example: '50.25' })
  minAreaM2: string | null;

  @ApiProperty({ type: String, nullable: true, example: '125.00' })
  maxAreaM2: string | null;

  @ApiProperty({ type: 'integer', nullable: true })
  minRooms: number | null;

  @ApiProperty({ type: 'integer', nullable: true })
  maxRooms: number | null;

  @ApiProperty()
  inspectionRequired: boolean;

  @ApiProperty({ type: 'integer' })
  includedBoxes: number;

  @ApiProperty({ type: 'integer' })
  includedTrips: number;

  @ApiProperty({ type: 'integer' })
  includedRentalDays: number;

  @ApiProperty()
  includesPacking: boolean;

  @ApiProperty()
  includesDisassembly: boolean;

  @ApiProperty()
  includesAssembly: boolean;

  @ApiProperty()
  includesArrangement: boolean;
}
