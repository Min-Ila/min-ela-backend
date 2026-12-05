import type { QueryDeepPartialEntity } from 'typeorm';
import type { QuoteLineEntity } from './entities/quote-line.entity.js';

type LineFields = Pick<
  QuoteLineEntity,
  | 'id'
  | 'lineNo'
  | 'lineType'
  | 'sourceType'
  | 'descriptionSnapshot'
  | 'rateType'
  | 'priceRateId'
  | 'taxRateId'
  | 'targetLineId'
  | 'pricingUnit'
  | 'quantity'
  | 'unitPrice'
  | 'lineTotal'
>;
type ComparableLine = QueryDeepPartialEntity<LineFields>;

// PostgreSQL returns numeric(19,4) as fixed-scale strings. Compare exact
// decimal values without converting monetary amounts to floating-point.
function decimal(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  return value.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
}

function terms(lines: readonly ComparableLine[]) {
  const numberById = new Map(lines.map((line) => [line.id, line.lineNo]));
  return lines.map((line) => [
    line.lineNo,
    line.lineType,
    line.sourceType,
    line.descriptionSnapshot,
    line.rateType,
    line.priceRateId,
    line.taxRateId,
    line.targetLineId === null ? null : numberById.get(line.targetLineId),
    line.pricingUnit,
    decimal(line.quantity),
    decimal(line.unitPrice),
    decimal(line.lineTotal),
  ]);
}

/** Row UUIDs and calculation timestamps are newly generated on repricing.
 * Compare the actual commercial terms, target relations and tariff provenance.
 */
export function sameFurnitureQuoteLines(
  persisted: readonly QuoteLineEntity[],
  recalculated: readonly ComparableLine[],
): boolean {
  return (
    JSON.stringify(terms(persisted)) === JSON.stringify(terms(recalculated))
  );
}
