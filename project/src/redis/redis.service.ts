import {
  Injectable,
  Logger,
  type OnModuleInit,
  type OnModuleDestroy,
} from '@nestjs/common';

import { ConfigService } from '@nestjs/config';

import { Redis } from 'ioredis';
import { isIP } from 'node:net';

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RedisService.name);

  private readonly client: Redis;

  constructor(private readonly configService: ConfigService) {
    const redisUrl = this.configService.getOrThrow<string>('REDIS_URL');
    const url = new URL(redisUrl);
    const hostname = url.hostname.replace(/^\[|\]$/g, '');

    this.client = new Redis(redisUrl, {
      tls:
        url.protocol === 'rediss:'
          ? {
              rejectUnauthorized: true,
              ca: this.configService.get<string>('REDIS_TLS_CA_PEM'),
              servername: isIP(hostname) ? undefined : hostname,
            }
          : undefined,
      lazyConnect: true,

      enableReadyCheck: true,

      enableOfflineQueue: false,

      connectTimeout: 10000,

      commandTimeout: 5000,

      maxRetriesPerRequest: 1,

      autoResendUnfulfilledCommands: false,

      retryStrategy: (times) => Math.min(times * 200, 3000),
    });

    this.client.on('error', () => {
      this.logger.error('Redis connection error');
    });

    this.client.on('reconnecting', () => {
      this.logger.warn('Reconnecting to Redis');
    });
  }

  async onModuleInit(): Promise<void> {
    try {
      await this.client.connect();

      const result = await this.client.ping();

      if (result !== 'PONG') {
        throw new Error('Unexpected Redis ping response');
      }

      this.logger.log('Redis connection established successfully');
    } catch {
      this.client.disconnect();

      this.logger.error('Failed to initialize Redis connection');

      throw new Error('Redis initialization failed');
    }
  }

  getClient(): Redis {
    return this.client;
  }

  async ping(): Promise<boolean> {
    return (await this.client.ping()) === 'PONG';
  }

  onModuleDestroy(): void {
    this.client.disconnect();

    this.logger.log('Redis connection closed');
  }
}
