import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

import { TaxRate } from './entities/tax-rate.entity.js';
import {
  effectiveCandidatesClause,
  epochMicros,
} from './pricing-effective-period.js';
import type { TaxRateCandidate } from './tax-calculator.js';

@Injectable()
export class PricingTaxRateReader {
  /** All requested codes share a single statement snapshot. */
  async findCandidates(
    codes: readonly string[],
    asOf: string,
    manager: EntityManager,
  ): Promise<TaxRateCandidate[]> {
    if (!codes.length) return [];

    return manager
      .getRepository(TaxRate)
      .createQueryBuilder('tax')
      .select('tax.id', 'id')
      .addSelect('tax.code', 'code')
      .addSelect('tax.ratePercent', 'ratePercent')
      .addSelect(epochMicros('tax.effectiveFrom'), 'fromMicros')
      .addSelect(epochMicros('tax.effectiveTo'), 'toMicros')
      .addSelect('tax.effectiveTo IS NOT NULL', 'hasEnd')
      .where('tax.code IN (:...codes)', { codes })
      .andWhere(effectiveCandidatesClause('tax'), { asOf })
      .getRawMany<TaxRateCandidate>();
  }
}
