/** Shared PostgreSQL candidate predicates and lossless interval projection. */
export function effectiveCandidatesClause(alias: string): string {
  const from = alias + '.effectiveFrom';
  const to = alias + '.effectiveTo';
  return `(
    (${from} <= :asOf AND (${to} IS NULL OR :asOf < ${to}))
    OR NOT isfinite(${from})
    OR (${to} IS NOT NULL AND (NOT isfinite(${to}) OR ${to} <= ${from}))
  )`;
}

export function epochMicros(column: string): string {
  return `CASE WHEN isfinite(${column}) THEN trunc(extract(epoch FROM ${column}) * 1000000)::text END`;
}

/** Undefined denotes a malformed interval, including a non-finite endpoint. */
export function isEffectiveAtMicros(
  from: string | null,
  to: string | null,
  hasEnd: boolean,
  instant: bigint,
): boolean | undefined {
  if (
    typeof from !== 'string' ||
    !/^-?\d+$/.test(from) ||
    (hasEnd && (typeof to !== 'string' || !/^-?\d+$/.test(to))) ||
    (!hasEnd && to !== null)
  )
    return undefined;

  const start = BigInt(from);
  const end = to === null ? null : BigInt(to);
  if (end !== null && end <= start) return undefined;
  return start <= instant && (end === null || instant < end);
}
