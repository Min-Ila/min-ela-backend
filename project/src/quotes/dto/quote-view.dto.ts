import { ApiProperty } from '@nestjs/swagger';

import { QuoteStatus, QuoteType } from '../quote.enums.js';
import { QuoteLineViewDto } from './quote-line-view.dto.js';

export enum QuoteAllowedAction {
  REJECT = 'REJECT',
  ACCEPT = 'ACCEPT',
}

/** Customer-safe projection of a persisted quote; no internal snapshots are exposed. */
export class QuoteViewDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ format: 'uuid' })
  orderId!: string;

  @ApiProperty({ minimum: 1 })
  quoteNo!: number;

  @ApiProperty({ enum: QuoteType, enumName: 'QuoteType' })
  quoteType!: QuoteType;

  @ApiProperty({ enum: QuoteStatus, enumName: 'QuoteStatus' })
  status!: QuoteStatus;

  @ApiProperty({ minimum: 1 })
  baseOrderVersion!: number;

  @ApiProperty({ pattern: '^[0-9a-fA-F]{64}$' })
  requestHash!: string;

  @ApiProperty({ format: 'date-time' })
  expiresAt!: string;

  @ApiProperty({ example: 'SYP' })
  currencyCode!: string;

  @ApiProperty({ type: String })
  subtotal!: string;

  @ApiProperty({ type: String })
  surchargeTotal!: string;

  @ApiProperty({ type: String })
  discountTotal!: string;

  @ApiProperty({ type: String })
  taxTotal!: string;

  @ApiProperty({ type: String })
  serviceTotal!: string;

  @ApiProperty({ type: String })
  depositTotal!: string;

  @ApiProperty({ type: String })
  grandTotal!: string;

  @ApiProperty({ type: [QuoteLineViewDto] })
  lines!: QuoteLineViewDto[];

  @ApiProperty({
    type: 'object',
    nullable: true,
    additionalProperties: true,
    description:
      'Null until the customer agreement/acceptance projection is implemented; raw acceptance snapshots are never returned.',
  })
  agreementSummary!: Record<string, unknown> | null;

  @ApiProperty({
    enum: QuoteAllowedAction,
    enumName: 'QuoteAllowedAction',
    isArray: true,
    description: 'Only actions implemented by the current API are advertised.',
  })
  allowedActions!: QuoteAllowedAction[];
}
