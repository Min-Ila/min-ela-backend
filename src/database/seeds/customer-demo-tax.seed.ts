import type { EntityManager } from 'typeorm';
import {
  DEMO_SERVICE_TAX_CODE,
  DEMO_SERVICE_TAX_PERCENT,
} from '../../demo/demo-tax-fixture.js';
import { TaxRate } from '../../modules/pricing/entities/tax-rate.entity.js';

/** Called only by the existing guarded local development seed runner. */
export async function seedCustomerDemoTax(
  manager: EntityManager,
  apply: boolean,
) {
  if (!manager.queryRunner?.isTransactionActive)
    throw new Error(
      'Development tax provisioning requires an active transaction',
    );
  if (apply)
    await manager.query(
      'LOCK TABLE public.tax_rates IN SHARE ROW EXCLUSIVE MODE',
    );
  const [{ effectiveAt }]: { effectiveAt: Date }[] = await manager.query(
    'SELECT date_trunc(\'milliseconds\', clock_timestamp()) AS "effectiveAt"',
  );
  const rows = await manager.findBy(TaxRate, { code: DEMO_SERVICE_TAX_CODE });
  if (rows.length) {
    const active = rows.filter(
      (row) =>
        row.effectiveFrom <= effectiveAt &&
        (!row.effectiveTo || row.effectiveTo > effectiveAt),
    );
    if (active.length !== 1)
      throw new Error(
        'Existing development tax history requires manual review',
      );
    return {
      code: DEMO_SERVICE_TAX_CODE,
      ratePercent: active[0].ratePercent,
      status: 'preserved',
    };
  }
  if (apply)
    await manager.insert(TaxRate, {
      code: DEMO_SERVICE_TAX_CODE,
      name: 'Illustrative customer development service tax',
      ratePercent: DEMO_SERVICE_TAX_PERCENT,
      effectiveFrom: effectiveAt,
      effectiveTo: null,
    });
  return {
    code: DEMO_SERVICE_TAX_CODE,
    ratePercent: DEMO_SERVICE_TAX_PERCENT,
    status: apply ? 'inserted' : 'planned',
  };
}
