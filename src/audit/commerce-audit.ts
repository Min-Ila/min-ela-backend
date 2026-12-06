import { z } from 'zod';

import {
  PRICING_UNITS,
  RATE_REGISTRY,
} from '../modules/pricing/rate-registry.js';
import { QuoteStatus } from '../modules/quotes/quote.enums.js';
import { OrderStatus } from '../orders/enums/order-status.enum.js';

const uuid = z.uuid();
const intId = z.int().positive().max(2_147_483_647);
const amount = z.string().regex(/^\d{1,15}\.\d{4}$/);
const timestamp = z.iso.datetime();
const draft = z.strictObject({
  id: uuid,
  orderNumber: z.string().regex(/^ORD-\d{1,19}$/),
  serviceId: intId,
  packageId: intId.nullable(),
  status: z.enum(OrderStatus),
  version: intId,
});
const priceRate = z.strictObject({
  id: uuid,
  rateType: z.enum(Object.keys(RATE_REGISTRY)),
  componentId: intId.nullable(),
  serviceId: intId.nullable(),
  packageId: intId.nullable(),
  deliveryZoneId: intId.nullable(),
  amount,
  currencyCode: z.string().regex(/^SYP$/),
  pricingUnit: z.enum(PRICING_UNITS),
  effectiveFrom: timestamp,
  effectiveTo: timestamp.nullable(),
});

export const draftAudit = z.strictObject({
  action: z.enum([
    'DRAFT_CREATED',
    'DRAFT_UPDATED',
    'DRAFT_DELETED',
    'DRAFT_RESTARTED',
  ]),
  entityType: z.literal('order'),
  entityId: uuid,
  beforeValue: draft.optional(),
  afterValue: draft.nullable(),
});
export const orderQuoteIssuedAudit = z.strictObject({
  action: z.literal('ORDER_QUOTE_ISSUED'),
  entityType: z.literal('order'),
  entityId: uuid,
  beforeValue: draft.extend({ status: z.literal(OrderStatus.DRAFT) }),
  afterValue: draft.extend({
    status: z.literal(OrderStatus.AWAITING_APPROVAL),
  }),
});
export const orderAssessmentRequestedAudit = z.strictObject({
  action: z.literal('ORDER_ASSESSMENT_REQUESTED'),
  entityType: z.literal('order'),
  entityId: uuid,
  beforeValue: draft.extend({ status: z.literal(OrderStatus.DRAFT) }),
  afterValue: draft.extend({
    status: z.literal(OrderStatus.AWAITING_INSPECTION),
  }),
});
export const orderAssessmentQuoteIssuedAudit = z.strictObject({
  action: z.literal('ORDER_ASSESSMENT_QUOTE_ISSUED'),
  entityType: z.literal('order'),
  entityId: uuid,
  beforeValue: draft.extend({
    status: z.literal(OrderStatus.AWAITING_INSPECTION),
  }),
  afterValue: draft.extend({
    status: z.literal(OrderStatus.AWAITING_APPROVAL),
    approvedTripCount: intId,
    assessmentSource: z.literal('DEVELOPMENT_SIMULATED'),
  }),
});
export const orderDemoExecutionAudit = z.strictObject({
  action: z.literal('ORDER_DEMO_EXECUTION_ADVANCED'),
  entityType: z.literal('order'),
  entityId: uuid,
  beforeValue: draft,
  afterValue: draft.extend({
    executionSource: z.literal('DEVELOPMENT_SIMULATED'),
    storageSimulatedCompletedAt: timestamp.optional(),
    closureEvaluatedAt: timestamp.optional(),
  }),
});
export const priceRateCreatedAudit = z.strictObject({
  action: z.literal('PRICE_RATE_CREATED'),
  entityType: z.literal('price_rate'),
  entityId: uuid,
  afterValue: priceRate,
});
export const priceRateReplacedAudit = z.strictObject({
  action: z.literal('PRICE_RATE_REPLACED'),
  entityType: z.literal('price_rate'),
  entityId: uuid,
  beforeValue: priceRate,
  afterValue: z.strictObject({ retiredRate: priceRate, newRate: priceRate }),
});
export const quoteIssuedAudit = z.strictObject({
  action: z.literal('QUOTE_ISSUED'),
  entityType: z.literal('quote'),
  entityId: uuid,
  beforeValue: z
    .strictObject({ quoteId: uuid, status: z.enum(QuoteStatus) })
    .optional(),
  afterValue: z.strictObject({
    quoteId: uuid,
    quoteNo: intId,
    orderId: uuid,
    baseOrderVersion: intId,
    quoteType: z.literal('FINAL'),
    requestHash: z.string().regex(/^[a-f0-9]{64}$/),
    currencyCode: z.literal('SYP'),
    subtotal: amount,
    taxTotal: amount,
    grandTotal: amount,
    expiresAt: timestamp,
    previousQuoteStatus: z
      .enum([QuoteStatus.EXPIRED, QuoteStatus.SUPERSEDED])
      .nullable(),
  }),
});
export const assessmentQuoteIssuedAudit = quoteIssuedAudit.extend({
  action: z.literal('QUOTE_ISSUED_FROM_ASSESSMENT'),
});
export const quoteRejectedAudit = z.strictObject({
  action: z.literal('QUOTE_REJECTED'),
  entityType: z.literal('quote'),
  entityId: uuid,
  afterValue: z.strictObject({
    quoteNo: intId,
    status: z.literal(QuoteStatus.REJECTED),
    reason: z.string().min(1).max(500).nullable(),
  }),
});

export const orderConfirmedAudit = z.strictObject({
  action: z.literal('ORDER_CONFIRMED'),
  entityType: z.literal('order'),
  entityId: uuid,
  beforeValue: draft.extend({
    status: z.literal(OrderStatus.AWAITING_APPROVAL),
  }),
  afterValue: draft.extend({ status: z.literal(OrderStatus.CONFIRMED) }),
});

export const orderRecoveredForReschedulingAudit = z.strictObject({
  action: z.literal('ORDER_RECOVERED_FOR_RESCHEDULING'),
  entityType: z.literal('order'),
  entityId: uuid,
  beforeValue: draft.extend({
    status: z.literal(OrderStatus.AWAITING_APPROVAL),
  }),
  afterValue: draft.extend({ status: z.literal(OrderStatus.DRAFT) }),
});

export const quoteWithdrawnForReschedulingAudit = z.strictObject({
  action: z.literal('QUOTE_WITHDRAWN_FOR_RESCHEDULING'),
  entityType: z.literal('quote'),
  entityId: uuid,
  beforeValue: z.strictObject({ status: z.literal(QuoteStatus.ACTIVE) }),
  afterValue: z.strictObject({
    quoteNo: intId,
    status: z.enum([QuoteStatus.EXPIRED, QuoteStatus.SUPERSEDED]),
    reason: z.literal('APPOINTMENT_EXPIRED'),
  }),
});

export const quoteAcceptedAudit = z.strictObject({
  action: z.literal('QUOTE_ACCEPTED'),
  entityType: z.literal('quote'),
  entityId: uuid,
  beforeValue: z.strictObject({ status: z.literal(QuoteStatus.ACTIVE) }),
  afterValue: z.strictObject({
    status: z.literal(QuoteStatus.ACCEPTED),
    quoteNo: intId,
    resourceConfirmation: z.literal('DEVELOPMENT_SIMULATED'),
  }),
});
