import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class ServicePublicResponseDto {
  @ApiPropertyOptional({
    format: 'uri',
    description: 'Temporary authorized cover URL',
  })
  imageUrl?: string;

  @ApiProperty({ type: 'integer' })
  id: number;

  @ApiProperty()
  slug: string;

  @ApiProperty()
  nameAr: string;

  @ApiProperty()
  nameEn: string;

  @ApiProperty()
  description: string;
}
