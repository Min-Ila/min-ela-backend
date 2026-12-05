import {
  formatDecimal,
  fourDecimalDigits,
  roundMoney,
} from './calculation-decimals.js';
import { isEffectiveAtMicros } from './pricing-effective-period.js';
import { SUPPORTED_CURRENCY } from './rate-registry.js';

type ChargeKind = 'SERVICE' | 'REFUNDABLE_DEPOSIT';

export type TaxLineInput =
  | {
      readonly targetLineId: string;
      readonly kind: ChargeKind;
      readonly classification: 'NON_TAXABLE' | 'UNKNOWN';
    }
  | {
      readonly targetLineId: string;
      readonly kind: 'SERVICE';
      readonly classification: 'TAXABLE';
      readonly taxCode: string;
      /** Exact nonnegative taxable base after adjustments determined by the trusted caller. */
      readonly adjustedTaxableBase: string;
    };

/** Trusted tax policy facts, not an HTTP request contract. */
export interface TaxCalculationInput {
  readonly currencyCode: typeof SUPPORTED_CURRENCY;
  /** Date or a UTC ISO timestamp with up to six fractional digits. */
  readonly asOf: Date | string;
  readonly lines: readonly TaxLineInput[];
}

export interface TaxRateCandidate {
  readonly id: string;
  readonly code: string;
  readonly ratePercent: string;
  readonly fromMicros: string | null;
  readonly toMicros: string | null;
  readonly hasEnd: boolean;
}

export type TaxLineResult =
  | {
      readonly targetLineId: string;
      readonly kind: ChargeKind;
      readonly classification: 'NON_TAXABLE';
    }
  | {
      readonly targetLineId: string;
      readonly kind: 'SERVICE';
      readonly classification: 'TAXABLE';
      readonly exactTaxableBase: string;
      readonly taxCode: string;
      readonly taxRateId: string;
      readonly appliedPercentage: string;
      readonly effectivePeriod: {
        readonly fromEpochMicros: string;
        readonly toEpochMicros: string | null;
      };
      readonly exactTaxAmount: string;
      readonly roundedTaxAmount: string;
    };

export interface TaxCalculationResult {
  readonly currencyCode: typeof SUPPORTED_CURRENCY;
  readonly asOf: string;
  readonly lines: readonly TaxLineResult[];
}

type ErrorCode =
  | 'TAX_CURRENCY_INVALID'
  | 'TAX_AS_OF_INVALID'
  | 'TAX_LINE_INVALID'
  | 'TAX_CLASSIFICATION_UNKNOWN'
  | 'TAX_DEPOSIT_PROHIBITED'
  | 'TAX_POLICY_MISSING'
  | 'TAX_BASE_INVALID'
  | 'TAX_RATE_MISSING'
  | 'TAX_RATE_AMBIGUOUS'
  | 'TAX_RATE_INVALID'
  | 'TAX_AMOUNT_OVERFLOW';

export class TaxCalculationError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'TaxCalculationError';
  }
}

function calculationInstant(value: Date | string) {
  const match =
    typeof value === 'string'
      ? /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?Z$/.exec(value)
      : null;
  if (match && !match[1].startsWith('0000-')) {
    const fraction = (match[2] ?? '').padEnd(6, '0');
    const milliseconds = match[1] + '.' + fraction.slice(0, 3) + 'Z';
    const date = new Date(milliseconds);
    if (
      Number.isFinite(date.getTime()) &&
      date.toISOString() === milliseconds
    ) {
      return {
        asOf: match[1] + '.' + fraction + 'Z',
        micros: BigInt(date.getTime()) * 1000n + BigInt(fraction.slice(3)),
      };
    }
  }
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    const iso = value.toISOString();
    if (/^\d{4}-/.test(iso) && !iso.startsWith('0000-')) {
      return {
        asOf: iso.replace('Z', '000Z'),
        micros: BigInt(value.getTime()) * 1000n,
      };
    }
  }
  throw new TaxCalculationError(
    'TAX_AS_OF_INVALID',
    'A valid Date or UTC ISO calculation instant is required',
  );
}

function getTaxableBase(value: unknown) {
  if (
    typeof value !== 'string' ||
    !/^0*[0-9]{1,15}(?:\.[0-9]+)?$/.test(value)
  ) {
    throw new TaxCalculationError(
      'TAX_BASE_INVALID',
      'An exact nonnegative taxable base within the monetary range is required',
    );
  }
  const [whole, fraction = ''] = value.split('.');
  return { digits: BigInt(whole + fraction), scale: fraction.length };
}

function getRate(
  code: string,
  rates: readonly TaxRateCandidate[],
  micros: bigint,
) {
  const effective = rates.filter((rate) => {
    if (rate.code !== code) return false;
    const active = isEffectiveAtMicros(
      rate.fromMicros,
      rate.toMicros,
      rate.hasEnd,
      micros,
    );
    if (active === undefined) {
      throw new TaxCalculationError(
        'TAX_RATE_INVALID',
        'Invalid effective period for tax code ' + code,
      );
    }
    return active;
  });
  if (effective.length > 1) {
    throw new TaxCalculationError(
      'TAX_RATE_AMBIGUOUS',
      'Multiple effective tax rates for code ' + code,
    );
  }
  const rate = effective[0];
  if (!rate) {
    throw new TaxCalculationError(
      'TAX_RATE_MISSING',
      'No effective tax rate for code ' + code,
    );
  }
  if (
    typeof rate.id !== 'string' ||
    !rate.id.trim() ||
    typeof rate.ratePercent !== 'string' ||
    !/^0*[0-9]{1,3}(?:\.[0-9]{1,4})?$/.test(rate.ratePercent) ||
    fourDecimalDigits(rate.ratePercent) > 1_000_000n ||
    rate.fromMicros === null
  ) {
    throw new TaxCalculationError(
      'TAX_RATE_INVALID',
      'Invalid source tax rate for code ' + code,
    );
  }
  return {
    ...rate,
    fromMicros: rate.fromMicros,
    percentDigits: fourDecimalDigits(rate.ratePercent),
  };
}

export function prepareTaxCalculation(input: TaxCalculationInput) {
  if (input.currencyCode !== SUPPORTED_CURRENCY) {
    throw new TaxCalculationError(
      'TAX_CURRENCY_INVALID',
      'SYP is the only supported currency',
    );
  }
  const { asOf, micros } = calculationInstant(input.asOf);
  if (!Array.isArray(input.lines)) {
    throw new TaxCalculationError(
      'TAX_LINE_INVALID',
      'Classified target lines are required',
    );
  }
  const ids = new Set<string>();
  const codes = new Set<string>();
  const lines = Array.from(input.lines, (line) => {
    if (
      !line ||
      typeof line.targetLineId !== 'string' ||
      !line.targetLineId.trim() ||
      ids.has(line.targetLineId) ||
      (line.kind !== 'SERVICE' && line.kind !== 'REFUNDABLE_DEPOSIT')
    ) {
      throw new TaxCalculationError(
        'TAX_LINE_INVALID',
        'A unique target line and valid charge kind are required',
      );
    }
    ids.add(line.targetLineId);
    if (line.classification === 'NON_TAXABLE') {
      return {
        targetLineId: line.targetLineId,
        kind: line.kind,
        classification: 'NON_TAXABLE',
      } as const;
    }
    if (line.classification !== 'TAXABLE') {
      throw new TaxCalculationError(
        'TAX_CLASSIFICATION_UNKNOWN',
        'Tax classification is required for target ' + line.targetLineId,
      );
    }
    if (line.kind !== 'SERVICE') {
      throw new TaxCalculationError(
        'TAX_DEPOSIT_PROHIBITED',
        'A refundable deposit cannot be taxed as service revenue',
      );
    }
    if (
      typeof line.taxCode !== 'string' ||
      !line.taxCode.trim() ||
      [...line.taxCode].length > 50
    ) {
      throw new TaxCalculationError(
        'TAX_POLICY_MISSING',
        'An approved tax code is required for target ' + line.targetLineId,
      );
    }
    const base = getTaxableBase(line.adjustedTaxableBase);
    codes.add(line.taxCode);
    return {
      targetLineId: line.targetLineId,
      kind: line.kind,
      classification: 'TAXABLE',
      taxCode: line.taxCode,
      exactTaxableBase: line.adjustedTaxableBase,
      base,
    } as const;
  });

  return {
    asOf,
    codes: [...codes],
    calculate(candidates: readonly TaxRateCandidate[]): TaxCalculationResult {
      const byCode = new Map(
        [...codes].map((code) => [code, getRate(code, candidates, micros)]),
      );
      return {
        currencyCode: SUPPORTED_CURRENCY,
        asOf,
        lines: lines.map((line): TaxLineResult => {
          if (line.classification === 'NON_TAXABLE') return line;
          const rate = byCode.get(line.taxCode)!;
          const digits = line.base.digits * rate.percentDigits;
          // Four places for the percentage and two for division by 100.
          const scale = line.base.scale + 6;
          const roundedTaxAmount = roundMoney(digits, scale);
          if (roundedTaxAmount === undefined) {
            throw new TaxCalculationError(
              'TAX_AMOUNT_OVERFLOW',
              'Tax amount exceeds monetary range for target ' +
                line.targetLineId,
            );
          }
          return {
            targetLineId: line.targetLineId,
            kind: line.kind,
            classification: line.classification,
            exactTaxableBase: line.exactTaxableBase,
            taxCode: rate.code,
            taxRateId: rate.id,
            appliedPercentage: rate.ratePercent,
            effectivePeriod: {
              fromEpochMicros: rate.fromMicros,
              toEpochMicros: rate.toMicros,
            },
            exactTaxAmount: formatDecimal(digits, scale),
            roundedTaxAmount,
          };
        }),
      };
    },
  };
}
