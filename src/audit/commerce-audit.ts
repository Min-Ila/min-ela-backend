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
