import type { ServiceComponentCode } from '../../modules/catalog/constants/service-component-code.js';
import type { JwtIdentity } from '../../auth/jwt-identity.interface.js';
import type { PermissionRegistry } from '../../permissions/permission-registry.js';
import type { OrderStatus } from '../enums/order-status.enum.js';
import type { FurnitureMovingLocationFacts } from './furniture-moving-quote-facts.js';

/** Authorization-only result, also usable for idempotent replay after issuance. */
export interface OwnedQuoteOrderReference {
  readonly orderId: string;
  readonly customerId: string;
}

export interface ReadFurnitureQuoteCommand {
  readonly identity: JwtIdentity;
  readonly orderId: string;
  readonly expectedVersion: number;
}

/** Validated calendar selection, never a customer-supplied price. */
export interface QuoteStorageSelection {
  readonly storageStartDate: string;
  readonly storageEndDate: string;
  readonly storageDays: number;
}

/** Orders-owned facts; additional issuance policies must be checked by their owners. */
export interface FurnitureQuoteOrderFacts extends OwnedQuoteOrderReference {
  readonly version: number;
  readonly status:
    | OrderStatus.DRAFT
    | OrderStatus.AWAITING_INSPECTION
    | OrderStatus.AWAITING_APPROVAL;
  readonly serviceId: number;
  readonly serviceSlug: 'furniture-moving';
  /** Orders-local readiness only; not an availability or booking guarantee. */
  readonly submissionReady: true;
  readonly tripFlow: 'SINGLE_TRIP' | 'CONSULTATION';
  readonly approvedTripCount?: number;
  readonly assessmentRequestVersion?: number;
  readonly hasAdditionalServices: false;
  readonly storage?: QuoteStorageSelection;
  readonly origin: FurnitureMovingLocationFacts & { readonly stopId: string };
  readonly destination: FurnitureMovingLocationFacts & {
    readonly stopId: string;
  };
  readonly movingWindow: { readonly startAt: string; readonly endAt: string };
}

export type QuoteOwnerPermission =
  | typeof PermissionRegistry.QUOTES_REQUEST.code
  | typeof PermissionRegistry.QUOTES_READ.code
  | typeof PermissionRegistry.QUOTES_REJECT.code;

export interface QuoteDecisionOrderReference extends OwnedQuoteOrderReference {
  readonly version: number;
  readonly status: OrderStatus.AWAITING_APPROVAL;
}

/** ORD-01. A locked, recovery-eligible order inside the caller's transaction. */
export interface RecoverableQuoteOrderReference extends OwnedQuoteOrderReference {
  readonly version: number;
  readonly status: OrderStatus.AWAITING_APPROVAL;
}

/** Internal persisted request reference; never an HTTP DTO or a customer command. */
export interface DemoAssessmentJob {
  readonly orderId: string;
  readonly customerId: string;
  readonly expectedVersion: number;
}

/** Complete persisted facts for the two box services. Warehouse and vehicle
 * availability are separate operational dependencies, not order inputs. */
export type BoxQuoteOrderFacts = OwnedQuoteOrderReference & {
  readonly version: number;
  readonly status: OrderStatus.DRAFT | OrderStatus.AWAITING_APPROVAL;
  readonly serviceId: number;
  readonly submissionReady: true;
  readonly boxQuantity: number;
  readonly storage?: QuoteStorageSelection;
  readonly calculator:
    | import('../box-calculator/box-calculator-estimator.js').BoxCalculatorSnapshot
    | null;
  readonly delivery: BoxQuoteStop;
  readonly collection: BoxQuoteStop;
  readonly deliveryWindow: QuoteWindow;
  readonly returnWindow: QuoteWindow;
} & (
    | { readonly serviceSlug: 'box-rental'; readonly packingByCompany: false }
    | {
        readonly serviceSlug: 'box-rental-moving';
        readonly packingByCompany: boolean;
        readonly origin: BoxQuoteStop;
        readonly destination: BoxQuoteStop;
        readonly movingWindow: QuoteWindow;
      }
  );
export interface BoxQuoteStop {
  readonly stopId: string;
  readonly latitude: number;
  readonly longitude: number;
}
export interface QuoteWindow {
  readonly startAt: string;
  readonly endAt: string;
}
export type FullMovingExtra =
  | ServiceComponentCode.PACKING
  | ServiceComponentCode.DISASSEMBLY
  | ServiceComponentCode.ASSEMBLY
  | ServiceComponentCode.ARRANGEMENT;
export type FullMovingQuoteOrderFacts = OwnedQuoteOrderReference & {
  readonly serviceSlug: 'full-moving';
  readonly serviceId: number;
  readonly version: number;
  readonly status: OrderStatus.DRAFT | OrderStatus.AWAITING_APPROVAL;
  readonly submissionReady: true;
  readonly package: import('./order-catalog.port.js').FullMovingPackageFacts;
  readonly selectedComponents: readonly FullMovingExtra[];
  readonly origin: FurnitureQuoteOrderFacts['origin'];
  readonly destination: FurnitureQuoteOrderFacts['destination'];
  readonly movingWindow: QuoteWindow;
  readonly rental: {
    readonly delivery: BoxQuoteStop;
    readonly collection: BoxQuoteStop;
    readonly deliveryWindow: QuoteWindow;
    readonly returnWindow: QuoteWindow;
  } | null;
  readonly storage?: QuoteStorageSelection;
};
export type CustomerQuoteOrderFacts =
  FurnitureQuoteOrderFacts | BoxQuoteOrderFacts | FullMovingQuoteOrderFacts;
