import { ApiProperty } from '@nestjs/swagger';

/** Documentation of the existing GlobalExceptionFilter; not a new filter. */
class OrderApiErrorDto {
  @ApiProperty({ example: 'ORDER_VERSION_CONFLICT' })
  code!: string;

  @ApiProperty({
    example: 'The order has changed. Refresh it before trying again.',
  })
  message!: string;

  @ApiProperty({
    type: 'array',
    items: { type: 'object', additionalProperties: true },
    example: [],
  })
  details!: Record<string, unknown>[];
}

export class OrderApiErrorResponseDto {
  @ApiProperty({ type: OrderApiErrorDto })
  error!: OrderApiErrorDto;
}
