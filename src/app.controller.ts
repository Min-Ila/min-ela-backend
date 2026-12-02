import { Controller, Get, Header, HttpStatus } from '@nestjs/common';
import { ApiProperty, ApiTags } from '@nestjs/swagger';
import { DataSource } from 'typeorm';

import { Public } from './auth/access-policy.js';
import { BusinessException } from './common/exceptions/business.exception.js';
import { ApiIamOperation } from './config/swagger-iam.js';
import { RedisService } from './redis/redis.service.js';

const READINESS_TIMEOUT_MS = 1000;

class HealthView {
  @ApiProperty({ enum: ['ok'], example: 'ok' })
  status!: 'ok';
}

@ApiTags('Health')
@Controller('health')
export class AppController {
  private databaseProbe?: Promise<boolean>;
  private redisProbe?: Promise<boolean>;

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
    'Check PostgreSQL and Redis readiness',
    200,
    HealthView,
    [503],
  )
  async ready() {
    // Keep at most one probe per dependency in flight even if the HTTP timeout
    // expires before a connection or query finishes.
    this.databaseProbe ??= Promise.resolve()
      .then(async () => {
        if (!this.database.isInitialized) return false;
        await this.database.query('SELECT 1');
        return true;
      })
      .catch(() => false)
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
      const ready = await Promise.race([
        Promise.all([this.databaseProbe, this.redisProbe]).then((checks) =>
          checks.every(Boolean),
        ),
        new Promise<false>((resolve) => {
          timer = setTimeout(() => resolve(false), READINESS_TIMEOUT_MS);
        }),
      ]);
      if (ready) return { status: 'ok' };
      throw new BusinessException(
        'NOT_READY',
        'Service is not ready',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    } finally {
      clearTimeout(timer);
    }
  }
}
