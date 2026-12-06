import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { ServicePublicResponseDto } from './service-public-response.dto.js';

export class ServiceAdminResponseDto extends ServicePublicResponseDto {
  @ApiPropertyOptional({ type: String, format: 'uuid' })
  imageFileId?: string;

  @ApiProperty({ type: 'integer', minimum: 0 })
  displayOrder: number;

  @ApiProperty()
  isActive: boolean;
}
