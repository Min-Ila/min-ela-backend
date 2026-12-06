import type { EntityManager } from 'typeorm';

import { CatalogReader } from '../../modules/catalog/catalog-reader.js';
import { ServiceSlug } from '../../modules/catalog/constants/service-components-by-slug.js';
import {
  Package,
  PackagePropertyCategory,
} from '../../modules/catalog/entities/package.entity.js';
import { Service } from '../../modules/catalog/entities/service.entity.js';
import { PriceRate } from '../../modules/pricing/entities/price-rate.entity.js';
import { PricingRateCompatibility } from '../../modules/pricing/pricing-rate-compatibility.js';
import {
  RATE_REGISTRY,
  SUPPORTED_CURRENCY,
  type RateType,
} from '../../modules/pricing/rate-registry.js';

const reason = 'Development pricing fixtures (MVP addendum 2026-12-04)';
const packageFixtures = [
  ['HOME_SMALL', '5000', PackagePropertyCategory.HOME],
  ['HOME_MEDIUM', '8000', PackagePropertyCategory.HOME],
  ['HOME_LARGE', '12000', PackagePropertyCategory.HOME],
  ['OFFICE', '15000', PackagePropertyCategory.OFFICE],
] as const;

export interface DevelopmentRatePlan {
  rateType: RateType;
  amount: string;
  serviceId: number | null;
  packageId: number | null;
}

export function developmentRatePlan(
  services: Record<keyof typeof ServiceSlug, number>,
  packages: Record<(typeof packageFixtures)[number][0], number>,
): DevelopmentRatePlan[] {
  const rows: DevelopmentRatePlan[] = [];
  const add = (
    rateType: RateType,
    amount: string,
    serviceId: number | null = null,
    packageId: number | null = null,
  ) => rows.push({ rateType, amount, serviceId, packageId });

  add('BOX_RENTAL_DAILY', '20');
  add('BOX_DEPOSIT', '1500');
  add('BOX_DAMAGE', '1000');
  add('BOX_LOSS', '1500');
  add('TRANSPORT_DISTANCE', '50');
  add('TRANSPORT_MINIMUM', '500');
  add('COMPANY_PACKING_PER_BOX', '100', services.BOX_RENTAL_MOVING);
  add('FURNITURE_TRIP_BASE', '1000', services.FURNITURE_MOVING);
  for (const serviceId of [services.FURNITURE_MOVING, services.FULL_MOVING]) {
    add('FLOOR_NONE', '500', serviceId);
    add('FLOOR_PASSENGER', '250', serviceId);
    add('FLOOR_FREIGHT', '125', serviceId);
  }
  add('FULL_MOVING_EXTRA_BOX_DAY', '20', services.FULL_MOVING);
  add('FULL_MOVING_EXTRA_TRIP', '1000', services.FULL_MOVING);
  add('FULL_MOVING_PACKING', '100', services.FULL_MOVING);
  add('FULL_MOVING_DISASSEMBLY', '500', services.FULL_MOVING);
  add('FULL_MOVING_ASSEMBLY', '500', services.FULL_MOVING);
  add('FULL_MOVING_ARRANGEMENT', '500', services.FULL_MOVING);
  for (const [code, amount] of packageFixtures) {
    add('PACKAGE_BASE', amount, null, packages[code]);
  }
  return rows;
}

/** Explicit offline development provisioning only; never called by AppModule. */
export async function seedDevelopmentPricing(
  manager: EntityManager,
  apply: boolean,
) {
  if (!manager.queryRunner?.isTransactionActive) {
    throw new Error('Development pricing requires an active transaction');
  }

  // This is the database provisioning boundary (not a runtime Catalog consumer).
  // Resolve existing seed identities, never create or modify Catalog records.
  const serviceIds = {} as Record<keyof typeof ServiceSlug, number>;
  for (const key of Object.keys(ServiceSlug) as (keyof typeof ServiceSlug)[]) {
    const service = await manager.findOneBy(Service, {
      slug: ServiceSlug[key],
    });
    if (!service)
      throw new Error(`Missing Catalog service: ${ServiceSlug[key]}`);
    serviceIds[key] = service.id;
  }
  const packageIds = {} as Record<(typeof packageFixtures)[number][0], number>;
  for (const [code, , category] of packageFixtures) {
    const pkg = await manager.findOneBy(Package, { code });
    if (
      !pkg ||
      pkg.serviceId !== serviceIds.FULL_MOVING ||
      pkg.propertyCategory !== category
    ) {
      throw new Error(`Missing or incompatible Catalog package: ${code}`);
    }
    packageIds[code] = pkg.id;
  }

  // Serialize offline provisioning with normal rate writes, without replacing history.
  if (apply)
    await manager.query(
      'LOCK TABLE public.price_rates IN SHARE ROW EXCLUSIVE MODE',
    );
  const [{ effectiveAt }]: { effectiveAt: Date }[] = await manager.query(
    'SELECT date_trunc(\'milliseconds\', clock_timestamp()) AS "effectiveAt"',
  );
  const compatibility = new PricingRateCompatibility(
    new CatalogReader(manager),
  );
  const result = [];
  for (const row of developmentRatePlan(serviceIds, packageIds)) {
    const rate = await compatibility.validate(
      {
        ...row,
        pricingUnit: RATE_REGISTRY[row.rateType].units[0],
        currencyCode: SUPPORTED_CURRENCY,
        componentId: null,
        deliveryZoneId: null,
        reason,
      },
      manager,
    );

    // Check ALL historical versions, not just the current open-ended row.
    const existing: { active: boolean; pricingUnit: string; amount: string }[] =
      await manager.query(
        `SELECT (effective_from <= $4 AND (effective_to IS NULL OR $4 < effective_to)) AS active,
              pricing_unit AS "pricingUnit", amount::text AS amount
       FROM public.price_rates
       WHERE rate_type = $1 AND service_id IS NOT DISTINCT FROM $2::integer
         AND package_id IS NOT DISTINCT FROM $3::integer
         AND currency_code = 'SYP' AND component_id IS NULL AND delivery_zone_id IS NULL`,
        [rate.rateType, rate.serviceId, rate.packageId, effectiveAt],
      );
    if (existing.length) {
      const current = existing.filter((item) => item.active);
      if (current.length !== 1 || current[0].pricingUnit !== rate.pricingUnit) {
        throw new Error(
          `Existing history requires manual review: ${JSON.stringify(row)}`,
        );
      }
      result.push({ ...row, amount: current[0].amount, status: 'preserved' });
      continue;
    }
    if (apply) {
      await manager.insert(PriceRate, {
        rateType: rate.rateType,
        pricingUnit: rate.pricingUnit,
        currencyCode: rate.currencyCode,
        amount: rate.amount,
        serviceId: rate.serviceId,
        packageId: rate.packageId,
        componentId: rate.componentId,
        deliveryZoneId: rate.deliveryZoneId,
        effectiveFrom: effectiveAt,
        effectiveTo: null,
      });
    }
    result.push({ ...row, status: apply ? 'inserted' : 'planned' });
  }
  return result;
}
