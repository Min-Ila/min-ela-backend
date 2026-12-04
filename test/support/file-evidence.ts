import { FileReconcileState } from '../../src/modules/files/enums/file-reconcile-state.enum.js';
import type { FilePublicationAuthority } from '../../src/modules/files/services/file-publication-policy.js';

export const legacyFileEvidence = {
  providerAssetId: null,
  providerRevision: null,
  originalVerifiedAt: null,
  scanPassedAt: null,
  scanPolicyVersion: null,
  reconcileGeneration: '1',
  reconcileState: FileReconcileState.IDLE,
  reconcileAttempts: 0,
  reconcileAfter: null,
  reconcileLeaseToken: null,
  reconcileLeaseExpiresAt: null,
  reconcileOutcomeCode: null,
};

export const trustedFileEvidence = {
  ...legacyFileEvidence,
  uploadedAt: new Date('2026-01-01T00:00:00Z'),
  originalVerifiedAt: new Date('2026-01-01T00:01:00Z'),
  scanPassedAt: new Date('2026-01-01T00:02:00Z'),
  providerAssetId: 'fixture-asset',
  providerRevision: 'fixture-revision',
  scanPolicyVersion: 'fixture-scan-policy',
};

export const testFilePublicationAuthority: FilePublicationAuthority = {
  acceptsCleanScan: (version, passedAt) =>
    version === trustedFileEvidence.scanPolicyVersion &&
    passedAt.getTime() === trustedFileEvidence.scanPassedAt.getTime(),
  async getCurrentOriginal(storageKey) {
    return {
      storageKey,
      assetId: trustedFileEvidence.providerAssetId,
      revision: trustedFileEvidence.providerRevision,
    };
  },
  async signExactOriginal(_original, expiresInSeconds) {
    return `https://fixture.invalid/download?token=fixture-signature&lifetime=${expiresInSeconds}`;
  },
};
