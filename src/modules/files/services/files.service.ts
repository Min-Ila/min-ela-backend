import {
  ConflictException,
  ForbiddenException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { EntityManager, Repository } from 'typeorm';

import { BusinessException } from '../../../common/exceptions/business.exception.js';
import { PermissionRegistry } from '../../../permissions/permission-registry.js';
import { PermissionScope } from '../../../roles/permission-scope.enum.js';
import { RoleCode } from '../../../roles/role-code.enum.js';
import { RolesService } from '../../../roles/roles.service.js';
import { UserStatus } from '../../../users/user-status.enum.js';
import type { UserEntity } from '../../../users/user.entity.js';
import { UsersService } from '../../../users/users.service.js';
import { CatalogImagePurpose } from '../constants/catalog-image-policy.js';
import { FileProcessing } from '../dto/file-view.dto.js';
import type { FileViewDto } from '../dto/file-view.dto.js';
import { FileEntity } from '../entities/file.entity.js';
import { FileStatus } from '../enums/file-status.enum.js';
import type { DeclaredImageMetadata } from '../validators/catalog-image-validation.js';
import {
  FileWorkflow,
  type FileMutationContext,
} from './file-workflow.service.js';
import {
  FILE_PUBLICATION_AUTHORITY,
  FILE_VIEW_LIFETIME_SECONDS,
  fileProcessing,
  filePublicationEvidence,
  trustedFileOriginal,
} from './file-publication-policy.js';
import type { FilePublicationAuthority } from './file-publication-policy.js';

export type FileView = FileViewDto;

// Build this context at the trusted authentication boundary after verifying MFA.
export interface VerifiedFileActor {
  userId: string;
  mfaVerified: boolean;
}

export type FilesPermissionCode =
  | typeof PermissionRegistry.FILES_UPLOAD.code
  | typeof PermissionRegistry.FILES_FINALIZE.code
  | typeof PermissionRegistry.FILES_READ.code
  | typeof PermissionRegistry.FILES_DELETE.code;

export type CatalogPermissionCode =
  | typeof PermissionRegistry.CATALOG_SERVICES_READ.code
  | typeof PermissionRegistry.CATALOG_SERVICES_UPDATE.code
  | typeof PermissionRegistry.CATALOG_PACKAGES_READ.code
  | typeof PermissionRegistry.CATALOG_PACKAGES_UPDATE.code
  | typeof PermissionRegistry.CATALOG_COMPONENTS_READ.code
  | typeof PermissionRegistry.CATALOG_COMPONENTS_UPDATE.code;

@Injectable()
export class FilesService {
  constructor(
    @InjectRepository(FileEntity)
    private readonly files: Repository<FileEntity>,
    private readonly users: UsersService,
    private readonly roles: RolesService,
    private readonly workflow: FileWorkflow,
    @Optional()
    @Inject(FILE_PUBLICATION_AUTHORITY)
    private readonly publicationAuthority?: FilePublicationAuthority,
  ) {}

  uploadCatalogImage(
    buffer: Buffer,
    input: DeclaredImageMetadata & { purpose: CatalogImagePurpose },
    context: FileMutationContext,
    idempotencyKey?: string,
  ): Promise<{ fileId: string }> {
    return this.workflow.upload(buffer, input, context, idempotencyKey);
  }

  async finalizeCatalogImage(
    fileId: string,
    context: FileMutationContext,
  ): Promise<FileView> {
    await this.workflow.finalize(fileId, context);
    const current = await this.findAvailableFile(fileId);
    this.assertCatalogPurpose(current);
    const view = await this.createFileView(current, current.purpose);
    if (context.revalidate)
      await this.files.manager.transaction(context.revalidate);
    return view;
  }

  async getFileMetadata(
    fileId: string,
    actor: VerifiedFileActor,
  ): Promise<FileView> {
    const file = await this.findReadableCatalogFile(fileId, actor);
    return this.toFileView(file);
  }

  async getAdminFileView(
    fileId: string,
    actor: VerifiedFileActor,
  ): Promise<FileView> {
    const file = await this.findReadableCatalogFile(fileId, actor);
    return this.createFileView(file, file.purpose);
  }

  async getStaffFileView(
    fileId: string,
    actor: VerifiedFileActor,
    revalidate: ((manager: EntityManager) => Promise<void>) | undefined,
  ): Promise<FileView> {
    if (!revalidate)
      throw new ForbiddenException('File operation is not authorized');
    const read = () => this.files.manager.transaction(revalidate);
    await read();
    const view = await this.getAdminFileView(fileId, actor);
    await read();
    return view;
  }

  async getCatalogImageAccess(
    fileId: string,
    purpose: CatalogImagePurpose,
    actor: VerifiedFileActor,
  ): Promise<FileView> {
    const file = await this.findReadableCatalogFile(fileId, actor);
    if (file.purpose !== purpose) {
      throw new NotFoundException('File was not found');
    }
    const view = await this.createFileView(file, purpose);
    if (!view.viewUrl) {
      throw new ConflictException('File is not ready for delivery');
    }
    return view;
  }

  /** Called by Catalog after checking that the cover belongs to a visible record. */
  async getPublishedCoverUrl(
    fileId: string,
    purpose: CatalogImagePurpose,
  ): Promise<string | undefined> {
    try {
      const file = await this.findAvailableFile(fileId);
      return (await this.createFileView(file, purpose)).viewUrl;
    } catch (error) {
      if (
        error instanceof NotFoundException ||
        error instanceof ConflictException ||
        error instanceof ServiceUnavailableException
      )
        return;
      throw error;
    }
  }

  async lockReadyCatalogCover(
    manager: EntityManager,
    fileId: string,
    purpose: CatalogImagePurpose,
    observation?: FileEntity,
  ): Promise<void> {
    const file = await manager.getRepository(FileEntity).findOne({
      where: { id: fileId },
      lock: { mode: 'pessimistic_write' },
    });
    if (
      !file ||
      file.purpose !== purpose ||
      file.status === FileStatus.DELETED ||
      file.deletedAt !== null
    ) {
      throw new NotFoundException('File was not found');
    }
    if (
      !observation ||
      !filePublicationEvidence(file, purpose, this.publicationAuthority) ||
      !this.matchesPublicationSnapshot(file, observation)
    ) {
      throw new ConflictException('File is not ready for attachment');
    }
  }

  async observeReadyCatalogCover(fileId: string, purpose: CatalogImagePurpose) {
    if (!this.publicationAuthority) return;
    try {
      const file = await this.findAvailableFile(fileId);
      if (await trustedFileOriginal(file, purpose, this.publicationAuthority))
        return file;
    } catch (error) {
      if (!(
        error instanceof NotFoundException ||
        error instanceof ServiceUnavailableException
      ))
        throw error;
    }
  }

  private matchesPublicationSnapshot(
    current: FileEntity,
    observed: FileEntity,
  ) {
    return (
      current.id === observed.id &&
      current.storageKey === observed.storageKey &&
      current.providerAssetId === observed.providerAssetId &&
      current.providerRevision === observed.providerRevision &&
      current.reconcileGeneration === observed.reconcileGeneration &&
      current.checksum === observed.checksum &&
      current.mimeType === observed.mimeType &&
      current.sizeBytes === observed.sizeBytes &&
      current.uploadedAt?.getTime() === observed.uploadedAt?.getTime() &&
      current.originalVerifiedAt?.getTime() ===
        observed.originalVerifiedAt?.getTime() &&
      current.scanPassedAt?.getTime() === observed.scanPassedAt?.getTime() &&
      current.scanPolicyVersion === observed.scanPolicyVersion
    );
  }

  private async createFileView(
    file: FileEntity,
    purpose: CatalogImagePurpose,
  ): Promise<FileView> {
    const authority = this.publicationAuthority;
    const original = await trustedFileOriginal(file, purpose, authority);
    if (!authority || !original) return this.toFileView(file);

    let viewUrl: string | undefined;
    try {
      viewUrl = await authority.signExactOriginal(
        original,
        FILE_VIEW_LIFETIME_SECONDS,
      );
    } catch {
      // Return safe metadata when exact delivery is unavailable.
    }
    const current = await this.findAvailableFile(file.id);
    this.assertCatalogPurpose(current);
    const currentOriginal = filePublicationEvidence(
      current,
      purpose,
      authority,
    );
    if (
      !viewUrl ||
      currentOriginal?.storageKey !== original.storageKey ||
      currentOriginal.assetId !== original.assetId ||
      currentOriginal.revision !== original.revision ||
      !this.matchesPublicationSnapshot(current, file)
    )
      return this.toFileView(current);
    return {
      ...this.toFileView(current),
      viewUrl,
      processing: FileProcessing.COMPLETE,
    };
  }

  deleteCatalogImage(
    fileId: string,
    reason: string,
    context: FileMutationContext,
  ): Promise<void> {
    return this.workflow.delete(fileId, reason, context);
  }

  async authorizeFileOperation(
    actor: VerifiedFileActor,
    code: FilesPermissionCode | CatalogPermissionCode,
  ): Promise<void> {
    this.requireVerifiedMfa(actor?.mfaVerified);
    await this.requireLocalFilePermission(
      await this.users.findById(actor.userId),
      code,
    );
  }

  async authorizeHttpFileActor(
    auth0Id: string,
    mfaVerified: boolean,
    code: FilesPermissionCode | CatalogPermissionCode,
  ): Promise<VerifiedFileActor> {
    this.requireVerifiedMfa(mfaVerified);
    const user = await this.requireLocalFilePermission(
      await this.users.findByAuth0Id(auth0Id),
      code,
    );
    return { userId: user.id, mfaVerified: true };
  }

  private requireVerifiedMfa(verified: boolean | undefined): void {
    if (verified !== true) {
      throw new BusinessException(
        'MFA_REQUIRED',
        'Verified MFA is required',
        HttpStatus.FORBIDDEN,
      );
    }
  }

  private async requireLocalFilePermission(
    user: UserEntity | null,
    code: FilesPermissionCode | CatalogPermissionCode,
  ): Promise<UserEntity> {
    if (
      user?.status !== UserStatus.ACTIVE ||
      user.role?.code !== RoleCode.ADMIN ||
      (await this.roles.getPermissionScope(user.roleId, code)) !==
        PermissionScope.ALL
    ) {
      throw new ForbiddenException('File operation is not authorized');
    }
    return user;
  }

  private async findReadableCatalogFile(
    fileId: string,
    actor: VerifiedFileActor,
  ): Promise<FileEntity & { purpose: CatalogImagePurpose }> {
    await this.authorizeFileOperation(
      actor,
      PermissionRegistry.FILES_READ.code,
    );
    const file = await this.findAvailableFile(fileId);
    this.assertCatalogPurpose(file);
    return file;
  }

  private assertCatalogPurpose(
    file: FileEntity,
  ): asserts file is FileEntity & { purpose: CatalogImagePurpose } {
    if (
      !Object.values(CatalogImagePurpose).some(
        (purpose) => purpose === file.purpose,
      )
    ) {
      throw new NotFoundException('File was not found');
    }
  }

  private async findAvailableFile(fileId: string): Promise<FileEntity> {
    const file = await this.files.findOneBy({ id: fileId }).catch(() => {
      throw new ServiceUnavailableException('File metadata is unavailable');
    });
    if (
      !file ||
      file.status === FileStatus.DELETED ||
      file.deletedAt !== null
    ) {
      throw new NotFoundException('File was not found');
    }
    return file;
  }

  private toFileView(file: FileEntity): FileView {
    const processing = fileProcessing(file);
    return {
      id: file.id,
      status: file.status,
      mimeType: file.mimeType,
      sizeBytes: Number(file.sizeBytes),
      purpose: file.purpose,
      ...(processing && { processing }),
    };
  }
}
