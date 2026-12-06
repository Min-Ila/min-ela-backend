import { createHmac } from 'node:crypto';
import { HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';

import { BusinessException } from '../common/exceptions/business.exception.js';
import type { Environment } from '../config/env.validation.js';
import { RedisService } from '../redis/redis.service.js';

export type RatePolicy = keyof typeof LIMITS;
export const RateLimit = Reflector.createDecorator<RatePolicy>();

// Per-window ceilings for each independently named operation.
const LIMITS = {
  'otp-send': { ip: 15, identity: 8, global: 300 },
  'otp-verify': { ip: 30, identity: 15, global: 600 },
  registration: { ip: 20, identity: 10, global: 300 },
  authentication: { ip: 30, identity: 15, global: 600 },
  // Location resolution checks local polygon boundaries before querying the DB.
  'location-resolve': { ip: 30, identity: 30, global: 600 },
  'staff-admin-read': { ip: 300, identity: 120, windowMs: 60_000 },
  'staff-admin-write': { ip: 300, identity: 30, windowMs: 60_000 },
  'staff-entry': { ip: 30, identity: 30, windowMs: 600_000 },
  'staff-login': { ip: 10, identity: 10, windowMs: 600_000 },
  'staff-session': { ip: 300, identity: 60, windowMs: 60_000 },
  'staff-proof-send': { ip: 300, identity: 5, windowMs: 3_600_000 },
  'staff-proof-verify': { ip: 300, identity: 10, windowMs: 900_000 },
} as const;

// Rejected requests do not spend another bucket's quota. Return the longest
// remaining TTL among the exceeded limits, or zero when all charges succeed.
const TAKE_QUOTA = `
local retry = 0
for i, key in ipairs(KEYS) do
  if tonumber(redis.call('GET', key) or '0') >= tonumber(ARGV[i + 1]) then
    local ttl = redis.call('PTTL', key)
    if ttl < 0 then return -1 end
    retry = math.max(retry, ttl, 1)
  end
end
if retry > 0 then return retry end
for _, key in ipairs(KEYS) do
  if redis.call('INCR', key) == 1 then
    redis.call('PEXPIRE', key, ARGV[1])
  end
end
return 0
`;

@Injectable()
export class HttpRateLimiter {
  private readonly windowMs: number;
  private readonly secret: Buffer;
  private readonly namespace: string;

  constructor(
    config: ConfigService<Environment, true>,
    private readonly redis: RedisService,
  ) {
    this.windowMs =
      config.getOrThrow('HTTP_RATE_LIMIT_WINDOW_SECONDS', { infer: true }) *
      1000;
    this.secret = Buffer.from(
      config.getOrThrow('OTP_HMAC_SECRET', { infer: true }),
      'hex',
    );
    this.namespace = `min-ela:http-rate:v1:${this.tag('namespace')}`;
  }

  async checkNetwork(
    policy: RatePolicy,
    request: Request,
    response: Response,
  ): Promise<void> {
    const ip = request.ip ?? request.socket.remoteAddress;
    if (!ip) throw this.unavailable();

    const prefix = `${this.namespace}:${policy}`;
    const limit = LIMITS[policy];
    if ('windowMs' in limit) {
      await this.check(
        [`${this.namespace}:staff:ip:${this.tag(ip)}`],
        [300],
        response,
        60_000,
      );
      if (limit.ip < 300)
        await this.check(
          [`${prefix}:ip:${this.tag(ip)}`],
          [limit.ip],
          response,
          limit.windowMs,
        );
      return;
    }
    const { ip: ipLimit, global } = limit;
    await this.check(
      [`${prefix}:ip:${this.tag(ip)}`, `${prefix}:global`],
      [ipLimit, global],
      response,
    );
  }

  async checkIdentity(
    policy: RatePolicy,
    subject: string,
    response: Response,
  ): Promise<void> {
    const limit = LIMITS[policy];
    await this.check(
      [`${this.namespace}:${policy}:identity:${this.tag(subject)}`],
      [limit.identity],
      response,
      'windowMs' in limit ? limit.windowMs : this.windowMs,
    );
  }

  private async check(
    keys: string[],
    limits: number[],
    response: Response,
    windowMs = this.windowMs,
  ): Promise<void> {
    let retryMs: unknown;
    try {
      retryMs = await this.redis
        .getClient()
        .eval(TAKE_QUOTA, keys.length, ...keys, windowMs, ...limits);
    } catch {
      throw this.unavailable();
    }
    if (
      typeof retryMs !== 'number' ||
      !Number.isSafeInteger(retryMs) ||
      retryMs < 0
    ) {
      throw this.unavailable();
    }
    if (retryMs > 0) {
      response.setHeader('Retry-After', Math.ceil(retryMs / 1000));
      throw new BusinessException(
        'RATE_LIMITED',
        'Too many requests',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  private tag(value: string): string {
    return createHmac('sha256', this.secret).update(value).digest('hex');
  }

  private unavailable(): BusinessException {
    return new BusinessException(
      'RATE_LIMIT_SERVICE_UNAVAILABLE',
      'Request protection is temporarily unavailable',
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }
}
