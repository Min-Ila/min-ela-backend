import type { EntityManager } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';
import { seedCustomerDemoTax } from './customer-demo-tax.seed.js';
import { TaxRate } from '../../modules/pricing/entities/tax-rate.entity.js';
import { DEMO_SERVICE_TAX_CODE } from '../../demo/demo-tax-fixture.js';

function setup() {
  const effectiveAt = new Date('2026-12-05T10:00:00Z');
  const manager = {
    queryRunner: { isTransactionActive: true },
    query: vi.fn().mockResolvedValue([{ effectiveAt }]),
    findBy: vi.fn().mockResolvedValue([]),
    insert: vi.fn(),
  };
  const seed = (apply: boolean) =>
    seedCustomerDemoTax(manager as unknown as EntityManager, apply);
  return { manager, seed, effectiveAt };
}
describe('customer development tax provisioning', () => {
  it('dry run is read-only; apply inserts the single demo code', async () => {
    const { manager, seed, effectiveAt } = setup();
    expect(await seed(false)).toMatchObject({
      ratePercent: '5.0000',
      status: 'planned',
    });
    expect(manager.insert).not.toHaveBeenCalled();
    expect(await seed(true)).toMatchObject({ status: 'inserted' });
    expect(manager.insert).toHaveBeenCalledWith(
      TaxRate,
      expect.objectContaining({
        code: DEMO_SERVICE_TAX_CODE,
        ratePercent: '5.0000',
        effectiveFrom: effectiveAt,
        effectiveTo: null,
      }),
    );
  });
  it('preserves an existing rate and does not overwrite history', async () => {
    const { manager, seed, effectiveAt } = setup();
    manager.findBy.mockResolvedValue([
      { ratePercent: '4.0000', effectiveFrom: effectiveAt, effectiveTo: null },
    ]);
    expect(await seed(true)).toMatchObject({
      ratePercent: '4.0000',
      status: 'preserved',
    });
    expect(manager.insert).not.toHaveBeenCalled();
  });
  it('refuses conflicting historical configuration and nontransactional calls', async () => {
    const { manager, seed } = setup();
    manager.findBy.mockResolvedValue([
      { effectiveFrom: new Date(0), effectiveTo: new Date(1) },
    ]);
    await expect(seed(true)).rejects.toThrow('manual review');
    manager.queryRunner.isTransactionActive = false;
    await expect(seed(true)).rejects.toThrow('active transaction');
    expect(manager.insert).not.toHaveBeenCalled();
  });
});
