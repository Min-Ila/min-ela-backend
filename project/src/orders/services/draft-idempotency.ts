import type { DataSource, EntityManager } from 'typeorm';
import type { IdempotencyService } from '../../idempotency/idempotency.service.js';

// DTOs are validated first. Sort object keys, preserve null and array order.
// Explicit null and omitted fields may have different patch meanings.
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, item]) => item !== undefined)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, item]) => [key, canonical(item)]),
    );
  }
  return value;
}

export async function runDraftCommand<T extends object>(
  source: DataSource,
  idempotency: IdempotencyService,
  context: {
    subject: string;
    userId: string;
    scope: string;
    key: string | undefined;
    payload: object;
  },
  operation: (manager: EntityManager) => Promise<T>,
  statusOf: (body: T) => number,
): Promise<T> {
  const request = idempotency.identify(
    context.subject,
    context.scope,
    context.key,
    [JSON.stringify(canonical(context.payload))],
  );
  return source.transaction(async (manager) => {
    const record = await idempotency.begin(manager, request);
    idempotency.assertMatchingRequest(record, request);
    const replay = idempotency.response<T>(record);
    if (replay) {
      if (
        record.userId !== context.userId ||
        replay.status !== statusOf(replay.body)
      ) {
        throw new Error('Invalid stored order command response');
      }
      return replay.body;
    }
    const body = await operation(manager);
    await idempotency.complete(
      manager,
      record.id,
      context.userId,
      statusOf(body),
      body,
    );
    return body;
  });
}
