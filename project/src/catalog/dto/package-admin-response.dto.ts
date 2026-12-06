import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { PackagePublicResponseDto } from './package-public-response.dto.js';

export class PackageAdminResponseDto extends PackagePublicResponseDto {
  @ApiPropertyOptional({ type: String, format: 'uuid' })
  imageFileId?: string;

  @ApiProperty({ type: 'integer', minimum: 0 })
  displayOrder: number;

  @ApiProperty()
  isActive: boolean;
}
