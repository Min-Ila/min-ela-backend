export function readRoadMeters(meters: unknown) {
  if (typeof meters !== 'number' || !Number.isFinite(meters) || meters < 0) {
    return undefined;
  }

  // Expand the decimal representation of the Geography measurement before doing money arithmetic.
  const [mantissa, exponent = '0'] = String(meters).split('e');
  const [whole, fraction = ''] = mantissa.split('.');
  const scale = fraction.length - Number(exponent);
  const digits = BigInt(whole + fraction);
  return {
    digits: digits * 10n ** BigInt(Math.max(0, -scale)),
    scale: Math.max(0, scale),
  };
}

export function formatDecimal(
  digits: bigint,
  scale: number,
  fixed = false,
): string {
  if (scale === 0) return digits.toString();
  const padded = digits.toString().padStart(scale + 1, '0');
  const whole = padded.slice(0, -scale);
  const fraction = padded.slice(-scale);
  if (fixed) return whole + '.' + fraction;
  const significantFraction = fraction.replace(/0+$/, '');
  return significantFraction ? whole + '.' + significantFraction : whole;
}

export function fourDecimalDigits(amount: string): bigint {
  const [whole, fraction = ''] = amount.split('.');
  return BigInt(whole + fraction.padEnd(4, '0'));
}

/** Return undefined if either result exceeds the 15 integer digits of NUMERIC(19,4). */
export function roundMoney(digits: bigint, scale: number): string | undefined {
  const roundingFactor = 10n ** BigInt(scale - 2);
  const roundedCents = (digits + roundingFactor / 2n) / roundingFactor;
  if (digits >= 10n ** BigInt(15 + scale) || roundedCents >= 10n ** 17n) {
    return undefined;
  }
  return formatDecimal(roundedCents, 2, true);
}
