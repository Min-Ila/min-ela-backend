import { Logger } from '@nestjs/common';
import type { DataSource } from 'typeorm';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AppController } from '../../project/src/app.controller.js';
import type { RedisService } from '../../project/src/redis/redis.service.js';

const OLD = { name: 'Old1796342400002', timestamp: '1796342400002' };
const CURRENT = { name: 'Current1796342400003', timestamp: '1796342400003' };

describe('Health controller', () => {
  function health() {
    const database = {
      isInitialized: true,
      migrations: [{ name: OLD.name }, { name: CURRENT.name }],
      query: vi.fn((sql: string) =>
        Promise.resolve(
          sql.includes('FROM public.migrations')
            ? [OLD, CURRENT]
            : [{ ledger: true, served: true }],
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
    const warn = vi
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    const log = vi
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);
    return { controller, database, redis, warn, log };
  }

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('serves liveness independently and checks both dependencies for readiness', async () => {
    const { controller, database, redis, warn } = health();
    expect(controller.live()).toEqual({ status: 'ok' });
    expect(database.query).not.toHaveBeenCalled();
    expect(redis.ping).not.toHaveBeenCalled();
    await expect(controller.ready()).resolves.toEqual({ status: 'ok' });
    redis.ping.mockResolvedValue(false);
    await expect(controller.ready()).rejects.toMatchObject({
      status: 503,
      code: 'NOT_READY',
      message: 'Service is not ready',
    });
    expect(warn).toHaveBeenLastCalledWith(
      'Readiness failed: REDIS_UNAVAILABLE',
    );
  });

  it.each([
    ['an absent ledger', { ledger: false, served: false }, [], 'EMPTY'],
    ['an empty ledger', { ledger: true, served: false }, [], 'EMPTY'],
    ['pending migrations', { ledger: true, served: false }, [OLD], 'BEHIND'],
    [
      'a mismatched timestamp',
      { ledger: true, served: true },
      [OLD, { ...CURRENT, timestamp: '1796342400004' }],
      'INCOMPATIBLE',
    ],
    [
      'an unknown later migration',
      { ledger: true, served: true },
      [
        OLD,
        CURRENT,
        { name: 'Future1796342400004', timestamp: '1796342400004' },
      ],
      'INCOMPATIBLE',
    ],
    [
      'a gap in the ledger',
      { ledger: true, served: true },
      [CURRENT],
      'INCOMPATIBLE',
    ],
    [
      'missing served objects',
      { ledger: true, served: false },
      [OLD, CURRENT],
      'INCOMPATIBLE',
    ],
  ] as const)(
    'refuses %s with a generic response and logs the reason',
    async (_label, schema, ledger, reason) => {
      const { controller, database, warn, log } = health();
      database.query
        .mockImplementationOnce(async () => [])
        .mockImplementationOnce(async () => [])
        .mockImplementationOnce(async () => [schema])
        .mockImplementationOnce(async () => [...ledger]);
      const failure = await controller.ready().catch((error: unknown) => error);
      expect(failure).toMatchObject({
        code: 'NOT_READY',
        message: 'Service is not ready',
      });
      expect(JSON.stringify(failure)).not.toContain(reason);
      expect(warn).toHaveBeenCalledWith(`Readiness failed: DATABASE_${reason}`);
      // The probe never writes: only read-only session settings and SELECTs.
      for (const [sql] of database.query.mock.calls)
        expect(sql).toMatch(/^\s*(SET TRANSACTION READ ONLY|SET LOCAL|SELECT)/);
      await expect(controller.ready()).resolves.toEqual({ status: 'ok' });
      expect(log).toHaveBeenCalledWith('Readiness recovered');
    },
  );

  it('classifies an unavailable or uninitialized database', async () => {
    const { controller, database, warn } = health();
    database.query.mockRejectedValueOnce(new Error('connection refused'));
    await expect(controller.ready()).rejects.toMatchObject({
      code: 'NOT_READY',
    });
    expect(warn).toHaveBeenLastCalledWith(
      'Readiness failed: DATABASE_UNAVAILABLE',
    );
    database.isInitialized = false;
    warn.mockClear();
    await expect(controller.ready()).rejects.toMatchObject({
      code: 'NOT_READY',
    });
    // Repeated identical failures are not logged again.
    expect(warn).not.toHaveBeenCalled();
  });

  it('returns 503 within its budget and reuses an in-flight database probe', async () => {
    vi.useFakeTimers();
    const { controller, database, warn } = health();
    database.query.mockReturnValue(new Promise(() => {}));
    const checks = Promise.allSettled([controller.ready(), controller.ready()]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await checks).toMatchObject([
      { status: 'rejected', reason: { code: 'NOT_READY' } },
      { status: 'rejected', reason: { code: 'NOT_READY' } },
    ]);
    expect(database.query).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith('Readiness failed: TIMEOUT');
  });
});
