import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  PayloadTooLargeException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import {
  AuditCorrelation,
  userAuditContext,
  type AuditRequest,
} from '../../../audit/audit-event.js';
import { WorkflowActorType } from '../../../audit/audit-log.entity.js';
import { AuditService } from '../../../audit/audit.service.js';
import type { AuthenticationContext } from '../../../auth/auth-request.interface.js';
import {
  GeographyAccessService,
  requireGeographyStaffSession,
} from '../../../geography/services/geography-access.service.js';
import {
  FILE_UPLOAD_SCOPE,
  IdempotencyService,
} from '../../../idempotency/idempotency.service.js';
import { PermissionRegistry } from '../../../permissions/permission-registry.js';
import { CatalogImagePurpose } from '../constants/catalog-image-policy.js';
import { FileEntity } from '../entities/file.entity.js';
import { FileReconcileState as State } from '../enums/file-reconcile-state.enum.js';
import { FileStatus as Status } from '../enums/file-status.enum.js';
import {
  validateCatalogImage,
  type DeclaredImageMetadata,
} from '../validators/catalog-image-validation.js';
import {
  CATALOG_IMAGE_SCANNER,
  type CatalogImageScanner,
} from './catalog-image-scanner.js';
import { CloudinaryStorageService } from './cloudinary-storage.service.js';
import {
  FILE_PUBLICATION_AUTHORITY,
  filePublicationEvidence,
  type ExactFileOriginal,
  type FilePublicationAuthority,
} from './file-publication-policy.js';

export interface FileMutationContext {
  revalidate?: (manager: EntityManager) => Promise<void>;
  authentication: AuthenticationContext | undefined;
  request: AuditRequest;
}

type Actor = { id: string; request: AuditRequest };
type Action =
  | 'FILE_UPLOAD_RESERVED'
  | 'FILE_UPLOAD_CONFIRMED'
  | 'FILE_SCAN_RESOLVED'
  | 'FILE_RECONCILIATION_REVIEW';
type FileOutcome =
  | {
      kind: 'observed';
      original: ExactFileOriginal;
      verifiedAt: Date;
      scanned: boolean;
      clean?: { scannedAt: Date; policy: string };
    }
  | { kind: 'rejected' }
  | { kind: 'retry' }
  | { kind: 'review' };

const maxAttempts = 5;
const leaseMs = 2 * 60 * 1000;
export const FILE_RECONCILE_DISPATCH = Symbol('FILE_RECONCILE_DISPATCH');
const idle = {
  reconcileState: State.IDLE,
  reconcileAfter: null,
  reconcileLeaseToken: null,
  reconcileLeaseExpiresAt: null,
  reconcileOutcomeCode: null,
} as const;

async function databaseTime(manager: EntityManager): Promise<Date> {
  const [sample]: { now: Date }[] = await manager.query(
    'SELECT clock_timestamp() AS now',
  );
  return sample.now;
}

function catalogPurpose(value: string): value is CatalogImagePurpose {
  return Object.values<string>(CatalogImagePurpose).includes(value);
}

export function sameFileLease(
  current: FileEntity,
  claim: FileEntity,
  now: Date,
): boolean {
  return (
    current.status === Status.PENDING &&
    current.deletedAt === null &&
    current.reconcileState === State.RUNNING &&
    current.reconcileLeaseToken === claim.reconcileLeaseToken &&
    current.reconcileLeaseToken !== null &&
    current.reconcileLeaseExpiresAt !== null &&
    current.reconcileLeaseExpiresAt > now &&
    current.reconcileGeneration === claim.reconcileGeneration &&
    current.uploadedAt?.getTime() === claim.uploadedAt?.getTime() &&
    current.storageKey === claim.storageKey &&
    current.providerAssetId === claim.providerAssetId &&
    current.providerRevision === claim.providerRevision &&
    current.purpose === claim.purpose &&
    current.checksum === claim.checksum &&
    current.sizeBytes === claim.sizeBytes &&
    current.mimeType === claim.mimeType
  );
}

function nextLease(file: Pick<FileEntity, 'reconcileAttempts'>, now: Date) {
  return {
    ...idle,
    reconcileState: State.RUNNING,
    reconcileAttempts: file.reconcileAttempts + 1,
    reconcileLeaseToken: randomUUID(),
    reconcileLeaseExpiresAt: new Date(now.getTime() + leaseMs),
  };
}

@Injectable()
export class FileWorkflow {
  constructor(
    private readonly db: DataSource,
    private readonly storage: CloudinaryStorageService,
    private readonly access: GeographyAccessService,
    private readonly idempotency: IdempotencyService,
    private readonly audit: AuditService,
    @Inject(CATALOG_IMAGE_SCANNER)
    private readonly scanner: CatalogImageScanner,
    @Optional()
    @Inject(FILE_PUBLICATION_AUTHORITY)
    private readonly authority?: FilePublicationAuthority,
    @Optional()
    @Inject(FILE_RECONCILE_DISPATCH)
    private readonly dispatchEnabled = false,
  ) {}

  async upload(
    buffer: Buffer,
    input: DeclaredImageMetadata & { purpose: CatalogImagePurpose },
    context: FileMutationContext,
    key?: string,
  ) {
    if (!catalogPurpose(input.purpose))
      throw new BadRequestException('Unsupported file purpose');
    const { account } = requireGeographyStaffSession(context.authentication);
    const bytes = Buffer.from(buffer);
    const image = await validateCatalogImage(bytes, input);
    const request =
      key === undefined
        ? undefined
        : this.idempotency.identifyForUser(account.id, FILE_UPLOAD_SCOPE, key, [
            input.purpose,
            image.mimeType,
            String(image.sizeBytes),
            image.checksum,
          ]);
    const reservation = await this.db.transaction(
      'READ COMMITTED',
      async (manager) => {
        const receipt =
          request && (await this.idempotency.begin(manager, request));
        const id = await this.access.requireCurrentAdmin(
          manager,
          context.authentication,
          PermissionRegistry.FILES_UPLOAD.code,
        );
        const actor = { id, request: context.request };
        if (receipt && request)
          this.idempotency.assertMatchingRequest(receipt, request);
        const priorId = receipt && this.idempotency.fileReservation(receipt);
        if (priorId) {
          let prior = await this.lockFile(manager, priorId);
          if (
            prior.uploadedAt &&
            prior.providerAssetId &&
            prior.providerRevision
          ) {
            if (!this.idempotency.response(receipt))
              await this.idempotency.complete(manager, receipt.id, id, 201, {
                fileId: prior.id,
              });
            return {
              file: prior,
              actor,
              send: false,
              confirm: true,
              claimed: false,
            };
          }
          const now = await databaseTime(manager);
          prior = await this.expireLease(manager, prior, now, actor);
          if (!this.canClaim(prior, now))
            return {
              file: prior,
              actor,
              send: false,
              confirm: false,
              claimed: false,
            };
          return {
            file: await this.claim(manager, prior, now),
            actor,
            send: false,
            confirm: false,
            claimed: true,
          };
        }

        const fileId = randomUUID();
        const file = await manager.save(FileEntity, {
          id: fileId,
          uploadedBy: id,
          storageKey: `catalog/${fileId}`,
          purpose: input.purpose,
          mimeType: image.mimeType,
          checksum: image.checksum,
          sizeBytes: String(image.sizeBytes),
          status: Status.PENDING,
          reconcileGeneration: '1',
          ...nextLease({ reconcileAttempts: 0 }, await databaseTime(manager)),
        });
        if (receipt)
          await this.idempotency.bindFileReservation(
            manager,
            receipt.id,
            id,
            fileId,
          );
        await this.append(manager, file, 'FILE_UPLOAD_RESERVED', actor);
        return { file, actor, send: true, confirm: false, claimed: true };
      },
    );
    const { file, actor } = reservation;
    if (reservation.confirm) return { fileId: file.id };
    if (reservation.claimed) {
      if (reservation.send) {
        // The reservation has committed. An uncertain result is observed by the same key.
        try {
          await this.storage.uploadAuthenticatedImage(file.storageKey, bytes);
        } catch {
          /* reconcile */
        }
      }
      const outcome = await this.observe(file, false);
      const finished = await this.db.transaction(
        'READ COMMITTED',
        async (manager) => {
          const receipt =
            request && (await this.idempotency.begin(manager, request));
          const id = await this.access.requireCurrentAdmin(
            manager,
            context.authentication,
            PermissionRegistry.FILES_UPLOAD.code,
          );
          if (receipt && request)
            this.idempotency.assertMatchingRequest(receipt, request);
          const settled = await this.complete(manager, file, outcome, actor);
          const confirmed = Boolean(
            settled.uploadedAt &&
            settled.providerAssetId &&
            settled.providerRevision &&
            settled.status !== Status.DELETED,
          );
          if (
            confirmed &&
            receipt &&
            this.idempotency.fileReservation(receipt) === file.id &&
            !this.idempotency.response(receipt)
          )
            await this.idempotency.complete(manager, receipt.id, id, 201, {
              fileId: file.id,
            });
          return confirmed;
        },
      );
      if (finished) return { fileId: file.id };
    }
    throw new ServiceUnavailableException(
      'File upload confirmation is pending',
    );
  }

  async finalize(id: string, context: FileMutationContext) {
    const result = await this.db.transaction(
      'READ COMMITTED',
      async (manager) => {
        const actorId = await this.access.requireCurrentAdmin(
          manager,
          context.authentication,
          PermissionRegistry.FILES_FINALIZE.code,
        );
        const actor = { id: actorId, request: context.request };
        let file = await this.lockFile(manager, id);
        const now = await databaseTime(manager);
        file = await this.remediateLegacy(manager, file, now, actor);
        file = await this.expireLease(manager, file, now, actor);
        if (!this.canClaim(file, now)) return { file, actor, claimed: false };
        return {
          file: await this.claim(manager, file, now),
          actor,
          claimed: true,
        };
      },
    );
    if (result.claimed) {
      const outcome = await this.observe(result.file, true);
      await this.db.transaction('READ COMMITTED', async (manager) => {
        await this.access.requireCurrentAdmin(
          manager,
          context.authentication,
          PermissionRegistry.FILES_FINALIZE.code,
        );
        await this.complete(manager, result.file, outcome, result.actor);
      });
    }
  }

  async delete(id: string, reason: string, context: FileMutationContext) {
    if (!reason?.trim())
      throw new BadRequestException('File deletion reason is required');
    await this.db.transaction('READ COMMITTED', async (manager) => {
      const actorId = await this.access.requireCurrentAdmin(
        manager,
        context.authentication,
        PermissionRegistry.FILES_DELETE.code,
      );
      const file = await this.lockFile(manager, id, true);
      if (file.status === Status.DELETED) return;
      const [references]: { referenced: boolean }[] = await manager.query(
        `SELECT EXISTS (SELECT 1 FROM services WHERE image_file_id = $1)
            OR EXISTS (SELECT 1 FROM packages WHERE image_file_id = $1) AS referenced`,
        [id],
      );
      if (references.referenced)
        throw new ConflictException('Catalog image is still referenced');
      await manager.update(FileEntity, id, {
        ...idle,
        status: Status.DELETED,
        deletedAt: await databaseTime(manager),
        reconcileGeneration: () => 'reconcile_generation + 1',
      });
      await this.audit.append(manager, {
        ...userAuditContext(actorId, context.request),
        operation: AuditCorrelation.fromOperation(id),
        eventCategory: 'SECURITY',
        entityType: 'file',
        entityId: id,
        action: 'FILE_DELETED',
        reasonCode: 'FILE_MODERATION',
        afterValue: { status: Status.DELETED, purpose: file.purpose },
      });
    });
  }

  // Operational remediation selects IDs separately. Each row is rechecked and audited under its lock.
  async remediateLegacyReady(id: string) {
    await this.db.transaction('READ COMMITTED', async (manager) => {
      const file = await this.lockFile(manager, id, true);
      await this.remediateLegacy(manager, file, await databaseTime(manager));
    });
  }

  // No scheduler or publication authority is registered for production.
  async runBatch(limit = 1): Promise<number> {
    if (!Number.isInteger(limit) || limit < 1 || limit > 20)
      throw new RangeError('Invalid File batch size');
    if (!this.dispatchEnabled || !this.authority) return 0;
    const claimed = await this.db.transaction(
      'READ COMMITTED',
      async (manager) => {
        const now = await databaseTime(manager);
        const repository = manager.getRepository(FileEntity);
        const candidates = await repository
          .createQueryBuilder('file')
          .where(
            `file.status = 'PENDING' AND
          ((file.reconcile_state = 'DUE' AND file.reconcile_after <= :now)
          OR (file.reconcile_state = 'RUNNING' AND file.reconcile_lease_expires_at <= :now))`,
            { now },
          )
          .andWhere("file.purpose IN ('SERVICE_COVER', 'PACKAGE_COVER')")
          .orderBy(
            'coalesce(file.reconcile_after,file.reconcile_lease_expires_at)',
            'ASC',
          )
          .addOrderBy('file.id', 'ASC')
          .limit(limit)
          .setLock('pessimistic_write')
          .setOnLocked('skip_locked')
          .getMany();
        const claims: FileEntity[] = [];
        for (const candidate of candidates) {
          if (!catalogPurpose(candidate.purpose)) continue;
          const file = await this.expireLease(
            manager,
            { ...candidate, purpose: candidate.purpose },
            now,
          );
          if (this.canClaim(file, now))
            claims.push(await this.claim(manager, file, now));
        }
        return claims;
      },
    );
    await Promise.all(
      claimed.map(async (file) => {
        const outcome = await this.observe(file, true);
        await this.db.transaction('READ COMMITTED', (manager) =>
          this.complete(manager, file, outcome),
        );
      }),
    );
    return claimed.length;
  }

  private async lockFile(
    manager: EntityManager,
    id: string,
    includeDeleted = false,
  ) {
    const file = await manager.findOne(FileEntity, {
      where: { id },
      lock: { mode: 'pessimistic_write' },
    });
    if (
      !file ||
      !catalogPurpose(file.purpose) ||
      (!includeDeleted && file.status === Status.DELETED)
    )
      throw new NotFoundException('File was not found');
    return { ...file, purpose: file.purpose };
  }

  private canClaim(file: FileEntity, now: Date) {
    return (
      file.status === Status.PENDING &&
      file.reconcileAttempts < maxAttempts &&
      (file.reconcileState === State.IDLE ||
        (file.reconcileState === State.DUE &&
          file.reconcileAfter !== null &&
          file.reconcileAfter <= now))
    );
  }

  private async claim(manager: EntityManager, file: FileEntity, now: Date) {
    const changes = nextLease(file, now);
    await manager.update(FileEntity, file.id, changes);
    return { ...file, ...changes };
  }

  private retryChanges(file: FileEntity, now: Date, exhaustedCode: string) {
    return file.reconcileAttempts >= maxAttempts
      ? {
          ...idle,
          reconcileState: State.REVIEW,
          reconcileOutcomeCode: exhaustedCode,
        }
      : {
          ...idle,
          reconcileState: State.DUE,
          reconcileAfter: new Date(
            now.getTime() + 5_000 * file.reconcileAttempts,
          ),
        };
  }

  private async expireLease(
    manager: EntityManager,
    file: FileEntity & { purpose: CatalogImagePurpose },
    now: Date,
    actor?: Actor,
  ) {
    if (
      file.reconcileState !== State.RUNNING ||
      !file.reconcileLeaseExpiresAt ||
      file.reconcileLeaseExpiresAt > now
    )
      return file;
    // A prior upload may still finish. Subsequent attempts only observe and scan the same key.
    const changes = this.retryChanges(file, now, 'LEASE_EXPIRED');
    await manager.update(FileEntity, file.id, changes);
    if (changes.reconcileState === State.REVIEW)
      await this.append(manager, file, 'FILE_RECONCILIATION_REVIEW', actor);
    return { ...file, ...changes };
  }

  private async remediateLegacy(
    manager: EntityManager,
    file: FileEntity & { purpose: CatalogImagePurpose },
    now: Date,
    actor?: Actor,
  ) {
    if (
      file.status !== Status.READY ||
      (file.uploadedAt &&
        file.providerAssetId &&
        file.providerRevision &&
        file.originalVerifiedAt &&
        file.scanPassedAt &&
        file.scanPolicyVersion &&
        file.uploadedAt <= file.originalVerifiedAt &&
        file.originalVerifiedAt <= file.scanPassedAt)
    )
      return file;
    const changes = {
      ...idle,
      status: Status.PENDING,
      reconcileState: State.DUE,
      reconcileAfter: now,
      reconcileAttempts: 0,
      providerAssetId: null,
      providerRevision: null,
      originalVerifiedAt: null,
      scanPassedAt: null,
      scanPolicyVersion: null,
      reconcileGeneration: String(BigInt(file.reconcileGeneration) + 1n),
    };
    await manager.update(FileEntity, file.id, changes);
    const pending = { ...file, ...changes };
    await this.append(manager, pending, 'FILE_RECONCILIATION_REVIEW', actor);
    return pending;
  }

  private async observe(file: FileEntity, scan: boolean): Promise<FileOutcome> {
    try {
      const { storageKey, assetId, revision, buffer } =
        await this.storage.observeAuthenticatedOriginal(file.storageKey);
      if (
        storageKey !== file.storageKey ||
        !assetId ||
        !revision ||
        (file.providerAssetId !== null && file.providerAssetId !== assetId) ||
        (file.providerRevision !== null && file.providerRevision !== revision)
      )
        return { kind: 'review' };
      try {
        await validateCatalogImage(buffer, {
          mimeType: file.mimeType,
          sizeBytes: Number(file.sizeBytes),
          checksum: file.checksum,
        });
      } catch {
        return { kind: 'rejected' };
      }
      const original = { storageKey, assetId, revision };
      const verifiedAt = new Date();
      const observed: FileOutcome = {
        kind: 'observed',
        original,
        verifiedAt,
        scanned: scan,
      };
      if (!scan) return observed;
      try {
        const result = await this.scanner.scan(buffer);
        if (
          result === 'infected' ||
          (typeof result !== 'string' && result.verdict === 'infected')
        )
          return { kind: 'rejected' };
        if (typeof result === 'string' || result.verdict !== 'clean')
          return observed;
        const { checksum, sizeBytes, scanPolicyVersion, scanPassedAt } =
          result.evidence;
        if (
          checksum !== file.checksum ||
          sizeBytes !== buffer.length ||
          !(scanPassedAt instanceof Date) ||
          !Number.isFinite(scanPassedAt.getTime()) ||
          scanPassedAt < verifiedAt ||
          scanPassedAt.getTime() > Date.now() ||
          !/^[A-Za-z0-9][A-Za-z0-9._-]{0,49}$/.test(scanPolicyVersion) ||
          !this.authority?.acceptsCleanScan(scanPolicyVersion, scanPassedAt)
        )
          return observed;
        const current = await this.authority.getCurrentOriginal(storageKey);
        if (
          current?.storageKey === storageKey &&
          current.assetId === assetId &&
          current.revision === revision
        )
          return {
            ...observed,
            clean: { scannedAt: scanPassedAt, policy: scanPolicyVersion },
          };
      } catch {
        /* Preserve exact observation and schedule another scan. */
      }
      return observed;
    } catch (error) {
      if (
        error instanceof UnprocessableEntityException ||
        error instanceof PayloadTooLargeException
      )
        return { kind: 'rejected' };
      return { kind: 'retry' };
    }
  }

  private async complete(
    manager: EntityManager,
    claim: FileEntity,
    outcome: FileOutcome,
    actor?: Actor,
  ) {
    const current = await this.lockFile(manager, claim.id, true);
    const now = await databaseTime(manager);
    if (!sameFileLease(current, claim, now)) return current;
    if (outcome.kind === 'review' || outcome.kind === 'retry') {
      const changes =
        outcome.kind === 'review'
          ? {
              ...idle,
              reconcileState: State.REVIEW,
              reconcileOutcomeCode: 'ORIGINAL_IDENTITY_CHANGED',
            }
          : this.retryChanges(current, now, 'ATTEMPTS_EXHAUSTED');
      await manager.update(FileEntity, current.id, changes);
      if (changes.reconcileState === State.REVIEW)
        await this.append(
          manager,
          current,
          'FILE_RECONCILIATION_REVIEW',
          actor,
        );
      return { ...current, ...changes };
    }
    if (outcome.kind === 'rejected') {
      const rejected = { ...current, ...idle, status: Status.REJECTED };
      await manager.update(FileEntity, current.id, {
        ...idle,
        status: Status.REJECTED,
      });
      await this.append(manager, rejected, 'FILE_SCAN_RESOLVED', actor);
      return rejected;
    }
    if (current.uploadedAt && current.uploadedAt > outcome.verifiedAt)
      throw new ServiceUnavailableException(
        'File evidence timestamps are inconsistent',
      );
    const evidence = {
      uploadedAt: current.uploadedAt ?? outcome.verifiedAt,
      providerAssetId: outcome.original.assetId,
      providerRevision: outcome.original.revision,
      originalVerifiedAt: outcome.verifiedAt,
    };
    const ready = outcome.clean && {
      ...current,
      ...idle,
      ...evidence,
      status: Status.READY,
      scanPassedAt: outcome.clean.scannedAt,
      scanPolicyVersion: outcome.clean.policy,
    };
    if (!current.providerAssetId)
      await this.append(manager, current, 'FILE_UPLOAD_CONFIRMED', actor);
    if (
      ready &&
      filePublicationEvidence(ready, current.purpose, this.authority)
    ) {
      await manager.update(FileEntity, current.id, {
        ...idle,
        ...evidence,
        status: ready.status,
        scanPassedAt: ready.scanPassedAt,
        scanPolicyVersion: ready.scanPolicyVersion,
      });
      await this.append(manager, ready, 'FILE_SCAN_RESOLVED', actor);
      return ready;
    }
    const schedule = outcome.scanned
      ? this.retryChanges(current, now, 'SCAN_UNRESOLVED')
      : { ...idle, reconcileState: State.DUE, reconcileAfter: now };
    await manager.update(FileEntity, current.id, { ...evidence, ...schedule });
    if (schedule.reconcileState === State.REVIEW)
      await this.append(manager, current, 'FILE_RECONCILIATION_REVIEW', actor);
    return { ...current, ...evidence, ...schedule };
  }

  private append(
    manager: EntityManager,
    file: FileEntity & { purpose: CatalogImagePurpose },
    action: Action,
    actor?: Actor,
  ) {
    const attribution = actor
      ? userAuditContext(actor.id, actor.request)
      : {
          principal: {
            type: WorkflowActorType.WORKER,
            actorRef: 'file-reconciler',
          } as const,
          eventVersion: 1 as const,
        };
    return this.audit.append(manager, {
      ...attribution,
      operation: AuditCorrelation.fromOperation(file.id),
      eventCategory: 'SECURITY',
      entityType: 'file',
      entityId: file.id,
      action,
      afterValue: { purpose: file.purpose, status: file.status },
    });
  }
}
