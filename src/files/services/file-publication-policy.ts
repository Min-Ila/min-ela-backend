import {
  CATALOG_IMAGE_MIME_TYPES,
  CatalogImagePurpose,
  MAX_CATALOG_IMAGE_BYTES,
} from '../constants/catalog-image-policy.js';
import { FileProcessing } from '../dto/file-view.dto.js';
import type { FileEntity } from '../entities/file.entity.js';
import { FileReconcileState } from '../enums/file-reconcile-state.enum.js';
import { FileStatus } from '../enums/file-status.enum.js';

export const FILE_PUBLICATION_AUTHORITY = Symbol('FILE_PUBLICATION_AUTHORITY');
export const FILE_VIEW_LIFETIME_SECONDS = 15 * 60;

export interface ExactFileOriginal {
  storageKey: string;
  assetId: string;
  revision: string;
}

export interface FilePublicationAuthority {
  acceptsCleanScan(policyVersion: string, scanPassedAt: Date): boolean;
  // Require a protected namespace and a verified, current original binding.
  getCurrentOriginal(
    storageKey: string,
  ): Promise<ExactFileOriginal | undefined>;
  // Issue a protected link bound to this exact original, or withhold delivery.
  signExactOriginal(
    original: ExactFileOriginal,
    expiresInSeconds: number,
  ): Promise<string | undefined>;
}

function isValidDate(value: Date | null): value is Date {
  return value instanceof Date && Number.isFinite(value.getTime());
}

function isEvidenceToken(
  value: string | null,
  maxLength: number,
): value is string {
  return (
    typeof value === 'string' &&
    value.length <= maxLength &&
    /^[a-z0-9][a-z0-9._-]*$/i.test(value)
  );
}

function validReconcileCounters(file: FileEntity): boolean {
  return (
    typeof file.reconcileGeneration === 'string' &&
    /^[1-9][0-9]{0,18}$/.test(file.reconcileGeneration) &&
    BigInt(file.reconcileGeneration) <= 9223372036854775807n &&
    Number.isInteger(file.reconcileAttempts) &&
    file.reconcileAttempts >= 0 &&
    file.reconcileAttempts <= 2147483647
  );
}

function reconcileState(file: FileEntity): FileReconcileState | undefined {
  const state = file.reconcileState;
  if (!validReconcileCounters(file)) return;
  if (
    state === FileReconcileState.DUE
      ? !isValidDate(file.reconcileAfter)
      : file.reconcileAfter !== null
  ) {
    return;
  }
  if (state === FileReconcileState.RUNNING) {
    if (
      typeof file.reconcileLeaseToken !== 'string' ||
      !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(
        file.reconcileLeaseToken,
      ) ||
      !isValidDate(file.reconcileLeaseExpiresAt) ||
      file.reconcileAttempts === 0
    )
      return;
  } else if (
    file.reconcileLeaseToken !== null ||
    file.reconcileLeaseExpiresAt !== null
  ) {
    return;
  }
  if (
    state === FileReconcileState.REVIEW &&
    !isEvidenceToken(file.reconcileOutcomeCode, 50)
  )
    return;
  if (
    file.reconcileOutcomeCode !== null &&
    !isEvidenceToken(file.reconcileOutcomeCode, 50)
  )
    return;
  return state;
}

export function filePublicationEvidence(
  file: FileEntity,
  purpose: CatalogImagePurpose,
  authority?: FilePublicationAuthority,
): ExactFileOriginal | undefined {
  const {
    providerAssetId,
    providerRevision,
    uploadedAt,
    originalVerifiedAt,
    scanPassedAt,
    scanPolicyVersion,
    sizeBytes,
    storageKey,
  } = file;
  if (
    !authority ||
    file.status !== FileStatus.READY ||
    file.deletedAt !== null ||
    !Object.values(CatalogImagePurpose).includes(purpose) ||
    file.purpose !== purpose ||
    !CATALOG_IMAGE_MIME_TYPES.some((mimeType) => mimeType === file.mimeType) ||
    typeof sizeBytes !== 'string' ||
    !/^[1-9][0-9]{0,6}$/.test(sizeBytes) ||
    Number(sizeBytes) > MAX_CATALOG_IMAGE_BYTES ||
    typeof file.checksum !== 'string' ||
    !/^[a-f0-9]{64}$/.test(file.checksum) ||
    typeof storageKey !== 'string' ||
    storageKey.length > 500 ||
    // oxlint-disable-next-line eslint/no-control-regex -- Storage keys reject whitespace and controls.
    !/^[^\s\x00-\x1f\x7f]+$/.test(storageKey) ||
    typeof providerAssetId !== 'string' ||
    providerAssetId.length > 200 ||
    !/^[a-z0-9][a-z0-9-]*$/i.test(providerAssetId) ||
    !isEvidenceToken(providerRevision, 100) ||
    !isEvidenceToken(scanPolicyVersion, 50) ||
    !isValidDate(uploadedAt) ||
    !isValidDate(originalVerifiedAt) ||
    !isValidDate(scanPassedAt) ||
    uploadedAt > originalVerifiedAt ||
    originalVerifiedAt > scanPassedAt ||
    scanPassedAt.getTime() > Date.now() ||
    reconcileState(file) !== FileReconcileState.IDLE ||
    file.reconcileOutcomeCode !== null
  )
    return;

  try {
    if (authority.acceptsCleanScan(scanPolicyVersion, scanPassedAt) === true) {
      return {
        storageKey,
        assetId: providerAssetId,
        revision: providerRevision,
      };
    }
  } catch {
    // An unavailable authority cannot establish publication eligibility.
  }
}

export async function trustedFileOriginal(
  file: FileEntity,
  purpose: CatalogImagePurpose,
  authority?: FilePublicationAuthority,
): Promise<ExactFileOriginal | undefined> {
  const evidence = filePublicationEvidence(file, purpose, authority);
  if (!evidence || !authority) return;

  try {
    const original = await authority.getCurrentOriginal(evidence.storageKey);
    if (
      original?.storageKey === evidence.storageKey &&
      original.assetId === evidence.assetId &&
      original.revision === evidence.revision
    )
      return evidence;
  } catch {
    // An unavailable authority cannot establish publication eligibility.
  }
}

export function fileProcessing(file: FileEntity): FileProcessing | undefined {
  if (file.status === FileStatus.DELETED) return;
  if (file.status === FileStatus.REJECTED) return FileProcessing.COMPLETE;
  switch (reconcileState(file)) {
    case FileReconcileState.DUE:
      return FileProcessing.RETRY_SCHEDULED;
    case FileReconcileState.RUNNING:
      return FileProcessing.PENDING;
    case FileReconcileState.IDLE:
      if (
        file.reconcileOutcomeCode === null &&
        (file.status === FileStatus.PENDING ||
          (file.status === FileStatus.READY &&
            file.providerAssetId === null &&
            file.providerRevision === null &&
            file.originalVerifiedAt === null &&
            file.scanPassedAt === null &&
            file.scanPolicyVersion === null))
      )
        return FileProcessing.PENDING;
      return FileProcessing.REVIEW_REQUIRED;
    default:
      return FileProcessing.REVIEW_REQUIRED;
  }
}
