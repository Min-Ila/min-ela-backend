import { ApiProperty } from '@nestjs/swagger';
import { OrderStatus } from '../enums/order-status.enum.js';

/** Safe common fields; map explicitly instead of serializing OrderEntity. */
export class OrderSummaryResponseDto {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'ORD-000001' })
  orderNumber!: string;

  @ApiProperty({ example: 1 })
  serviceId!: number;

  @ApiProperty({ type: Number, nullable: true })
  packageId!: number | null;

  @ApiProperty({ enum: OrderStatus, enumName: 'OrderStatus' })
  status!: OrderStatus;

  @ApiProperty({ example: 1 })
  version!: number;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: string;
}
