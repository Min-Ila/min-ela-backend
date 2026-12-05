import { ApiProperty } from '@nestjs/swagger';
import { OrderStatus } from '../../orders/enums/order-status.enum.js';

export class OrderConfirmationDto {
  @ApiProperty({ format: 'uuid' })
  orderId!: string;
  @ApiProperty({ example: 'ORD-000001' })
  orderNumber!: string;
  @ApiProperty({ enum: [OrderStatus.CONFIRMED] })
  status!: OrderStatus.CONFIRMED;
  @ApiProperty({ minimum: 1 })
  version!: number;
  @ApiProperty({ format: 'uuid' })
  acceptedQuoteId!: string;
  @ApiProperty({ type: 'object', additionalProperties: true })
  agreementSummary!: Record<string, unknown>;
}
