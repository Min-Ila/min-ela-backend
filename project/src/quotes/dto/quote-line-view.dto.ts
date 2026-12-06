import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { PRICING_UNITS } from '../../pricing/rate-registry.js';
import type { PricingUnit } from '../../pricing/rate-registry.js';
import { QuoteLineType } from '../quote.enums.js';

/** Safe customer projection. Internal rate IDs and calculation snapshots stay private. */
export class QuoteLineViewDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ minimum: 1 })
  lineNo!: number;

  @ApiProperty({ enum: QuoteLineType, enumName: 'QuoteLineType' })
  lineType!: QuoteLineType;

  @ApiProperty()
  description!: string;

  @ApiPropertyOptional({
    enum: [...PRICING_UNITS],
    enumName: 'PricingUnit',
    nullable: true,
  })
  pricingUnit?: PricingUnit;

  @ApiPropertyOptional({ type: String, nullable: true })
  quantity?: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  unitPrice?: string;

  @ApiProperty()
  lineTotal!: string;
}
