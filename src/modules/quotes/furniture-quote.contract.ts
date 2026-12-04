import type { EntityManager } from 'typeorm';

import type { JwtIdentity } from '../../auth/jwt-identity.interface.js';
import type { ElevatorType } from '../../geography/constants/address.enums.js';
import type { AuditContext } from '../../audit/audit.service.js';

export const QUOTE_ORDER_SOURCE = Symbol('QUOTE_ORDER_SOURCE');
export const QUOTE_ISSUANCE_POLICY = Symbol('QUOTE_ISSUANCE_POLICY');

export interface IssueFurnitureQuote extends Pick<AuditContext, 'requestId'> {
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
  readonly serviceId: number;
  readonly serviceSlug: string;
  /** Orders-local readiness only; not a resource or commercial-policy guarantee. */
  readonly submissionReady: boolean;
  readonly tripFlow: 'SINGLE_TRIP' | 'CONSULTATION';
  readonly hasAdditionalServices: boolean;
  readonly origin: QuoteStop;
  readonly destination: QuoteStop;
  readonly movingWindow: { readonly startAt: string; readonly endAt: string };
}

export interface QuoteOrderSource {
  /** Authorize the current owner before replay, independently of order state/version. */
  readOwned(
    orderId: string,
    identity: JwtIdentity,
  ): Promise<QuoteOrderReference>;

  /** Validate current facts only for new issuance, in a short transaction before routing. */
  readIssuable(command: IssueFurnitureQuote): Promise<QuoteOrderFacts>;

  /** Reauthorize and validate expectedVersion and readiness under the owning order lock. */
  lockIssuable(
    command: IssueFurnitureQuote,
    manager: EntityManager,
  ): Promise<QuoteOrderFacts>;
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
