import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { OrderStatus } from '../enums/order-status.enum.js';

export enum CustomerTimelineEventType {
  ORDER_CREATED = 'ORDER_CREATED',
  STATUS_CHANGED = 'STATUS_CHANGED',
  STORAGE_COMPLETED = 'STORAGE_COMPLETED',
}

/** Customer-visible event; deliberately excludes internal workflow metadata. */
export class CustomerTimelineEventDto {
  @ApiProperty({
    enum: CustomerTimelineEventType,
    enumName: 'CustomerTimelineEventType',
  })
  eventType!: CustomerTimelineEventType;

  @ApiProperty({ type: String, format: 'date-time' })
  occurredAt!: string;

  @ApiPropertyOptional({
    enum: OrderStatus,
    enumName: 'OrderStatus',
    description: 'Initial or resulting status; absent for storage completion.',
  })
  status?: OrderStatus;

  @ApiPropertyOptional({
    enum: OrderStatus,
    enumName: 'OrderStatus',
    description: 'Previous status; present only for recorded transitions.',
  })
  fromStatus?: OrderStatus;
}
