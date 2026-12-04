import { HttpStatus, Injectable } from '@nestjs/common';
import { isUUID } from 'class-validator';
import { DataSource, QueryFailedError, type EntityManager } from 'typeorm';

import {
  userAuditContext,
  type AuditContext,
} from '../../audit/audit-event.js';
import { AuditService } from '../../audit/audit.service.js';
import { BusinessException } from '../../common/exceptions/business.exception.js';
import {
  IdempotencyService,
  PRICE_RATE_CREATE_SCOPE,
  PRICE_RATE_REPLACE_SCOPE,
  PRICE_RATE_RETIRE_SCOPE,
} from '../../idempotency/idempotency.service.js';
import { PriceRate } from './entities/price-rate.entity.js';
import {
  PricingAdminInputError,
  validateRateInputStructure,
} from './pricing-admin.dto.js';
import {
  PricingRateCompatibility,
  RateCompatibilityError,
} from './pricing-rate-compatibility.js';

export interface PriceRateCommandContext extends AuditContext {
  /** Stable authenticated subject used to scope existing idempotency keys. */
  readonly subject: string;
  readonly idempotencyKey: string | undefined;
  readonly revalidateAuthorization: (manager: EntityManager) => Promise<void>;
}

const rateKeyFields = [
  'rateType',
  'currencyCode',
  'componentId',
  'serviceId',
  'packageId',
  'deliveryZoneId',
] as const;

type RateInput = ReturnType<typeof validateRateInputStructure>;

function rateView(rate: PriceRate) {
  return {
    id: rate.id,
    rateType: rate.rateType,
    componentId: rate.componentId,
    serviceId: rate.serviceId,
    packageId: rate.packageId,
    deliveryZoneId: rate.deliveryZoneId,
    amount: rate.amount,
    currencyCode: rate.currencyCode,
    pricingUnit: rate.pricingUnit,
    effectiveFrom: rate.effectiveFrom.toISOString(),
    effectiveTo: rate.effectiveTo?.toISOString() ?? null,
  };
}

type RateView = ReturnType<typeof rateView>;
interface RateReplacement {
  retiredRateId: string;
  newRate: RateView;
}

function rateId(value: string): string {
  if (typeof value !== 'string' || !isUUID(value, '4')) {
    throw new BusinessException(
      'INVALID_RATE_ID',
      'A rate UUID is required',
      HttpStatus.BAD_REQUEST,
    );
  }
  return value.toLowerCase();
}

function commandInput(input: unknown): RateInput {
  try {
    return validateRateInputStructure(input);
  } catch (error) {
    if (error instanceof PricingAdminInputError) {
      throw new BusinessException(
        'INVALID_RATE_INPUT',
        'Invalid price rate input',
        HttpStatus.BAD_REQUEST,
        error.fields.map((field) => ({ field })),
      );
    }
    throw error;
  }
}

// Match the precision actually carried by TypeORM's Date representation.
// Compare stored values in SQL so pre-existing sub-millisecond rows are safe.
const effectiveClock = "date_trunc('milliseconds', clock_timestamp())";

@Injectable()
export class PricingRateCommands {
  constructor(
    private readonly source: DataSource,
    private readonly compatibility: PricingRateCompatibility,
    private readonly audit: AuditService,
    private readonly idempotency: IdempotencyService,
  ) {}

  async create(
    input: unknown,
    context: PriceRateCommandContext,
  ): Promise<RateView> {
    const rate = commandInput(input);
    return this.runCommand(
      context,
      PRICE_RATE_CREATE_SCOPE,
      [JSON.stringify(rate)],
      HttpStatus.CREATED,
      async (manager) => {
        await this.compatibility.validate(rate, manager);
        const [{ effectiveAt }]: { effectiveAt: Date }[] = await manager.query(
          `SELECT ${effectiveClock} AS "effectiveAt"`,
        );
        const created = await this.insert(manager, rate, effectiveAt);
        await this.audit.append(manager, {
          ...userAuditContext(context.actorId, context.request),
          eventCategory: 'BUSINESS',
          action: 'PRICE_RATE_CREATED',
          entityType: 'price_rate',
          entityId: created.id,
          afterValue: created,
        });
        return created;
      },
    );
  }

  async replace(
    id: string,
    input: unknown,
    context: PriceRateCommandContext,
  ): Promise<RateReplacement> {
    const target = rateId(id);
    const rate = commandInput(input);
    return this.runCommand(
      context,
      PRICE_RATE_REPLACE_SCOPE,
      [target, JSON.stringify(rate)],
      HttpStatus.OK,
      async (manager) => {
        const current = await this.lockRate(manager, target);
        await this.compatibility.validate(rate, manager);
        if (rateKeyFields.some((field) => current[field] !== rate[field])) {
          throw new BusinessException(
            'PRICE_RATE_KEY_MISMATCH',
            'Replacement must use the same price rate key',
            HttpStatus.CONFLICT,
          );
        }

        const effectiveAt = await this.requireCurrent(manager, target);
        const before = rateView(current);
        await manager.update(PriceRate, target, { effectiveTo: effectiveAt });
        const newRate = await this.insert(manager, rate, effectiveAt);
        await this.audit.append(manager, {
          ...userAuditContext(context.actorId, context.request),
          eventCategory: 'BUSINESS',
          action: 'PRICE_RATE_REPLACED',
          entityType: 'price_rate',
          entityId: target,
          beforeValue: before,
          afterValue: {
            retiredRate: { ...before, effectiveTo: effectiveAt.toISOString() },
            newRate,
          },
        });
        return { retiredRateId: target, newRate };
      },
    );
  }

  async retire(
    id: string,
    reason: unknown,
    context: PriceRateCommandContext,
  ): Promise<never> {
    const target = rateId(id);
    if (typeof reason !== 'string' || !reason.trim()) {
      throw new BusinessException(
        'INVALID_RATE_INPUT',
        'A retirement reason is required',
        HttpStatus.BAD_REQUEST,
        [{ field: 'reason' }],
      );
    }
    return this.runCommand<never>(
      context,
      PRICE_RATE_RETIRE_SCOPE,
      [target, reason.trim()],
      HttpStatus.OK,
      async (manager) => {
        await this.lockRate(manager, target);
        await this.requireCurrent(manager, target);
        // The approved matrix offers no alternate compatible key for any tariff.
        throw new BusinessException(
          'PRICE_RATE_RETIREMENT_REQUIRES_REPLACEMENT',
          'A compatible alternative cannot be proven. Replace the rate atomically.',
          HttpStatus.CONFLICT,
        );
      },
    );
  }

  private async runCommand<T extends object>(
    context: PriceRateCommandContext,
    scope: string,
    values: readonly string[],
    status: number,
    operation: (manager: EntityManager) => Promise<T>,
  ): Promise<T> {
    const request = this.idempotency.identify(
      context.subject,
      scope,
      context.idempotencyKey,
      values,
    );
    try {
      return await this.source.transaction(async (manager) => {
        await context.revalidateAuthorization(manager);
        const record = await this.idempotency.begin(manager, request);
        this.idempotency.assertMatchingRequest(record, request);
        const replay = this.idempotency.response<T>(record);
        if (replay) {
          if (record.userId !== context.actorId || replay.status !== status) {
            throw new BusinessException(
              'PRICE_RATE_REPLAY_INVALID',
              'Stored response cannot be replayed',
              HttpStatus.CONFLICT,
            );
          }
          return replay.body;
        }
        const body = await operation(manager);
        await this.idempotency.complete(
          manager,
          record.id,
          context.actorId,
          status,
          body,
        );
        return body;
      });
    } catch (error) {
      if (error instanceof RateCompatibilityError) {
        throw new BusinessException(
          error.code,
          error.message,
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }
      if (error instanceof QueryFailedError) {
        const { code, constraint } = error.driverError as {
          code?: string;
          constraint?: string;
        };
        if (
          code === '23P01' &&
          constraint === 'EX_price_rates_effective_period'
        ) {
          throw new BusinessException(
            'PRICE_RATE_OVERLAP',
            'A price rate already covers this key and period',
            HttpStatus.CONFLICT,
          );
        }
        if (code === '40001' || code === '40P01') {
          throw new BusinessException(
            'PRICE_RATE_CONCURRENT_CHANGE',
            'Retry the rate command with the same idempotency key',
            HttpStatus.CONFLICT,
          );
        }
        throw new BusinessException(
          'PRICE_RATE_PERSISTENCE_FAILED',
          'The price rate command could not be committed',
          HttpStatus.INTERNAL_SERVER_ERROR,
        );
      }
      throw error;
    }
  }

  private async insert(
    manager: EntityManager,
    { reason: _reason, ...fields }: RateInput,
    effectiveFrom: Date,
  ): Promise<RateView> {
    const result = await manager.insert(PriceRate, {
      ...fields,
      effectiveFrom,
      effectiveTo: null,
    });
    const id = result.identifiers[0]?.id as string;
    return rateView(await manager.findOneByOrFail(PriceRate, { id }));
  }

  private async lockRate(
    manager: EntityManager,
    id: string,
  ): Promise<PriceRate> {
    const rate = await manager.findOne(PriceRate, {
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
    if (!rate) {
      throw new BusinessException(
        'PRICE_RATE_NOT_FOUND',
        'Price rate does not exist',
        HttpStatus.NOT_FOUND,
      );
    }
    return rate;
  }

  private async requireCurrent(
    manager: EntityManager,
    id: string,
  ): Promise<Date> {
    const [state]: {
      effectiveAt: Date;
      current: boolean;
      canClose: boolean;
    }[] = await manager.query(
      `WITH instant AS (SELECT ${effectiveClock} AS at)
       SELECT at AS "effectiveAt",
         effective_from <= at AND (effective_to IS NULL OR effective_to > at) AS current,
         effective_from < at AS "canClose"
       FROM price_rates CROSS JOIN instant WHERE id = $1`,
      [id],
    );
    if (!state.current) {
      throw new BusinessException(
        'PRICE_RATE_NOT_CURRENT',
        'The price rate is expired, retired, replaced or not yet effective',
        HttpStatus.CONFLICT,
      );
    }
    if (!state.canClose) {
      throw new BusinessException(
        'PRICE_RATE_INTERVAL_TOO_SHORT',
        'Retry after the effective instant advances',
        HttpStatus.CONFLICT,
      );
    }
    return state.effectiveAt;
  }
}
