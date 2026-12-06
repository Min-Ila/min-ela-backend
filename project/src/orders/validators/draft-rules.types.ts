import type { DraftAddressesDto } from '../dto/draft-addresses.dto.js';
import type { DraftContactsDto } from '../dto/draft-contacts.dto.js';
import type { DraftWindowsDto } from '../dto/draft-windows.dto.js';
import type { DraftStorageState } from './draft-storage.js';
import type { UpdateDraftOrderDto } from '../dto/update-draft-order.dto.js';
import type {
  DraftReadinessIssueDto,
  DraftSubmissionValidationReportDto,
} from '../dto/draft-readiness-response.dto.js';

/** Internal service kinds, not catalog slugs, database IDs or API values.
 * The Orders service must resolve these from the immutable Catalog identity.
 */
export type DraftServiceKind =
  'BOX_RENTAL' | 'BOX_RENTAL_MOVING' | 'FURNITURE_MOVING' | 'FULL_MOVING';

export type DraftAddressField = keyof DraftAddressesDto;
export type DraftPhase = keyof DraftWindowsDto;

/** Plain internal representation of a time window.
 * Independent from API DTO classes and their validation decorators.
 */
export interface DraftTimeWindowState {
  startAt: string;
  endAt: string;
}

export type DraftWindowsState = Partial<
  Record<DraftPhase, DraftTimeWindowState | null>
>;

export type DraftIssue = DraftReadinessIssueDto;

/** Only resolved, server-owned package/component facts. Not an input DTO.
 * This is a local projection, not a proposed Catalog public API.
 */
export interface FullMovingScope {
  phases: readonly DraftPhase[];
  contacts: readonly (keyof DraftContactsDto)[];
  allowsBoxQuantityUpdate: boolean;
  allowedExtraComponentCodes: readonly string[];
}

/** Local projection of the persisted draft, not a second entity or JSON schema.
 * Address presence is derived from valid order snapshots, not live address IDs:
 * deleting an address-book entry must not erase its order snapshot.
 */
export type DraftRuleState = Pick<
  UpdateDraftOrderDto,
  | 'packageId'
  | 'propertyDetails'
  | 'boxQuantity'
  | 'inspectionRequested'
  | 'extraComponentCodes'
> & {
  temporaryStorage?: DraftStorageState;
  /** Backend-owned persisted value; never supplied by the customer. */
  tripCount?: number | null;
  /** Trusted assessment result, never a customer input. */
  approvedInspectionTripCount?: number;
  windows?: DraftWindowsState;
  addressFields: readonly DraftAddressField[];
};

/** Local issues only. A complete result is NOT authorization to quote/book. */
export interface DraftRequirements {
  missingFields: string[];
  issues: DraftIssue[];
}

/** The existing local rules stay separate from the normalized review report. */
export interface EvaluatedDraftRequirements extends DraftRequirements {
  validation: DraftSubmissionValidationReportDto;
}
