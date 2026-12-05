import { createHash, randomUUID } from 'node:crypto';
import {
  NotFoundException,
  PayloadTooLargeException,
  ServiceUnavailableException,
} from '@nestjs/common';
import sharp from 'sharp';
import type { DataSource } from 'typeorm';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { AuditCorrelation } from '../../../audit/audit-event.js';
import type { AuditService } from '../../../audit/audit.service.js';
import type { GeographyAccessService } from '../../../geography/services/geography-access.service.js';
import {
  FILE_UPLOAD_SCOPE,
  IdempotencyService,
} from '../../../idempotency/idempotency.service.js';
import {
  IdempotencyStatus,
  type IdempotencyKeyEntity,
} from '../../../idempotency/idempotency-key.entity.js';
import { RoleCode } from '../../../roles/role-code.enum.js';
import { UserStatus } from '../../../users/user-status.enum.js';
import type { UserEntity } from '../../../users/user.entity.js';
import { CatalogImagePurpose } from '../constants/catalog-image-policy.js';
import type { FileEntity } from '../entities/file.entity.js';
import { FileReconcileState as State } from '../enums/file-reconcile-state.enum.js';
import { FileStatus as Status } from '../enums/file-status.enum.js';
import type { CatalogImageScanner } from './catalog-image-scanner.js';
import type { CloudinaryStorageService } from './cloudinary-storage.service.js';
import type { FilePublicationAuthority } from './file-publication-policy.js';
import {
  FileWorkflow,
  sameFileLease,
  type FileMutationContext,
} from './file-workflow.service.js';

const userId = randomUUID();
const assetId = 'verified-asset';
const revision = 'verified-revision';
const purpose = CatalogImagePurpose.SERVICE_COVER;
const context: FileMutationContext = {
  authentication: {
    kind: 'staff-session',
    sessionId: randomUUID(),
    account: {
      id: userId,
      roleId: 1,
      role: { id: 1, code: RoleCode.ADMIN },
      status: UserStatus.ACTIVE,
    } as UserEntity,
  },
  request: AuditCorrelation.fromResponse({ getHeader: () => randomUUID() }),
};

let bytes: Buffer;
let checksum: string;
beforeAll(async () => {
  bytes = await sharp({
    create: { width: 2, height: 2, channels: 3, background: '#ffb100' },
  })
    .png()
    .toBuffer();
  checksum = createHash('sha256').update(bytes).digest('hex');
});

function fixture(withAuthority = true, idempotency = new IdempotencyService()) {
  const id = randomUUID();
  let active = false;
  let now = new Date();
  let referenced = false;
  let row: FileEntity = {
    id,
    storageKey: `catalog/${id}`,
    mimeType: 'image/png',
    sizeBytes: String(bytes.length),
    checksum,
    purpose,
    createdAt: now,
    uploadedBy: userId,
    status: Status.PENDING,
    deletedAt: null,
    reconcileState: State.IDLE,
    reconcileAttempts: 0,
    reconcileGeneration: '1',
    reconcileLeaseToken: null,
    reconcileLeaseExpiresAt: null,
    reconcileAfter: null,
    reconcileOutcomeCode: null,
    providerAssetId: null,
    providerRevision: null,
    originalVerifiedAt: null,
    scanPassedAt: null,
    scanPolicyVersion: null,
    uploadedAt: null,
  } as FileEntity;
  const manager = {
    findOne: vi.fn(async (_entity: unknown, _options: unknown) => ({ ...row })),
    query: vi.fn(async (sql: string) =>
      sql.includes('AS referenced') ? [{ referenced }] : [{ now }],
    ),
    save: vi.fn(async (_entity: unknown, changes: Partial<FileEntity>) => {
      row = { ...row, ...changes };
      return { ...row };
    }),
    update: vi.fn(
      async (_entity: unknown, _id: string, changes: Partial<FileEntity>) => {
        row = { ...row, ...changes };
        return { affected: 1 };
      },
    ),
  };
  const db = {
    transaction: vi.fn(
      async (
        _isolation: string,
        run: (manager: unknown) => Promise<unknown>,
      ) => {
        expect(active).toBe(false);
        const startingRow = { ...row };
        active = true;
        try {
          return await run(manager);
        } catch (error) {
          row = startingRow;
          throw error;
        } finally {
          active = false;
        }
      },
    ),
  };
  const observe = vi.fn(async (storageKey: string) => {
    expect(active).toBe(false);
    return { storageKey, assetId, revision, buffer: bytes };
  });
  const upload = vi.fn(async () => {
    expect(active).toBe(false);
    expect(row.reconcileState).toBe(State.RUNNING);
  });
  const scan = vi.fn<CatalogImageScanner['scan']>(async () => {
    expect(active).toBe(false);
    return {
      verdict: 'clean',
      evidence: {
        checksum,
        sizeBytes: bytes.length,
        scanPolicyVersion: 'policy-1',
        scanPassedAt: new Date(),
      },
    };
  });
  const audit = vi.fn<AuditService['append']>(async () => {
    expect(active).toBe(true);
  });
  const access = { requireCurrentAdmin: vi.fn(async () => userId) };
  const authority: FilePublicationAuthority = {
    acceptsCleanScan: (key) => key === 'policy-1',
    getCurrentOriginal: async (storageKey) => {
      expect(active).toBe(false);
      return { storageKey, assetId, revision };
    },
    signExactOriginal: async () => undefined,
  };
  const service = new FileWorkflow(
    db as unknown as DataSource,
    {
      observeAuthenticatedOriginal: observe,
      uploadAuthenticatedImage: upload,
    } as unknown as CloudinaryStorageService,
    access as unknown as GeographyAccessService,
    idempotency,
    { append: audit },
    { scan },
    withAuthority ? authority : undefined,
  );
  return {
    service,
    id,
    manager,
    audit,
    upload,
    observe,
    scan,
    current: () => row,
    markReferenced: () => {
      referenced = true;
    },
    set: (changes: Partial<FileEntity>) => {
      row = { ...row, ...changes };
    },
    advance: (ms: number) => {
      now = new Date(now.getTime() + ms);
    },
  };
}

describe('File durable work', () => {
  it('rejects invalid upload metadata and purpose before reserving or contacting storage', async () => {
    const test = fixture();
    const input = { mimeType: 'image/png', sizeBytes: bytes.length, purpose };
    await expect(
      test.service.upload(
        bytes,
        { ...input, sizeBytes: bytes.length + 1 },
        context,
      ),
    ).rejects.toBeDefined();
    await expect(
      test.service.upload(
        bytes,
        { ...input, purpose: 'other' as typeof purpose },
        context,
      ),
    ).rejects.toBeDefined();
    expect(test.manager.save).not.toHaveBeenCalled();
    expect(test.upload).not.toHaveBeenCalled();
    expect(test.observe).not.toHaveBeenCalled();
  });

  it('does not contact storage when the database reservation fails', async () => {
    const test = fixture();
    test.manager.save.mockRejectedValueOnce(new Error('reservation failed'));
    await expect(
      test.service.upload(
        bytes,
        {
          mimeType: 'image/png',
          sizeBytes: bytes.length,
          purpose,
        },
        context,
      ),
    ).rejects.toThrow('reservation failed');
    expect(test.upload).not.toHaveBeenCalled();
    expect(test.observe).not.toHaveBeenCalled();
  });

  it('retains the reserved key and withholds a file ID after an unconfirmed upload', async () => {
    const test = fixture();
    test.upload.mockRejectedValueOnce(new Error('uncertain upload'));
    test.observe.mockRejectedValueOnce(new NotFoundException());
    await expect(
      test.service.upload(
        bytes,
        {
          mimeType: 'image/png',
          sizeBytes: bytes.length,
          purpose,
        },
        context,
      ),
    ).rejects.toMatchObject({ status: 503 });
    expect(test.observe).toHaveBeenCalledExactlyOnceWith(
      test.current().storageKey,
    );
    expect(test.current().uploadedAt).toBeNull();
  });

  it.each(['AUDIT_UNAVAILABLE', 'LOST_LEASE'] as const)(
    'withholds a file ID when confirmation cannot commit (%s)',
    async (failure) => {
      const test = fixture();
      if (failure === 'AUDIT_UNAVAILABLE')
        test.audit
          .mockResolvedValueOnce(undefined)
          .mockRejectedValueOnce(new Error('Audit unavailable'));
      else
        test.observe.mockImplementationOnce(async (storageKey) => {
          test.set({ reconcileLeaseToken: randomUUID() });
          return { storageKey, assetId, revision, buffer: bytes };
        });
      await expect(
        test.service.upload(
          bytes,
          {
            mimeType: 'image/png',
            sizeBytes: bytes.length,
            purpose,
          },
          context,
        ),
      ).rejects.toBeDefined();
      expect(test.upload).toHaveBeenCalledOnce();
      expect(test.current().uploadedAt).toBeNull();
    },
  );

  it.each(['size', 'mime', 'decode'] as const)(
    'rejects an invalid stored original before scanning (%s)',
    async (problem) => {
      const test = fixture();
      if (problem === 'size') test.set({ sizeBytes: String(bytes.length + 1) });
      if (problem === 'mime') test.set({ mimeType: 'image/jpeg' });
      if (problem === 'decode') {
        const corrupt = Buffer.from(bytes);
        corrupt.fill(0, 24);
        test.set({
          checksum: createHash('sha256').update(corrupt).digest('hex'),
        });
        test.observe.mockImplementationOnce(async (storageKey) => ({
          storageKey,
          assetId,
          revision,
          buffer: corrupt,
        }));
      }
      await test.service.finalize(test.id, context);
      expect(test.scan).not.toHaveBeenCalled();
      expect(test.current().status).toBe(Status.REJECTED);
    },
  );

  it.each([
    [new NotFoundException(), Status.PENDING],
    [new PayloadTooLargeException(), Status.REJECTED],
    [new ServiceUnavailableException(), Status.PENDING],
  ])(
    'handles stored-original errors without publishing or scanning (%s)',
    async (error, status) => {
      const test = fixture();
      test.observe.mockRejectedValueOnce(error);
      await test.service.finalize(test.id, context);
      expect(test.current()).toMatchObject({ status, scanPassedAt: null });
      expect(test.scan).not.toHaveBeenCalled();
    },
  );

  it.each([
    [false, Status.PENDING],
    [true, Status.REJECTED],
  ] as const)(
    'withholds publication after scanner outage or infection (%s)',
    async (infected, status) => {
      const test = fixture();
      if (infected) test.scan.mockResolvedValueOnce('infected');
      else test.scan.mockRejectedValueOnce(new Error('scanner unavailable'));
      await test.service.finalize(test.id, context);
      expect(test.current()).toMatchObject({ status, scanPassedAt: null });
    },
  );

  it.each([Status.READY, Status.REJECTED] as const)(
    'leaves a confirmed %s file unchanged on repeated finalization',
    async (status) => {
      const test = fixture();
      if (status === Status.REJECTED)
        test.scan.mockResolvedValueOnce('infected');
      await test.service.finalize(test.id, context);
      expect(test.current().status).toBe(status);
      await test.service.finalize(test.id, context);
      expect(test.scan).toHaveBeenCalledOnce();
      expect(test.observe).toHaveBeenCalledOnce();
    },
  );

  it('checks Catalog references under lock and leaves the tombstone unchanged on repeat', async () => {
    const test = fixture();
    test.markReferenced();
    await expect(
      test.service.delete(test.id, 'fixture', context),
    ).rejects.toMatchObject({ status: 409 });
    expect(test.manager.findOne).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ lock: { mode: 'pessimistic_write' } }),
    );
    expect(test.manager.update).not.toHaveBeenCalled();

    const available = fixture();
    await available.service.delete(available.id, 'fixture', context);
    await available.service.delete(available.id, 'fixture', context);
    expect(available.current().status).toBe(Status.DELETED);
    expect(available.manager.update).toHaveBeenCalledOnce();
    expect(available.audit).toHaveBeenCalledOnce();
  });

  it('commits a reservation before ambiguous upload and confirms the observed exact bytes', async () => {
    const test = fixture();
    test.upload.mockRejectedValueOnce(new Error('uncertain remote outcome'));
    await expect(
      test.service.upload(
        bytes,
        { mimeType: 'image/png', sizeBytes: bytes.length, purpose },
        context,
      ),
    ).resolves.toEqual({ fileId: expect.any(String) });
    expect(test.audit.mock.calls.map(([, event]) => event.action)).toEqual([
      'FILE_UPLOAD_RESERVED',
      'FILE_UPLOAD_CONFIRMED',
    ]);
    expect(test.current()).toMatchObject({
      providerAssetId: assetId,
      providerRevision: revision,
      status: Status.PENDING,
      reconcileState: State.DUE,
      scanPassedAt: null,
    });
    expect(test.scan).not.toHaveBeenCalled();
  });

  it('replays a confirmed same-key reservation and rejects a different fingerprint before remote work', async () => {
    const receipts = new IdempotencyService();
    const receipt = {
      id: randomUUID(),
      scope: FILE_UPLOAD_SCOPE,
      status: IdempotencyStatus.IN_PROGRESS,
      responseBody: null,
    } as IdempotencyKeyEntity;
    vi.spyOn(receipts, 'begin').mockImplementation(async (_manager, intent) => {
      receipt.requestHash ??= intent.requestHash;
      return receipt;
    });
    vi.spyOn(receipts, 'bindFileReservation').mockImplementation(
      async (_manager, _id, userId, fileId) => {
        Object.assign(receipt, { userId, responseBody: { fileId } });
      },
    );
    vi.spyOn(receipts, 'complete').mockImplementation(
      async (_manager, _id, userId, status, responseBody) => {
        Object.assign(receipt, {
          userId,
          status: IdempotencyStatus.COMPLETED,
          responseStatus: status,
          responseBody,
        });
      },
    );
    const test = fixture(true, receipts);
    const input = { mimeType: 'image/png', sizeBytes: bytes.length, purpose };
    const first = await test.service.upload(
      bytes,
      input,
      context,
      'fixture-key',
    );
    await expect(
      test.service.upload(bytes, input, context, 'fixture-key'),
    ).resolves.toEqual(first);
    await expect(
      test.service.upload(
        bytes,
        { ...input, purpose: CatalogImagePurpose.PACKAGE_COVER },
        context,
        'fixture-key',
      ),
    ).rejects.toMatchObject({ status: 409 });
    expect(test.upload).toHaveBeenCalledOnce();
    expect(test.observe).toHaveBeenCalledOnce();
  });

  it('rolls back mandatory reservation Audit before storage or scanning starts', async () => {
    const test = fixture();
    test.audit.mockRejectedValueOnce(new Error('Audit unavailable'));
    await expect(
      test.service.upload(
        bytes,
        { mimeType: 'image/png', sizeBytes: bytes.length, purpose },
        context,
      ),
    ).rejects.toThrow('Audit unavailable');
    expect(test.current().reconcileState).toBe(State.IDLE);
    expect(test.upload).not.toHaveBeenCalled();
    expect(test.observe).not.toHaveBeenCalled();
  });

  it('publishes only qualified clean evidence for the exact observed original', async () => {
    const test = fixture();
    await test.service.finalize(test.id, context);
    expect(test.current()).toMatchObject({
      status: Status.READY,
      providerAssetId: assetId,
      providerRevision: revision,
      scanPolicyVersion: 'policy-1',
      reconcileState: State.IDLE,
    });
    expect(test.audit.mock.calls.map(([, event]) => event.action)).toEqual([
      'FILE_UPLOAD_CONFIRMED',
      'FILE_SCAN_RESOLVED',
    ]);
  });

  it.each(['bare-verdict', 'wrong-digest', 'no-authority'] as const)(
    'schedules a retry for %s',
    async (problem) => {
      const test = fixture(problem !== 'no-authority');
      if (problem === 'bare-verdict') test.scan.mockResolvedValueOnce('clean');
      if (problem === 'wrong-digest')
        test.scan.mockResolvedValueOnce({
          verdict: 'clean',
          evidence: {
            checksum: 'a'.repeat(64),
            sizeBytes: bytes.length,
            scanPolicyVersion: 'policy-1',
            scanPassedAt: new Date(),
          },
        });
      await test.service.finalize(test.id, context);
      expect(test.current()).toMatchObject({
        status: Status.PENDING,
        scanPassedAt: null,
        reconcileState: State.DUE,
      });
    },
  );

  it('rejects exact stored bytes that do not match the reservation before invoking the scanner', async () => {
    const test = fixture();
    test.set({ checksum: 'a'.repeat(64) });
    await test.service.finalize(test.id, context);
    expect(test.scan).not.toHaveBeenCalled();
    expect(test.current()).toMatchObject({
      status: Status.REJECTED,
      reconcileState: State.IDLE,
    });
  });

  it('moves an exhausted lease to review and refuses stale ownership', async () => {
    const test = fixture();
    const lease = {
      reconcileState: State.RUNNING,
      reconcileLeaseToken: randomUUID(),
      reconcileLeaseExpiresAt: new Date(Date.now() - 1),
    };
    test.set({ ...lease, reconcileAttempts: 5 });
    const claim = test.current();
    test.advance(1000);
    await test.service.finalize(test.id, context);
    expect(test.current()).toMatchObject({
      status: Status.PENDING,
      reconcileState: State.REVIEW,
      reconcileLeaseToken: null,
    });
    expect(sameFileLease(test.current(), claim, new Date())).toBe(false);
    expect(test.observe).not.toHaveBeenCalled();
  });

  it('rejects a scan that returns after the File is deleted', async () => {
    const test = fixture();
    test.scan.mockImplementationOnce(async () => {
      await test.service.delete(test.id, 'fixture', context);
      return {
        verdict: 'clean',
        evidence: {
          checksum,
          sizeBytes: bytes.length,
          scanPolicyVersion: 'policy-1',
          scanPassedAt: new Date(),
        },
      };
    });
    await test.service.finalize(test.id, context);
    expect(test.current()).toMatchObject({
      status: Status.DELETED,
      scanPassedAt: null,
      reconcileLeaseToken: null,
    });
    expect(test.audit.mock.calls.map(([, event]) => event.action)).toEqual([
      'FILE_DELETED',
    ]);
  });
});
