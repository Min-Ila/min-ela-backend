import {
  Check,
  Column,
  Entity,
  ForeignKey,
  Index,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';

import { PRICING_UNITS } from '../../pricing/rate-registry.js';
import type { PricingUnit } from '../../pricing/rate-registry.js';
import { QuoteLineSource, QuoteLineType } from '../quote.enums.js';

@Entity('quote_lines')
@Unique('UQ_quote_lines_quote_line_no', ['quoteId', 'lineNo'])
@Unique('UQ_quote_lines_id_quote', ['id', 'quoteId'])
@Index('IDX_quote_lines_price_rate', ['priceRateId'])
@Index('IDX_quote_lines_tax_rate', ['taxRateId'])
@Index('IDX_quote_lines_target_quote', ['targetLineId', 'quoteId'])
@Index('UQ_quote_lines_tax_target', ['targetLineId', 'quoteId'], {
  unique: true,
  where: `"line_type" = 'TAX'`,
})
@ForeignKey('QuoteEntity', ['quoteId'], ['id'], {
  name: 'FK_quote_lines_quote',
  onDelete: 'RESTRICT',
  onUpdate: 'RESTRICT',
})
@ForeignKey('PriceRate', ['priceRateId'], ['id'], {
  name: 'FK_quote_lines_price_rate',
  onDelete: 'RESTRICT',
  onUpdate: 'RESTRICT',
})
@ForeignKey('TaxRate', ['taxRateId'], ['id'], {
  name: 'FK_quote_lines_tax_rate',
  onDelete: 'RESTRICT',
  onUpdate: 'RESTRICT',
})
@ForeignKey('QuoteLineEntity', ['targetLineId', 'quoteId'], ['id', 'quoteId'], {
  name: 'FK_quote_lines_target_quote',
  onDelete: 'RESTRICT',
  onUpdate: 'RESTRICT',
})
@Check('CHK_quote_lines_line_no', `line_no >= 1`)
@Check(
  'CHK_quote_lines_snapshot',
  `description_snapshot ~ '[^[:space:]]' AND jsonb_typeof(calculation_snapshot) = 'object'`,
)
@Check(
  'CHK_quote_lines_amounts',
  `line_total >= 0 AND line_total < 'Infinity'::numeric
    AND (line_type <> 'DISCOUNT' OR line_total > 0)
    AND (quantity IS NULL OR (quantity >= 0 AND quantity < 'Infinity'::numeric))
    AND (unit_price IS NULL OR (unit_price >= 0 AND unit_price < 'Infinity'::numeric))`,
)
@Check(
  'CHK_quote_lines_target',
  `(line_type IN ('SURCHARGE', 'DISCOUNT', 'TAX') AND target_line_id IS NOT NULL AND target_line_id <> id)
    OR (line_type IN ('BASE', 'DEPOSIT') AND target_line_id IS NULL)`,
)
@Check(
  'CHK_quote_lines_sources',
  `(source_type = 'RATE' AND line_type IN ('BASE', 'DEPOSIT')
      AND price_rate_id IS NOT NULL AND rate_type IS NOT NULL AND tax_rate_id IS NULL)
    OR (source_type = 'CODE' AND line_type IN ('BASE', 'SURCHARGE', 'DISCOUNT')
      AND tax_rate_id IS NULL)
    OR (source_type = 'MANUAL' AND line_type IN ('BASE', 'SURCHARGE', 'DISCOUNT')
      AND price_rate_id IS NULL AND tax_rate_id IS NULL AND rate_type IS NULL)
    OR (source_type = 'TAX' AND line_type = 'TAX'
      AND tax_rate_id IS NOT NULL AND price_rate_id IS NULL AND rate_type IS NULL)`,
)
@Check(
  'CHK_quote_lines_rate_type',
  `rate_type IS NULL OR rate_type ~ '^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$'`,
)
export class QuoteLineEntity {
  @PrimaryGeneratedColumn('uuid', {
    primaryKeyConstraintName: 'PK_quote_lines',
  })
  id!: string;

  @Column({ name: 'quote_id', type: 'uuid' })
  quoteId!: string;

  @Column({ name: 'line_no', type: 'integer' })
  lineNo!: number;

  @Column({
    name: 'line_type',
    type: 'enum',
    enum: QuoteLineType,
    enumName: 'quote_line_type_enum',
  })
  lineType!: QuoteLineType;

  @Column({
    name: 'source_type',
    type: 'enum',
    enum: QuoteLineSource,
    enumName: 'quote_line_source_enum',
  })
  sourceType!: QuoteLineSource;

  @Column({ name: 'rate_type', type: 'varchar', length: 50, nullable: true })
  rateType!: string | null;

  @Column({ name: 'price_rate_id', type: 'uuid', nullable: true })
  priceRateId!: string | null;

  @Column({ name: 'tax_rate_id', type: 'uuid', nullable: true })
  taxRateId!: string | null;

  @Column({ name: 'target_line_id', type: 'uuid', nullable: true })
  targetLineId!: string | null;

  @Column({ name: 'description_snapshot', type: 'text' })
  descriptionSnapshot!: string;

  @Column({
    name: 'pricing_unit',
    type: 'enum',
    enum: PRICING_UNITS,
    enumName: 'pricing_unit_enum',
    nullable: true,
  })
  pricingUnit!: PricingUnit | null;

  @Column({ type: 'numeric', precision: 19, scale: 4, nullable: true })
  quantity!: string | null;

  @Column({
    name: 'unit_price',
    type: 'numeric',
    precision: 19,
    scale: 4,
    nullable: true,
  })
  unitPrice!: string | null;

  @Column({ name: 'line_total', type: 'numeric', precision: 19, scale: 4 })
  lineTotal!: string;

  @Column({ name: 'calculation_snapshot', type: 'jsonb' })
  calculationSnapshot!: Record<string, unknown>;
}
