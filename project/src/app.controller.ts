import { Controller, Get, Header, HttpStatus, Logger } from '@nestjs/common';
import { ApiProperty, ApiTags } from '@nestjs/swagger';
import { DataSource } from 'typeorm';

import { Public } from './auth/access-policy.js';
import { BusinessException } from './common/exceptions/business.exception.js';
import { ApiIamOperation } from './config/swagger-iam.js';
import {
  inspectSchemaReadiness,
  type SchemaReadiness,
} from './database/schema-readiness.js';
import { RedisService } from './redis/redis.service.js';

const READINESS_TIMEOUT_MS = 1000;

/** Internal readiness classification; never returned to the caller. */
type DatabaseReadiness = SchemaReadiness | 'UNAVAILABLE';
type ReadinessState =
  | 'READY'
  | 'TIMEOUT'
  | `DATABASE_${Exclude<DatabaseReadiness, 'CURRENT'>}`
  | 'REDIS_UNAVAILABLE';

class HealthView {
  @ApiProperty({ enum: ['ok'], example: 'ok' })
  status!: 'ok';
}

@ApiTags('Health')
@Controller('health')
export class AppController {
  private readonly logger = new Logger(AppController.name);
  private databaseProbe?: Promise<DatabaseReadiness>;
  private redisProbe?: Promise<boolean>;
  private lastState?: ReadinessState;

  constructor(
    private readonly database: DataSource,
    private readonly redis: RedisService,
  ) {}

  @Public()
  @Get('live')
  @Header('Cache-Control', 'no-store')
  @ApiIamOperation('Check process liveness', 200, HealthView, [])
  live() {
    return { status: 'ok' };
  }

  @Public()
  @Get('ready')
  @Header('Cache-Control', 'no-store')
  @ApiIamOperation(
    'Check PostgreSQL schema and Redis readiness',
    200,
    HealthView,
    [503],
  )
  async ready() {
    // Keep at most one probe per dependency in flight even if the HTTP timeout
    // expires before a connection or query finishes.
    this.databaseProbe ??= Promise.resolve()
      .then(() =>
        this.database.isInitialized
          ? inspectSchemaReadiness(this.database)
          : 'UNAVAILABLE',
      )
      .catch((): DatabaseReadiness => 'UNAVAILABLE')
      .finally(() => {
        this.databaseProbe = undefined;
      });
    this.redisProbe ??= Promise.resolve()
      .then(() => this.redis.ping())
      .catch(() => false)
      .finally(() => {
        this.redisProbe = undefined;
      });

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const state = await Promise.race([
        Promise.all([this.databaseProbe, this.redisProbe]).then(
          ([database, redis]): ReadinessState =>
            database !== 'CURRENT'
              ? `DATABASE_${database}`
              : redis
                ? 'READY'
                : 'REDIS_UNAVAILABLE',
        ),
        new Promise<ReadinessState>((resolve) => {
          timer = setTimeout(() => resolve('TIMEOUT'), READINESS_TIMEOUT_MS);
        }),
      ]);
      this.record(state);
      if (state === 'READY') return { status: 'ok' };
      throw new BusinessException(
        'NOT_READY',
        'Service is not ready',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    } finally {
      clearTimeout(timer);
    }
  }

  /** Log transitions only, so frequent probes do not flood the logs. */
  private record(state: ReadinessState) {
    if (state === this.lastState) return;
    if (state === 'READY') {
      if (this.lastState) this.logger.log('Readiness recovered');
    } else this.logger.warn(`Readiness failed: ${state}`);
    this.lastState = state;
  }
}
