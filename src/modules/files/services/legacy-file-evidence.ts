import type { EntityManager } from 'typeorm';
import {
  AuditCorrelation,
  userAuditContext,
  type AuditRequest,
} from '../../../audit/audit-event.js';
import { WorkflowActorType } from '../../../audit/audit-log.entity.js';
import type { AuditService } from '../../../audit/audit.service.js';
import { CatalogImagePurpose } from '../constants/catalog-image-policy.js';
import { FileEntity } from '../entities/file.entity.js';
import { FileReconcileState } from '../enums/file-reconcile-state.enum.js';
import { FileStatus } from '../enums/file-status.enum.js';

export async function remediateLegacyReady<T extends FileEntity>(
  manager: EntityManager,
  audit: AuditService,
  file: T,
  now: Date,
  actor?: { id: string; request: AuditRequest },
) {
  if (
    file.status !== FileStatus.READY ||
    (file.uploadedAt &&
      file.providerAssetId?.trim() &&
      file.providerRevision?.trim() &&
      file.originalVerifiedAt &&
      file.scanPassedAt &&
      file.scanPolicyVersion?.trim() &&
      file.uploadedAt <= file.originalVerifiedAt &&
      file.originalVerifiedAt <= file.scanPassedAt &&
      file.reconcileState === FileReconcileState.IDLE &&
      file.reconcileAfter === null &&
      file.reconcileLeaseToken === null &&
      file.reconcileLeaseExpiresAt === null &&
      file.reconcileOutcomeCode === null)
  )
    return file;

  const purpose = Object.values(CatalogImagePurpose).find(
    (value) => value === file.purpose,
  );
  if (!purpose)
    throw new Error(
      'Legacy File purpose is incompatible with trusted evidence',
    );
  const changes = {
    status: FileStatus.PENDING,
    reconcileState: FileReconcileState.DUE,
    reconcileAfter: now,
    reconcileAttempts: 0,
    reconcileLeaseToken: null,
    reconcileLeaseExpiresAt: null,
    reconcileOutcomeCode: null,
    providerAssetId: null,
    providerRevision: null,
    originalVerifiedAt: null,
    scanPassedAt: null,
    scanPolicyVersion: null,
    reconcileGeneration: String(BigInt(file.reconcileGeneration) + 1n),
  };
  await manager.update(FileEntity, file.id, changes);
  await audit.append(manager, {
    ...(actor
      ? userAuditContext(actor.id, actor.request)
      : {
          principal: {
            type: WorkflowActorType.WORKER,
            actorRef: 'file-reconciler',
          } as const,
          eventVersion: 1 as const,
        }),
    operation: AuditCorrelation.fromOperation(file.id),
    eventCategory: 'SECURITY',
    entityType: 'file',
    entityId: file.id,
    action: 'FILE_RECONCILIATION_REVIEW',
    afterValue: { purpose, status: FileStatus.PENDING },
  });
  return Object.assign(new FileEntity(), file, changes);
}
