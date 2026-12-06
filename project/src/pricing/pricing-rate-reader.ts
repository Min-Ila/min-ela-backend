import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

import { PriceRate } from './entities/price-rate.entity.js';
import {
  effectiveCandidatesClause,
  epochMicros,
} from './pricing-effective-period.js';
import { SUPPORTED_CURRENCY } from './rate-registry.js';
import type { RateType } from './rate-registry.js';
import type { RateCandidate } from './rate-resolver.js';

interface CandidateQuery {
  readonly rateTypes: readonly RateType[];
  readonly serviceId: number;
  readonly packageId: number | null;
  readonly asOf: Date;
}

type CandidateRow = Omit<RateCandidate, 'effectiveMicros'> & {
  readonly fromMicros: string | null;
  readonly toMicros: string | null;
};

@Injectable()
export class PricingRateReader {
  /** One statement gives all tariff candidates the same PostgreSQL snapshot. */
  async findCandidates(
    input: CandidateQuery,
    manager: EntityManager,
  ): Promise<RateCandidate[]> {
    const { rateTypes, serviceId, packageId, asOf } = input;
    if (!rateTypes.length) return [];

    const rows = await manager
      .getRepository(PriceRate)
      .createQueryBuilder('rate')
      .select('rate.id', 'id')
      .addSelect('rate.rateType', 'rateType')
      .addSelect('rate.currencyCode', 'currencyCode')
      .addSelect('rate.pricingUnit', 'pricingUnit')
      .addSelect('rate.amount', 'amount')
      .addSelect('rate.serviceId', 'serviceId')
      .addSelect('rate.packageId', 'packageId')
      .addSelect('rate.componentId', 'componentId')
      .addSelect('rate.deliveryZoneId', 'deliveryZoneId')
      .addSelect('rate.effectiveFrom', 'effectiveFrom')
      .addSelect('rate.effectiveTo', 'effectiveTo')
      .addSelect(epochMicros('rate.effectiveFrom'), 'fromMicros')
      .addSelect(epochMicros('rate.effectiveTo'), 'toMicros')
      .where('rate.rateType IN (:...rateTypes)', { rateTypes })
      .andWhere('rate.currencyCode = :currency', {
        currency: SUPPORTED_CURRENCY,
      })
      .andWhere('rate.componentId IS NULL AND rate.deliveryZoneId IS NULL')
      .andWhere(
        `(
        (rate.serviceId IS NULL AND rate.packageId IS NULL)
        OR rate.serviceId = :serviceId
        OR rate.packageId = :packageId
      )`,
        { serviceId, packageId },
      )
      // Keep corrupt applicable-key intervals visible to the resolver as errors.
      .andWhere(effectiveCandidatesClause('rate'), { asOf })
      .getRawMany<CandidateRow>();

    return rows.map(({ fromMicros, toMicros, ...rate }) => ({
      ...rate,
      effectiveMicros: { from: fromMicros, to: toMicros },
    }));
  }
}
