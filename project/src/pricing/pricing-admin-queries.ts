import { Injectable } from '@nestjs/common';
import { InjectEntityManager } from '@nestjs/typeorm';
import { EntityManager } from 'typeorm';

import { PriceRate } from './entities/price-rate.entity.js';
import { TaxRate } from './entities/tax-rate.entity.js';
import {
  parsePricingDto,
  PricingAdminInputError,
  PriceRateListQuery,
  TaxRateListQuery,
} from './pricing-admin.dto.js';

interface RatePage<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

type PriceRateView = Pick<
  PriceRate,
  | 'id'
  | 'rateType'
  | 'componentId'
  | 'serviceId'
  | 'packageId'
  | 'deliveryZoneId'
  | 'amount'
  | 'currencyCode'
  | 'pricingUnit'
  | 'effectiveFrom'
  | 'effectiveTo'
>;
type TaxRateView = Pick<
  TaxRate,
  'id' | 'code' | 'name' | 'ratePercent' | 'effectiveFrom' | 'effectiveTo'
>;

function activeAtClause(alias: string): string {
  return `${alias}.effectiveFrom <= :activeAt AND (${alias}.effectiveTo IS NULL OR ${alias}.effectiveTo > :activeAt)`;
}

function offsetFor(page: number, limit: number): number {
  const offset = (page - 1) * limit;
  if (!Number.isSafeInteger(offset)) throw new PricingAdminInputError(['page']);
  return offset;
}

function toPage<T>(
  items: T[],
  total: number,
  page: number,
  limit: number,
): RatePage<T> {
  return { items, total, page, limit, totalPages: Math.ceil(total / limit) };
}

@Injectable()
export class PricingAdminQueries {
  constructor(@InjectEntityManager() private readonly manager: EntityManager) {}

  async listPriceRates(
    input: PriceRateListQuery,
    manager = this.manager,
  ): Promise<RatePage<PriceRateView>> {
    const { page, limit, activeAt, zoneId, ...filters } = parsePricingDto(
      PriceRateListQuery,
      input,
    );
    const offset = offsetFor(page, limit);
    const query = manager.getRepository(PriceRate).createQueryBuilder('rate');
    const columns = { ...filters, deliveryZoneId: zoneId };
    for (const [column, value] of Object.entries(columns)) {
      if (value !== undefined)
        query.andWhere(`rate.${column} = :${column}`, { [column]: value });
    }
    if (activeAt !== undefined)
      query.andWhere(activeAtClause('rate'), { activeAt });

    query.select([
      'rate.id',
      'rate.rateType',
      'rate.componentId',
      'rate.serviceId',
      'rate.packageId',
      'rate.deliveryZoneId',
      'rate.amount',
      'rate.currencyCode',
      'rate.pricingUnit',
      'rate.effectiveFrom',
      'rate.effectiveTo',
    ]);
    const [rows, total] = await query
      .orderBy('rate.effectiveFrom', 'DESC')
      .addOrderBy('rate.id', 'ASC')
      .skip(offset)
      .take(limit)
      .getManyAndCount();
    return toPage(rows, total, page, limit);
  }

  async listTaxRates(
    input: TaxRateListQuery,
    manager = this.manager,
  ): Promise<RatePage<TaxRateView>> {
    const { page, limit, activeAt, code } = parsePricingDto(
      TaxRateListQuery,
      input,
    );
    const offset = offsetFor(page, limit);
    const query = manager.getRepository(TaxRate).createQueryBuilder('tax');
    if (code !== undefined) query.andWhere('tax.code = :code', { code });
    if (activeAt !== undefined)
      query.andWhere(activeAtClause('tax'), { activeAt });

    query.select([
      'tax.id',
      'tax.code',
      'tax.name',
      'tax.ratePercent',
      'tax.effectiveFrom',
      'tax.effectiveTo',
    ]);
    const [rows, total] = await query
      .orderBy('tax.effectiveFrom', 'DESC')
      .addOrderBy('tax.id', 'ASC')
      .skip(offset)
      .take(limit)
      .getManyAndCount();
    return toPage(rows, total, page, limit);
  }
}
