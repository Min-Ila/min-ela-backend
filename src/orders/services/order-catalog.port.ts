import type { EntityManager } from 'typeorm';
import type { DraftPropertyDetailsDto } from '../dto/draft-property-details.dto.js';
import type {
  DraftIssue,
  DraftServiceKind,
  FullMovingScope,
} from '../validators/draft-rules.types.js';

type MovingAddressField = 'originAddressId' | 'destinationAddressId';

/** Authoritative facts projected from Catalog / agreed service code.
 * These are consumer-owned types, not new public Catalog endpoints.
 */
/** Commercial package allowances from the locked Catalog row. */
export type FullMovingPackageFacts = Readonly<{
  id: number;
  serviceId: number;
  code: string;
  includedBoxes: number;
  includedTrips: number;
  includedRentalDays: number;
  includesPacking: boolean;
  includesDisassembly: boolean;
  includesAssembly: boolean;
  includesArrangement: boolean;
}>;

export interface OrderDraftPolicy {
  fullMovingPackage?: FullMovingPackageFacts;
  kind: DraftServiceKind;
  serviceActive: boolean;
  packageActive: boolean | null;
  /** Actual supported optional selections from Catalog. */
  allowedExtraComponentCodes?: readonly string[];
  /** MVP packages must not require inspection. A true legacy flag is a config conflict. */
  packageRequiresInspection?: boolean;
  fullMovingScope?: FullMovingScope;
  /** The agreed two-address workflow maps delivery to origin and return to destination. */
  fullMovingBoxAddresses?: {
    boxDelivery?: MovingAddressField;
    boxReturn?: MovingAddressField;
  };
}

/**
 * Consumer-owned integration boundary. This is not a CatalogModule API.
 * Bind an adapter to the real Catalog public service when its contract is
 * available. Do not bind a permissive placeholder.
 */
export const ORDER_CATALOG_PORT = Symbol('ORDER_CATALOG_PORT');

export interface OrderCatalogPort {
  /**
   * Reject nonexistent, inactive, or unsupported services. Read authoritative
   * catalog data in the supplied transaction and hold the appropriate lock
   * against deactivation until this transaction commits. The adapter owns
   * that logic; Orders must not query or write Catalog tables directly.
   */
  assertServiceCanStartDraft(
    serviceId: number,
    manager: EntityManager,
  ): Promise<void>;

  /**
   * Return the immutable service kind and the proposed package scope. Reject a
   * nonexistent service or a package that does not belong to it. Return active
   * flags even for deactivated rows; existing drafts are still editable.
   * Use the transaction context for authoritative reads, and hold appropriate
   * locks against concurrent changes to the facts used for saving.
   * For mode=read, use the read transaction snapshot without write locks.
   */
  resolveDraftPolicy(
    serviceId: number,
    packageId: number | null,
    manager: EntityManager,
    mode?: 'read' | 'write',
  ): Promise<OrderDraftPolicy>;

  /**
   * Review package suitability of the proposed origin snapshot/property data.
   * Return advisory size-range issues and configuration conflicts; incomplete information is not a reason to
   * delete valid draft edits. Issues must have safe customer-visible messages.
   * No price, reservation or inspection is created, and no data is mutated.
   */
  reviewPackageEligibility(
    packageId: number,
    originSnapshot: Record<string, unknown> | null,
    property: DraftPropertyDetailsDto,
    manager: EntityManager,
  ): Promise<DraftIssue[]>;
}
