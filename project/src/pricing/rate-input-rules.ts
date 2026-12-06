export const MAX_PRICING_REFERENCE_ID = 2_147_483_647;

export function isRateAmount(value: unknown): value is string {
  return (
    typeof value === 'string' && /^0*[0-9]{1,15}(?:\.[0-9]{1,4})?$/.test(value)
  );
}
