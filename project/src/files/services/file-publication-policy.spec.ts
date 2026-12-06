import { describe, expect, it, vi } from 'vitest';

import {
  legacyFileEvidence,
  testFilePublicationAuthority as authority,
  trustedFileEvidence,
} from '../../../../test/support/file-evidence.js';
import { CatalogImagePurpose } from '../constants/catalog-image-policy.js';
import { FileProcessing } from '../dto/file-view.dto.js';
import type { FileEntity } from '../entities/file.entity.js';
import { FileReconcileState } from '../enums/file-reconcile-state.enum.js';
import { FileStatus } from '../enums/file-status.enum.js';
import {
  fileProcessing,
  trustedFileOriginal,
} from './file-publication-policy.js';

const purpose = CatalogImagePurpose.SERVICE_COVER;
const file: FileEntity = {
  ...trustedFileEvidence,
  id: '1d5e7d99-3195-4de8-98aa-1c4825359043',
  storageKey: 'catalog/1d5e7d99-3195-4de8-98aa-1c4825359043',
  uploadedBy: null,
  uploader: null,
  mimeType: 'image/png',
  sizeBytes: '100',
  checksum: 'a'.repeat(64),
  purpose,
  status: FileStatus.READY,
  createdAt: trustedFileEvidence.uploadedAt,
  deletedAt: null,
};

describe('trustedFileOriginal', () => {
  it('accepts complete evidence and compares the current exact-original binding', async () => {
    await expect(
      trustedFileOriginal(file, purpose, authority),
    ).resolves.toEqual({
      storageKey: file.storageKey,
      assetId: file.providerAssetId,
      revision: file.providerRevision,
    });
    await expect(
      trustedFileOriginal(
        {
          ...file,
          reconcileGeneration: '9223372036854775807',
        },
        purpose,
        authority,
      ),
    ).resolves.toBeDefined();
  });

  it.each<[string, Partial<FileEntity>]>([
    ['legacy READY', legacyFileEvidence],
    [
      'partial evidence',
      { ...legacyFileEvidence, providerRevision: file.providerRevision },
    ],
    ['missing asset ID', { providerAssetId: null }],
    ['invalid asset ID', { providerAssetId: 'bad/asset' }],
    ['missing revision', { providerRevision: null }],
    ['invalid revision', { providerRevision: 'bad revision' }],
    ['missing original verification', { originalVerifiedAt: null }],
    ['missing upload confirmation', { uploadedAt: null }],
    ['missing clean result', { scanPassedAt: null }],
    ['invalid verification time', { originalVerifiedAt: new Date(NaN) }],
    ['missing policy version', { scanPolicyVersion: null }],
    ['unsupported policy version', { scanPolicyVersion: 'unknown-policy' }],
    ['unaccepted scan time', { scanPassedAt: new Date('2026-01-02') }],
    [
      'scan before original verification',
      { originalVerifiedAt: new Date('2026-01-02') },
    ],
    [
      'original verification before upload',
      { uploadedAt: new Date('2026-01-02') },
    ],
    ['future scan', { scanPassedAt: new Date('2099-01-01') }],
    ['wrong purpose', { purpose: CatalogImagePurpose.PACKAGE_COVER }],
    ['invalid MIME', { mimeType: 'image/svg+xml' }],
    ['oversized original', { sizeBytes: '5242881' }],
    ['zero size', { sizeBytes: '0' }],
    ['malformed size', { sizeBytes: '1e2' }],
    ['noncanonical checksum', { checksum: 'A'.repeat(64) }],
    ['invalid checksum', { checksum: 'g'.repeat(64) }],
    ['invalid storage key', { storageKey: ' ' }],
    ['pending', { status: FileStatus.PENDING }],
    ['rejected', { status: FileStatus.REJECTED }],
    ['deleted', { status: FileStatus.DELETED }],
    ['logically deleted', { deletedAt: new Date('2026-01-02') }],
    [
      'due reconciliation',
      {
        reconcileState: FileReconcileState.DUE,
        reconcileAfter: new Date('2026-01-03'),
      },
    ],
    [
      'review state',
      {
        reconcileState: FileReconcileState.REVIEW,
        reconcileOutcomeCode: 'ORIGINAL_CHANGED',
      },
    ],
    ['unresolved outcome', { reconcileOutcomeCode: 'ORIGINAL_CHANGED' }],
    ['inconsistent idle state', { reconcileAfter: new Date('2026-01-02') }],
    ['unknown state', { reconcileState: 'UNKNOWN' as FileReconcileState }],
    ['invalid generation', { reconcileGeneration: '0' }],
    ['out of range generation', { reconcileGeneration: '9223372036854775808' }],
    ['negative attempts', { reconcileAttempts: -1 }],
  ])('withholds %s without provider lookup', async (_label, changes) => {
    const getCurrentOriginal = vi.fn(authority.getCurrentOriginal);
    await expect(
      trustedFileOriginal({ ...file, ...changes }, purpose, {
        ...authority,
        getCurrentOriginal,
      }),
    ).resolves.toBeUndefined();
    expect(getCurrentOriginal).not.toHaveBeenCalled();
  });

  it.each([
    { providerRevision: 'other-revision' },
    { providerAssetId: 'other-asset' },
    { storageKey: 'catalog/other' },
  ])(
    'withholds an original when the current binding differs: %o',
    async (changes) => {
      const expected = await authority.getCurrentOriginal(file.storageKey);
      await expect(
        trustedFileOriginal({ ...file, ...changes }, purpose, {
          ...authority,
          getCurrentOriginal: async () => expected,
        }),
      ).resolves.toBeUndefined();
    },
  );

  it('requires an explicit scan policy and a functioning exact-original authority', async () => {
    await expect(trustedFileOriginal(file, purpose)).resolves.toBeUndefined();
    await expect(
      trustedFileOriginal(file, purpose, {
        ...authority,
        acceptsCleanScan: () => {
          throw new Error('policy unavailable');
        },
      }),
    ).resolves.toBeUndefined();
    await expect(
      trustedFileOriginal(file, purpose, {
        ...authority,
        getCurrentOriginal: async () => {
          throw new Error('original unavailable');
        },
      }),
    ).resolves.toBeUndefined();
  });
});

describe('fileProcessing', () => {
  it('projects a well-formed running lease as pending and malformed state as review', () => {
    const running = {
      ...file,
      reconcileState: FileReconcileState.RUNNING,
      reconcileAttempts: 1,
      reconcileLeaseToken: 'a670ea2e-cf8d-4538-9eca-a14de19cafee',
      reconcileLeaseExpiresAt: new Date('2026-01-03'),
    };
    expect(fileProcessing(running)).toBe(FileProcessing.PENDING);
    expect(fileProcessing({ ...running, reconcileLeaseToken: null })).toBe(
      FileProcessing.REVIEW_REQUIRED,
    );
    expect(fileProcessing({ ...file, status: FileStatus.REJECTED })).toBe(
      FileProcessing.COMPLETE,
    );
  });
});
