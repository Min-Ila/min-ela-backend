import { isDeepStrictEqual } from 'node:util';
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
type ComparableLine = QueryDeepPartialEntity<LineFields> & {
  calculationSnapshot?: unknown;
};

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
  const settlement = (lines: readonly ComparableLine[]) =>
    lines
      .filter((line) => line.lineType === 'DEPOSIT')
      .map((line) => {
        const snapshot = line.calculationSnapshot;
        return snapshot &&
          typeof snapshot === 'object' &&
          'settlement_tariffs' in snapshot
          ? snapshot.settlement_tariffs
          : undefined;
      });
  return (
    JSON.stringify(terms(persisted)) === JSON.stringify(terms(recalculated)) &&
    isDeepStrictEqual(settlement(persisted), settlement(recalculated))
  );
}
