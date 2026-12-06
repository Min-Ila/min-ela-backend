import 'reflect-metadata';

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

import { NestFactory } from '@nestjs/core';

import { AppModule } from '../../project/src/app.module.js';
import { RedisService } from '../../project/src/redis/redis.service.js';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
    abortOnError: false,
  });

  const redisService = app.get(RedisService);
  const redis = redisService.getClient();

  const prefix = `min-ela:smoke-test:${randomUUID()}`;

  const valueKey = `${prefix}:value`;
  const counterKey = `${prefix}:counter`;
  const lockKey = `${prefix}:lock`;

  try {
    console.log('Testing Redis integration...');

    // 1. Connection

    assert.equal(await redisService.ping(), true);

    // 2. Store and retrieve data

    assert.equal(await redis.set(valueKey, 'working', 'EX', 60), 'OK');

    assert.equal(await redis.get(valueKey), 'working');

    // 3. Expiration

    const ttl = await redis.ttl(valueKey);

    assert.ok(ttl > 0 && ttl <= 60);

    // 4. Counter operations

    await redis.set(counterKey, '0', 'EX', 60);

    assert.equal(await redis.incr(counterKey), 1);
    assert.equal(await redis.incr(counterKey), 2);

    assert.ok((await redis.ttl(counterKey)) > 0);

    // 5. Conditional writes

    assert.equal(await redis.set(lockKey, 'locked', 'EX', 60, 'NX'), 'OK');

    assert.equal(
      await redis.set(lockKey, 'another-value', 'EX', 60, 'NX'),
      null,
    );

    assert.equal(await redis.get(lockKey), 'locked');

    // 6. Delete data

    assert.equal(await redis.del(valueKey), 1);
    assert.equal(await redis.get(valueKey), null);

    console.log(
      JSON.stringify(
        {
          success: true,
          provider: 'Redis',
          connection: true,
          write: true,
          read: true,
          expiration: true,
          ttlSeconds: ttl,
          counter: true,
          conditionalWrite: true,
          delete: true,
        },
        null,
        2,
      ),
    );
  } finally {
    try {
      await redis.del(valueKey, counterKey, lockKey);
    } finally {
      await app.close();
    }
  }
}

bootstrap().catch((error: unknown) => {
  console.error(
    'Redis smoke test failed:',
    error instanceof Error ? error.name : 'Unknown error',
  );

  process.exitCode = 1;
});
