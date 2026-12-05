import type { EntityManager } from 'typeorm';
import type {
  BoxQuoteOrderFacts,
  FullMovingQuoteOrderFacts,
  DemoAssessmentJob,
  QuoteStorageSelection,
} from '../../orders/services/order-quote-reader.types.js';

import type { OrderStatus } from '../../orders/enums/order-status.enum.js';
import type { JwtIdentity } from '../../auth/jwt-identity.interface.js';
import type { ElevatorType } from '../../geography/constants/address.enums.js';

export const QUOTE_ORDER_SOURCE = Symbol('QUOTE_ORDER_SOURCE');
export const QUOTE_ISSUANCE_POLICY = Symbol('QUOTE_ISSUANCE_POLICY');

export interface IssueFurnitureQuote {
  /** Correlation issued by the trusted command caller. */
  readonly requestId: string;
  readonly identity: JwtIdentity;
  readonly orderId: string;
  readonly expectedVersion: number;
  readonly idempotencyKey: string | undefined;
}

interface QuoteStop {
  readonly stopId: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly floorNo: number;
  readonly elevatorType: ElevatorType;
}

/** Authorization-only reference, including on idempotent replay. */
export interface QuoteOrderReference {
  readonly orderId: string;
  readonly customerId: string;
}

/** Orders-owned projection for new issuance. No direct Orders reads in Quotes. */
export interface QuoteOrderFacts extends QuoteOrderReference {
  readonly version: number;
  readonly status:
    | OrderStatus.DRAFT
    | OrderStatus.AWAITING_INSPECTION
    | OrderStatus.AWAITING_APPROVAL;
  readonly serviceId: number;
  readonly serviceSlug: 'furniture-moving';
  /** Orders-local readiness only; not a resource or commercial-policy guarantee. */
  readonly submissionReady: boolean;
  readonly tripFlow: 'SINGLE_TRIP' | 'CONSULTATION';
  readonly approvedTripCount?: number;
  readonly assessmentRequestVersion?: number;
  readonly hasAdditionalServices: boolean;
  readonly storage?: QuoteStorageSelection;
  readonly origin: QuoteStop;
  readonly destination: QuoteStop;
  readonly movingWindow: { readonly startAt: string; readonly endAt: string };
}

export type CustomerQuoteFacts =
  QuoteOrderFacts | BoxQuoteOrderFacts | FullMovingQuoteOrderFacts;

export interface QuoteOrderSource {
  /** Authorize the current owner before replay, independently of order state/version. */
  readOwned(
    orderId: string,
    identity: JwtIdentity,
    manager: EntityManager,
  ): Promise<QuoteOrderReference>;

  /** Validate current facts only for new issuance, in a short transaction before routing. */
  readIssuable(command: IssueFurnitureQuote): Promise<CustomerQuoteFacts>;

  /** Reauthorize and validate expectedVersion and readiness under the owning order lock. */
  lockIssuable(
    command: IssueFurnitureQuote,
    manager: EntityManager,
  ): Promise<CustomerQuoteFacts>;

  /** Called after quote/lines are persisted; atomically records the order transition. */
  markIssued(
    command: IssueFurnitureQuote,
    manager: EntityManager,
  ): Promise<number>;
}

/** Separate trusted, server-only source for the assessment worker. */
export interface AssessmentQuoteOrderSource {
  readDemoAssessment(job: DemoAssessmentJob): Promise<QuoteOrderFacts>;
  lockDemoAssessment(
    job: DemoAssessmentJob,
    manager: EntityManager,
  ): Promise<QuoteOrderFacts>;
  markDemoAssessmentIssued(
    job: DemoAssessmentJob,
    operationId: string,
    manager: EntityManager,
  ): Promise<number>;
}
export type QuoteTaxTreatment =
  | { readonly classification: 'TAXABLE'; readonly taxCode: string }
  | { readonly classification: 'NON_TAXABLE' | 'UNKNOWN' };

export interface QuoteIssuancePolicy {
  /** Resolve from approved trusted configuration using the caller snapshot and without network I/O. */
  resolve(
    input: {
      readonly serviceId: number;
      readonly asOf: Date;
      readonly chargeKinds: readonly string[];
    },
    manager: EntityManager,
  ): Promise<{
    readonly expiresAt: Date;
    readonly rounding: 'DEVELOPMENT_HALF_UP';
    readonly taxByChargeKind: Readonly<
      Record<string, QuoteTaxTreatment | undefined>
    >;
  }>;
}
