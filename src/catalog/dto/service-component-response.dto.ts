import { ApiProperty } from '@nestjs/swagger';

import { ServiceComponentCode } from '../constants/service-component-code.js';

export class ServiceComponentResponseDto {
  @ApiProperty({ type: 'integer' })
  id: number;

  @ApiProperty({
    enum: ServiceComponentCode,
    enumName: 'ServiceComponentCode',
  })
  code: ServiceComponentCode;

  @ApiProperty()
  nameAr: string;

  @ApiProperty()
  nameEn: string;

  @ApiProperty()
  description: string;
}
