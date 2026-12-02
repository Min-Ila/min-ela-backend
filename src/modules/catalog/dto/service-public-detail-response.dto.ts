import { ApiProperty } from '@nestjs/swagger';

import { ServiceComponentResponseDto } from './service-component-response.dto.js';
import { ServicePublicResponseDto } from './service-public-response.dto.js';

export class ServicePublicDetailResponseDto extends ServicePublicResponseDto {
  @ApiProperty({
    type: () => [ServiceComponentResponseDto],
    description:
      'Supported capabilities. Temporary storage is optional, and full moving inclusions depend on the package.',
  })
  supportedComponents: ServiceComponentResponseDto[];
}
