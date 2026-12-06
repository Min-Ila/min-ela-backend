import type { EntityManager } from 'typeorm';
import type { DraftAddressSnapshotResponseDto } from '../dto/draft-details-response.dto.js';

export const ORDER_GEOGRAPHY_PORT = Symbol('ORDER_GEOGRAPHY_PORT');

export interface ResolvedOrderAddress {
  addressId: string;
  /** Versioned, server-built snapshot, not an address-book entity. */
  snapshot: Record<string, unknown>;
}

export interface OrderGeographyPort {
  /**
   * Geography owns this check. Reject unknown, foreign or uncovered addresses.
   * Check active governorate, serviceable zone and valid location. Return a
   * typed/versioned snapshot with schema_version and no private unrelated
   * fields. Read/lock authoritative data using the given transaction context.
   * No routing/distance provider call during draft edits.
   */
  resolveOwnedCoveredAddress(
    addressId: string,
    customerId: string,
    manager: EntityManager,
  ): Promise<ResolvedOrderAddress>;

  /**
   * Pure projection of the saved, versioned snapshot. Never consult the
   * current address book, network, or coverage provider to render it.
   * Unknown snapshot versions must fail closed; map only safe user fields.
   */
  projectDraftAddressSnapshot(
    snapshot: Record<string, unknown>,
  ): DraftAddressSnapshotResponseDto;
}
