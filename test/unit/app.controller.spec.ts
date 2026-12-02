import type { DataSource } from 'typeorm';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AppController } from '../../src/app.controller.js';
import type { RedisService } from '../../src/redis/redis.service.js';

describe('Health controller', () => {
  function health() {
    const database = {
      isInitialized: true,
      query: vi.fn().mockResolvedValue([{ '?column?': 1 }]),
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
