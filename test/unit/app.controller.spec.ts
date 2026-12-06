import type { DataSource } from 'typeorm';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AppController } from '../../src/app.controller.js';
import type { RedisService } from '../../src/redis/redis.service.js';

describe('Health controller', () => {
  function health() {
    const database = {
      isInitialized: true,
      migrations: [{ name: 'Current1796342400003' }],
      query: vi.fn((sql: string) =>
        Promise.resolve(
          sql.includes('public.migrations')
            ? [{ name: 'Current1796342400003', timestamp: '1796342400003' }]
            : [{ served: true }],
        ),
      ),
      transaction: (
        work: (manager: { query: (sql: string) => unknown }) => unknown,
      ) => work(database),
    };
    const redis = { ping: vi.fn().mockResolvedValue(true) };
    const controller = new AppController(
      database as unknown as DataSource,
      redis as unknown as RedisService,
    );
    return { controller, database, redis };
  }

  afterEach(() => vi.useRealTimers());

  it('serves liveness independently and checks both dependencies for readiness', async () => {
    const { controller, database, redis } = health();
    expect(controller.live()).toEqual({ status: 'ok' });
    expect(database.query).not.toHaveBeenCalled();
    expect(redis.ping).not.toHaveBeenCalled();
    await expect(controller.ready()).resolves.toEqual({ status: 'ok' });
    redis.ping.mockResolvedValue(false);
    await expect(controller.ready()).rejects.toMatchObject({
      status: 503,
      code: 'NOT_READY',
    });
  });

  it('refuses missing, mismatched and advanced histories until the schema is compatible', async () => {
    const { controller, database } = health();
    for (const ledger of [
      [],
      [{ name: 'Current1796342400003', timestamp: '1796342400002' }],
      [
        { name: 'Current1796342400003', timestamp: '1796342400003' },
        { name: 'Future1796342400004', timestamp: '1796342400004' },
      ],
    ]) {
      database.query
        .mockImplementationOnce(async () => [])
        .mockImplementationOnce(async () => [])
        .mockImplementationOnce(async () => [{ served: true }])
        .mockImplementationOnce(async () => ledger);
      await expect(controller.ready()).rejects.toMatchObject({
        code: 'NOT_READY',
      });
    }
    database.query
      .mockImplementationOnce(async () => [])
      .mockImplementationOnce(async () => [])
      .mockImplementationOnce(async () => [{ served: false }]);
    await expect(controller.ready()).rejects.toMatchObject({
      code: 'NOT_READY',
    });
    await expect(controller.ready()).resolves.toEqual({ status: 'ok' });
  });

  it('returns 503 within its budget and reuses an in-flight database probe', async () => {
    vi.useFakeTimers();
    const { controller, database } = health();
    database.query.mockReturnValue(new Promise(() => {}));
    const checks = Promise.allSettled([controller.ready(), controller.ready()]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await checks).toMatchObject([
      { status: 'rejected', reason: { code: 'NOT_READY' } },
      { status: 'rejected', reason: { code: 'NOT_READY' } },
    ]);
    expect(database.query).toHaveBeenCalledTimes(1);
  });
});
