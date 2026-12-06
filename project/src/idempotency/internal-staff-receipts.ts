import { createHash, timingSafeEqual } from 'node:crypto';
import { ConflictException, Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { z } from 'zod';
import {
  IDEMPOTENCY_REQUEST_UNIQUE,
  IdempotencyKeyEntity,
  IdempotencyStatus,
} from './idempotency-key.entity.js';

type ReceiptIntent =
  | {
      kind: 'login';
      attemptId: string;
      userId: string;
      fingerprint: string;
      retainUntil: Date;
    }
  | {
      kind: 'onboarding-proof';
      proofId: string;
      fingerprint: string;
      retainUntil: Date;
    }
  | {
      kind: 'invitation-acceptance';
      onboardingId: string;
      generation: string;
      fingerprint: string;
      retainUntil: Date;
    }
  | {
      kind: 'recovery';
      issuer: string;
      authorizationId: string;
      userId: string;
      fingerprint: string;
    }
  | {
      kind: 'activation';
      onboardingId: string;
      generation: string;
      userId: string;
      employeeNumber: string;
      fingerprint: string;
      retainUntil: Date;
    };

type ReceiptLookup =
  | Exclude<ReceiptIntent, { kind: 'activation' }>
  | Pick<
      Extract<ReceiptIntent, { kind: 'activation' }>,
      'kind' | 'onboardingId' | 'generation' | 'fingerprint'
    >;

const activationBody = z.strictObject({
  userId: z.uuid(),
  employeeNumber: z.string().regex(/^[1-9]\d{0,18}$/),
});

function receiptKey(intent: ReceiptIntent | ReceiptLookup) {
  if (!/^[a-f0-9]{64}$/.test(intent.fingerprint))
    throw new Error('Invalid receipt fingerprint');
  if ('retainUntil' in intent && !Number.isFinite(intent.retainUntil.getTime()))
    throw new Error('Invalid receipt retention deadline');
  let identity: readonly string[];
  switch (intent.kind) {
    case 'login':
      identity = [intent.attemptId.toLowerCase()];
      break;
    case 'onboarding-proof':
      identity = [intent.proofId.toLowerCase()];
      break;
    case 'recovery':
      identity = [intent.issuer, intent.authorizationId];
      break;
    case 'activation':
    case 'invitation-acceptance':
      identity = [intent.onboardingId.toLowerCase(), intent.generation];
      break;
  }
  if (identity.some((value) => value.length === 0))
    throw new Error('Invalid receipt identity');
  return {
    actorKey: 'system:staff-receipts',
    scope: `internal.staff.${intent.kind}`,
    requestKey: createHash('sha256')
      .update(JSON.stringify(identity))
      .digest('hex'),
  };
}

@Injectable()
export class InternalStaffReceipts {
  async consume(
    manager: EntityManager,
    intent: ReceiptIntent,
  ): Promise<string> {
    if (!manager.queryRunner?.isTransactionActive)
      throw new Error('Internal receipt requires an active transaction');
    const key = receiptKey(intent);
    const body =
      intent.kind === 'activation'
        ? activationBody.parse({
            userId: intent.userId,
            employeeNumber: intent.employeeNumber,
          })
        : null;
    const [row]: { id: string }[] = await manager.query(
      `INSERT INTO idempotency_keys
       (actor_key,scope,request_key,request_hash,user_id,status,response_body,expires_at,completed_at)
       VALUES ($1,$2,$3,$4,$5,'COMPLETED',$6,$7,clock_timestamp())
       ON CONFLICT ON CONSTRAINT "${IDEMPOTENCY_REQUEST_UNIQUE}" DO NOTHING RETURNING id`,
      [
        key.actorKey,
        key.scope,
        key.requestKey,
        intent.fingerprint,
        'userId' in intent ? intent.userId : null,
        body,
        'retainUntil' in intent ? intent.retainUntil : 'infinity',
      ],
    );
    if (!row)
      throw new ConflictException(
        'Internal authorization has already been consumed',
      );
    return row.id;
  }

  async readCommitted(manager: EntityManager, intent: ReceiptLookup) {
    const row = await manager.findOneBy(IdempotencyKeyEntity, {
      ...receiptKey(intent),
      status: IdempotencyStatus.COMPLETED,
    });
    const userId = 'userId' in intent ? intent.userId : null;
    if (!row) return null;
    if (
      (intent.kind !== 'activation' && row.userId !== userId) ||
      !/^[a-f0-9]{64}$/.test(row.requestHash) ||
      !timingSafeEqual(
        Buffer.from(row.requestHash, 'hex'),
        Buffer.from(intent.fingerprint, 'hex'),
      )
    )
      throw new ConflictException(
        'Internal authorization fingerprint does not match',
      );
    if (intent.kind === 'activation') {
      const activation = activationBody.parse(row.responseBody);
      if (activation.userId !== row.userId)
        throw new Error('Invalid activation receipt');
      return { id: row.id, activation };
    }
    if (row.responseBody !== null) throw new Error('Invalid one-time receipt');
    return { id: row.id };
  }
}
