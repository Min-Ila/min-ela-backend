import { createHash } from 'node:crypto';

import { HttpStatus, Injectable } from '@nestjs/common';
import { QueryFailedError, Raw, type EntityManager } from 'typeorm';

import { BusinessException } from '../common/exceptions/business.exception.js';
import {
  IDEMPOTENCY_REQUEST_UNIQUE,
  IdempotencyKeyEntity,
  IdempotencyStatus,
} from './idempotency-key.entity.js';

export const CUSTOMER_PROVISION_SCOPE = 'customer.provision';
export const PHONE_CHANGE_SCOPE = 'account.phone.change';
export const EMAIL_SYNC_SCOPE = 'account.email.sync';
export const DELIVERY_ZONE_RENAME_SCOPE = 'geography.delivery-zone.rename';
export const FILE_UPLOAD_SCOPE = 'files.upload';
export const WAREHOUSE_CREATE_SCOPE = 'warehouse.create';
export const WAREHOUSE_EDIT_SCOPE = 'warehouse.edit';
export const WAREHOUSE_ELIGIBILITY_SCOPE = 'warehouse.eligibility';
export const STAFF_INVITATION_ISSUE_SCOPE = 'staff.invitation.issue';
export const STAFF_INVITATION_REVOKE_SCOPE = 'staff.invitation.revoke';
export const STAFF_INVITATION_REISSUE_SCOPE = 'staff.invitation.reissue';
export const STAFF_ROLE_SCOPE = 'staff.role';
export const STAFF_WAREHOUSE_SCOPE = 'staff.warehouse';
export const STAFF_SUSPEND_SCOPE = 'staff.suspend';
export const STAFF_DEACTIVATE_SCOPE = 'staff.deactivate';
export const STAFF_REACTIVATE_SCOPE = 'staff.reactivate';
export const CUSTOMER_SUSPEND_SCOPE = 'customer.suspend';
export const CUSTOMER_DEACTIVATE_SCOPE = 'customer.deactivate';

const userRequestScopes = [
  DELIVERY_ZONE_RENAME_SCOPE,
  FILE_UPLOAD_SCOPE,
  WAREHOUSE_CREATE_SCOPE,
  WAREHOUSE_EDIT_SCOPE,
  WAREHOUSE_ELIGIBILITY_SCOPE,
  STAFF_INVITATION_ISSUE_SCOPE,
  STAFF_INVITATION_REVOKE_SCOPE,
  STAFF_INVITATION_REISSUE_SCOPE,
  STAFF_ROLE_SCOPE,
  STAFF_WAREHOUSE_SCOPE,
  STAFF_SUSPEND_SCOPE,
  STAFF_DEACTIVATE_SCOPE,
  STAFF_REACTIVATE_SCOPE,
  CUSTOMER_SUSPEND_SCOPE,
  CUSTOMER_DEACTIVATE_SCOPE,
] as const;
type UserRequestScope = (typeof userRequestScopes)[number];
export const ORDER_DRAFT_CREATE_SCOPE = 'orders.draft.create';
export const ORDER_DRAFT_UPDATE_SCOPE = 'orders.draft.update';
export const ORDER_DRAFT_DELETE_SCOPE = 'orders.draft.delete';
export const ORDER_DRAFT_RESTART_SCOPE = 'orders.draft.restart';
export const PRICE_RATE_CREATE_SCOPE = 'pricing.rates.create';
export const PRICE_RATE_REPLACE_SCOPE = 'pricing.rates.replace';
export const PRICE_RATE_RETIRE_SCOPE = 'pricing.rates.retire';
export const FURNITURE_QUOTE_ISSUE_SCOPE = 'quotes.furniture.issue';
export const QUOTE_ACCEPT_SCOPE = 'quotes.accept';
export const ORDER_RESCHEDULING_RECOVERY_SCOPE = 'orders.rescheduling.recover';

// The original pair is shared across every OTP purpose so existing proof IDs
// keep the same durable uniqueness guarantee after deployment.
const PROOF_SCOPE = 'internal.otp.registration.consume';
const PROOF_ACTOR = 'system:registration-proof';

function digest(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function proofKey(proofId: string) {
  return {
    actorKey: PROOF_ACTOR,
    scope: PROOF_SCOPE,
    requestKey: digest(proofId.toLowerCase()),
  };
}

interface IdempotentRequest {
  readonly actorKey: string;
  readonly scope: string;
  readonly requestKey: string;
  readonly requestHash: string;
}

@Injectable()
export class IdempotencyService {
  identify(
    subject: string,
    scope: string,
    key: string | undefined,
    canonicalValues: readonly string[],
  ): IdempotentRequest {
    return this.identifyRequest('auth0', subject, scope, key, canonicalValues);
  }

  identifyForUser(
    userId: string,
    scope: UserRequestScope,
    key: string | undefined,
    canonicalValues: readonly string[],
  ): IdempotentRequest {
    return this.identifyRequest('user', userId, scope, key, canonicalValues);
  }

  private identifyRequest(
    actorKind: 'auth0' | 'user',
    actorId: string,
    scope: string,
    key: string | undefined,
    canonicalValues: readonly string[],
  ): IdempotentRequest {
    if (!/^[a-z][a-z0-9.-]{0,99}$/.test(scope) || scope.startsWith('internal.'))
      throw new Error('Invalid request idempotency scope');
    if (
      typeof key !== 'string' ||
      key.length > 200 ||
      !/^[A-Za-z0-9._~-]+$/.test(key)
    ) {
      throw new BusinessException(
        'INVALID_IDEMPOTENCY_KEY',
        'A valid Idempotency-Key header is required',
        HttpStatus.BAD_REQUEST,
      );
    }
    return {
      actorKey: `${actorKind}:${digest(actorId)}`,
      scope,
      requestKey: digest(key),
      requestHash: digest(JSON.stringify(canonicalValues)),
    };
  }

  async begin(manager: EntityManager, request: IdempotentRequest) {
    this.requireTransaction(manager);
    this.requirePublicRequest(request);
    const { actorKey, scope, requestKey, requestHash } = request;

    // The conflicting row remains locked even when the WHERE disallows replacement.
    await manager.query(
      `INSERT INTO idempotency_keys (actor_key, scope, request_key, request_hash, expires_at)
       VALUES ($1, $2, $3, $4, clock_timestamp() + interval '24 hours')
       ON CONFLICT ON CONSTRAINT "${IDEMPOTENCY_REQUEST_UNIQUE}" DO UPDATE SET
         id = EXCLUDED.id, request_hash = EXCLUDED.request_hash,
         expires_at = EXCLUDED.expires_at, created_at = EXCLUDED.created_at,
         status = EXCLUDED.status, user_id = NULL, response_status = NULL,
         response_body = NULL, completed_at = NULL
       WHERE idempotency_keys.expires_at <= clock_timestamp()`,
      [actorKey, scope, requestKey, requestHash],
    );
    const record = await manager.findOneByOrFail(IdempotencyKeyEntity, {
      actorKey,
      scope,
      requestKey,
    });
    return record;
  }

  assertMatchingRequest(
    record: IdempotencyKeyEntity,
    request: IdempotentRequest,
  ): void {
    if (record.requestHash !== request.requestHash) {
      throw new BusinessException(
        'IDEMPOTENCY_KEY_CONFLICT',
        'The idempotency key was used with a different request',
        HttpStatus.CONFLICT,
      );
    }
  }

  response<T extends object>(record: IdempotencyKeyEntity) {
    if (record.scope?.startsWith('internal.'))
      throw new Error('Internal receipts do not contain public responses');
    if (record.status !== IdempotencyStatus.COMPLETED) return null;
    if (!record.userId || !record.responseStatus || !record.responseBody)
      throw new Error('Incomplete idempotency response');
    // The server-owned operation scope defines the stored response shape.
    return { status: record.responseStatus, body: record.responseBody as T };
  }

  fileReservation(record: IdempotencyKeyEntity): string | undefined {
    if (record.scope !== FILE_UPLOAD_SCOPE)
      throw new Error('Invalid file receipt scope');
    if (record.responseBody === null) return;
    const { fileId } = record.responseBody as { fileId?: unknown };
    if (typeof fileId !== 'string' || !/^[0-9a-f-]{36}$/.test(fileId))
      throw new Error('Invalid file reservation receipt');
    return fileId;
  }

  async bindFileReservation(
    manager: EntityManager,
    id: string,
    userId: string,
    fileId: string,
  ) {
    this.requireTransaction(manager);
    const result = await manager.update(
      IdempotencyKeyEntity,
      {
        id,
        scope: FILE_UPLOAD_SCOPE,
        status: IdempotencyStatus.IN_PROGRESS,
        responseBody: Raw((column) => `${column} IS NULL`),
      },
      { userId, responseBody: { fileId } },
    );
    if (result.affected !== 1)
      throw new Error('File reservation could not be bound');
  }

  async complete(
    manager: EntityManager,
    id: string,
    userId: string,
    status: number,
    body: object,
  ): Promise<void> {
    this.requireTransaction(manager);
    const result = await manager.update(
      IdempotencyKeyEntity,
      {
        id,
        status: IdempotencyStatus.IN_PROGRESS,
        scope: Raw((column) => `${column} NOT LIKE 'internal.%'`),
      },
      {
        userId,
        status: IdempotencyStatus.COMPLETED,
        responseStatus: status,
        responseBody: body,
        completedAt: () => 'clock_timestamp()',
      },
    );
    if (result.affected !== 1) throw new Error('Idempotency completion failed');
  }

  async recordProofConsumption(
    manager: EntityManager,
    proofId: string,
  ): Promise<void> {
    this.requireTransaction(manager);
    const key = proofKey(proofId);
    try {
      await manager.insert(IdempotencyKeyEntity, {
        ...key,
        requestHash: key.requestKey,
        status: IdempotencyStatus.COMPLETED,
        expiresAt: () => "'infinity'::timestamptz",
        completedAt: () => 'clock_timestamp()',
      });
    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        (error.driverError as { code?: string }).code === '23505' &&
        (error.driverError as { constraint?: string }).constraint ===
          IDEMPOTENCY_REQUEST_UNIQUE
      ) {
        throw new BusinessException(
          'PHONE_VERIFICATION_ALREADY_USED',
          'Phone verification has already been used',
          HttpStatus.CONFLICT,
        );
      }
      throw error;
    }
  }

  async findCommitted(
    manager: EntityManager,
    request: IdempotentRequest,
    attemptId: string,
    proofIds: readonly string[],
  ) {
    const record = await this.findCompletedRequest(manager, request);
    if (
      !record ||
      record.id !== attemptId ||
      record.requestHash !== request.requestHash
    )
      return null;
    for (const proofId of proofIds) {
      if (!(await manager.existsBy(IdempotencyKeyEntity, proofKey(proofId)))) {
        return null;
      }
    }
    return record;
  }

  findCompletedRequest(manager: EntityManager, request: IdempotentRequest) {
    this.requirePublicRequest(request);
    const { actorKey, scope, requestKey } = request;
    return manager.findOneBy(IdempotencyKeyEntity, {
      actorKey,
      scope,
      requestKey,
      status: IdempotencyStatus.COMPLETED,
      expiresAt: Raw((column) => `${column} > clock_timestamp()`),
    });
  }

  private requirePublicRequest(request: IdempotentRequest) {
    if (request.scope.startsWith('internal.'))
      throw new Error('Internal receipts require their own persistence path');
  }

  async cleanupExpiredRequests(
    manager: EntityManager,
    limit = 100,
  ): Promise<number> {
    if (!Number.isInteger(limit) || limit < 1 || limit > 1000) {
      throw new RangeError('Cleanup batch must contain 1 to 1000 records');
    }
    const [batch]: { count: number }[] = await manager.query(
      `WITH expired AS (
        SELECT id FROM idempotency_keys
        WHERE expires_at <= statement_timestamp()
          AND ((status = 'COMPLETED' AND (
                 (actor_key LIKE 'auth0:%' AND scope = ANY($1::text[]))
                 OR (actor_key LIKE 'user:%' AND scope = ANY($2::text[]))
               ))
               OR (status = 'IN_PROGRESS' AND actor_key LIKE 'user:%' AND scope = $3))
        ORDER BY expires_at, id LIMIT $4 FOR UPDATE SKIP LOCKED
      ), removed AS (
        DELETE FROM idempotency_keys WHERE id IN (SELECT id FROM expired) RETURNING id
      ) SELECT count(*)::int AS count FROM removed`,
      [
        [
          CUSTOMER_PROVISION_SCOPE,
          PHONE_CHANGE_SCOPE,
          EMAIL_SYNC_SCOPE,
          ORDER_DRAFT_CREATE_SCOPE,
          ORDER_DRAFT_UPDATE_SCOPE,
          ORDER_DRAFT_DELETE_SCOPE,
          ORDER_DRAFT_RESTART_SCOPE,
          PRICE_RATE_CREATE_SCOPE,
          PRICE_RATE_REPLACE_SCOPE,
          PRICE_RATE_RETIRE_SCOPE,
          FURNITURE_QUOTE_ISSUE_SCOPE,
          QUOTE_ACCEPT_SCOPE,
          ORDER_RESCHEDULING_RECOVERY_SCOPE,
        ],
        userRequestScopes,
        FILE_UPLOAD_SCOPE,
        limit,
      ],
    );
    return batch.count;
  }

  private requireTransaction(manager: EntityManager): void {
    if (!manager.queryRunner?.isTransactionActive)
      throw new Error('An active idempotency transaction is required');
  }
}
