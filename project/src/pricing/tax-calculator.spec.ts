import type { EntityManager } from 'typeorm';
import { describe, expect, it, vi } from 'vitest';

import type { CatalogReader } from '../catalog/catalog-reader.js';
import { TaxRate } from './entities/tax-rate.entity.js';
import { PricingRateCompatibility } from './pricing-rate-compatibility.js';
import { PricingRateReader } from './pricing-rate-reader.js';
import { PricingTaxRateReader } from './pricing-tax-rate-reader.js';
import { PricingService } from './pricing.service.js';
import { prepareTaxCalculation } from './tax-calculator.js';
import type {
  TaxCalculationInput,
  TaxLineInput,
  TaxRateCandidate,
} from './tax-calculator.js';

const asOf = '2026-12-04T10:00:00.001001Z';
const asOfMicros = String(BigInt(Date.parse(asOf)) * 1000n + 1n);
const taxable = {
  targetLineId: 'rental',
  kind: 'SERVICE',
  classification: 'TAXABLE',
  taxCode: 'TEST_RATE',
  adjustedTaxableBase: '100.00001',
} as const satisfies TaxLineInput;
const deposit = {
  targetLineId: 'deposit',
  kind: 'REFUNDABLE_DEPOSIT',
  classification: 'NON_TAXABLE',
} as const satisfies TaxLineInput;

function input(
  lines: readonly TaxLineInput[] = [taxable],
): TaxCalculationInput {
  return { asOf, currencyCode: 'SYP', lines };
}

function candidate(patch: Partial<TaxRateCandidate> = {}): TaxRateCandidate {
  return {
    id: 'tax-id',
    code: 'TEST_RATE',
    ratePercent: '7.1250',
    fromMicros: asOfMicros,
    toMicros: null,
    hasEnd: false,
    ...patch,
  };
}

describe('tax calculation', () => {
  it('uses the trusted adjusted base and preserves exact tax and rate provenance', () => {
    expect(
      prepareTaxCalculation(input([taxable, deposit])).calculate([candidate()]),
    ).toEqual({
      asOf,
      currencyCode: 'SYP',
      lines: [
        {
          targetLineId: 'rental',
          kind: 'SERVICE',
          classification: 'TAXABLE',
          exactTaxableBase: '100.00001',
          taxCode: 'TEST_RATE',
          taxRateId: 'tax-id',
          appliedPercentage: '7.1250',
          effectivePeriod: { fromEpochMicros: asOfMicros, toEpochMicros: null },
          exactTaxAmount: '7.1250007125',
          roundedTaxAmount: '7.13',
        },
        deposit,
      ],
    });
  });

  it('preserves explicit non-taxable policy and fails closed on unknown or missing policy', () => {
    const nonTaxable = {
      targetLineId: 'route',
      kind: 'SERVICE',
      classification: 'NON_TAXABLE',
    } as const;
    expect(
      prepareTaxCalculation(input([nonTaxable, deposit])).calculate([]).lines,
    ).toEqual([nonTaxable, deposit]);
    expect(() =>
      prepareTaxCalculation(input([{ ...deposit, classification: 'UNKNOWN' }])),
    ).toThrow(expect.objectContaining({ code: 'TAX_CLASSIFICATION_UNKNOWN' }));
    expect(() =>
      prepareTaxCalculation(input([{ ...taxable, taxCode: ' ' }])),
    ).toThrow(expect.objectContaining({ code: 'TAX_POLICY_MISSING' }));
    const wronglyTaxableDeposit = {
      ...taxable,
      kind: 'REFUNDABLE_DEPOSIT',
    } as unknown as TaxLineInput;
    expect(() => prepareTaxCalculation(input([wronglyTaxableDeposit]))).toThrow(
      expect.objectContaining({ code: 'TAX_DEPOSIT_PROHIBITED' }),
    );
  });

  it('allows only one classification per target', () => {
    expect(() =>
      prepareTaxCalculation(
        input([taxable, { ...deposit, targetLineId: taxable.targetLineId }]),
      ),
    ).toThrow(expect.objectContaining({ code: 'TAX_LINE_INVALID' }));
  });

  it('distinguishes explicit zero from missing and ambiguous effective rates', () => {
    const plan = prepareTaxCalculation(input());
    expect(
      plan.calculate([candidate({ ratePercent: '0.0000' })]).lines[0],
    ).toMatchObject({
      appliedPercentage: '0.0000',
      exactTaxAmount: '0',
      roundedTaxAmount: '0.00',
    });
    expect(() => plan.calculate([candidate({ code: 'OTHER' })])).toThrow(
      expect.objectContaining({ code: 'TAX_RATE_MISSING' }),
    );
    expect(() =>
      plan.calculate([candidate(), candidate({ id: 'overlapping' })]),
    ).toThrow(expect.objectContaining({ code: 'TAX_RATE_AMBIGUOUS' }));
  });

  it('uses half-open microsecond periods and ignores historical and future candidates', () => {
    const before = String(BigInt(asOfMicros) - 1n);
    const after = String(BigInt(asOfMicros) + 1n);
    const historical = candidate({
      id: 'ended',
      fromMicros: before,
      toMicros: asOfMicros,
      hasEnd: true,
    });
    const effective = candidate({ toMicros: after, hasEnd: true });
    const future = candidate({ id: 'future', fromMicros: after });
    expect(
      prepareTaxCalculation(input()).calculate([historical, effective, future])
        .lines[0],
    ).toMatchObject({
      taxRateId: 'tax-id',
      effectivePeriod: { fromEpochMicros: asOfMicros, toEpochMicros: after },
    });
    expect(
      prepareTaxCalculation({ ...input(), asOf: new Date(asOf) }).calculate([
        historical,
        effective,
        future,
      ]).lines[0],
    ).toMatchObject({ taxRateId: 'ended' });
    expect(() =>
      prepareTaxCalculation(input()).calculate([
        effective,
        candidate({
          id: 'invalid',
          fromMicros: before,
          toMicros: null,
          hasEnd: true,
        }),
      ]),
    ).toThrow(expect.objectContaining({ code: 'TAX_RATE_INVALID' }));
  });

  it.each(['100.0001', '7.12345', '-1', 'NaN', '1e1', 7])(
    'rejects invalid tax percentage %s',
    (percent) => {
      expect(() =>
        prepareTaxCalculation(input()).calculate([
          candidate({ ratePercent: percent as string }),
        ]),
      ).toThrow(expect.objectContaining({ code: 'TAX_RATE_INVALID' }));
    },
  );

  it.each(['-0.01', '1000000000000000', '1e-2', 20])(
    'rejects invalid adjusted taxable base %s',
    (base) => {
      expect(() =>
        prepareTaxCalculation(
          input([{ ...taxable, adjustedTaxableBase: base as string }]),
        ),
      ).toThrow(expect.objectContaining({ code: 'TAX_BASE_INVALID' }));
    },
  );

  it('rounds half-up at the line boundary and detects rounding overflow', () => {
    const rate = candidate({ ratePercent: '100.0000' });
    const calculate = (base: string) =>
      prepareTaxCalculation(
        input([{ ...taxable, adjustedTaxableBase: base }]),
      ).calculate([rate]).lines[0];
    expect(calculate('0.004999')).toMatchObject({
      exactTaxAmount: '0.004999',
      roundedTaxAmount: '0.00',
    });
    expect(calculate('0.005')).toMatchObject({
      exactTaxAmount: '0.005',
      roundedTaxAmount: '0.01',
    });
    expect(calculate('999999999999999.9949')).toMatchObject({
      roundedTaxAmount: '999999999999999.99',
    });
    expect(() => calculate('999999999999999.995')).toThrow(
      expect.objectContaining({ code: 'TAX_AMOUNT_OVERFLOW' }),
    );
  });

  it('rejects unsupported currency and invalid instants without normalizing impossible dates', () => {
    expect(() =>
      prepareTaxCalculation({ ...input(), currencyCode: 'USD' as 'SYP' }),
    ).toThrow(expect.objectContaining({ code: 'TAX_CURRENCY_INVALID' }));
    for (const invalid of [
      '2026-02-30T00:00:00Z',
      '2026-12-04T10:00:00.0010001Z',
      new Date(NaN),
    ]) {
      expect(() =>
        prepareTaxCalculation({ ...input(), asOf: invalid }),
      ).toThrow(expect.objectContaining({ code: 'TAX_AS_OF_INVALID' }));
    }
  });
});

describe('PricingService.calculateTax', () => {
  it('passes one instant and unique codes through the supplied manager to the TaxRate reader', async () => {
    const reader = new PricingTaxRateReader();
    const catalog = {} as CatalogReader;
    const fallback = {} as EntityManager;
    const service = new PricingService(
      fallback,
      catalog,
      new PricingRateReader(),
      new PricingRateCompatibility(catalog),
      reader,
    );
    const query = {
      select: vi.fn().mockReturnThis(),
      addSelect: vi.fn().mockReturnThis(),
      where: vi.fn().mockReturnThis(),
      andWhere: vi.fn().mockReturnThis(),
      getRawMany: vi.fn().mockResolvedValue([candidate()]),
    };
    const getRepository = vi
      .fn()
      .mockReturnValue({ createQueryBuilder: () => query });
    const manager = { getRepository } as unknown as EntityManager;
    expect(
      (
        await service.calculateTax(
          input([taxable, { ...taxable, targetLineId: 'transport' }]),
          manager,
        )
      ).lines,
    ).toHaveLength(2);
    expect(getRepository).toHaveBeenCalledExactlyOnceWith(TaxRate);
    expect(query.where).toHaveBeenCalledExactlyOnceWith(
      'tax.code IN (:...codes)',
      { codes: ['TEST_RATE'] },
    );
    expect(query.andWhere).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining(':asOf < tax.effectiveTo'),
      { asOf },
    );
    expect(query.getRawMany).toHaveBeenCalledTimes(1);
    expect((await service.calculateTax(input([deposit]))).lines).toEqual([
      deposit,
    ]);
    expect(getRepository).toHaveBeenCalledTimes(1);
  });
});
