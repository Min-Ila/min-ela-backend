import { randomUUID } from 'node:crypto';

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  PayloadTooLargeException,
  ServiceUnavailableException,
  UnprocessableEntityException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { IsNull } from 'typeorm';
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
import { FileEntity } from '../entities/file.entity.js';
import { FileStatus } from '../enums/file-status.enum.js';
import { validateCatalogImage } from '../validators/catalog-image-validation.js';
import type { DeclaredImageMetadata } from '../validators/catalog-image-validation.js';
import { CATALOG_IMAGE_SCANNER } from './catalog-image-scanner.js';
import type { CatalogImageScanner } from './catalog-image-scanner.js';
import { CloudinaryStorageService } from './cloudinary-storage.service.js';

export interface FileView {
  id: string;
  status: FileStatus;
  mimeType: string;
  sizeBytes: number;
  purpose: string;
  viewUrl?: string;
}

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
    private readonly storage: CloudinaryStorageService,
    private readonly users: UsersService,
    private readonly roles: RolesService,
    @Optional()
    @Inject(CATALOG_IMAGE_SCANNER)
    private readonly scanner?: CatalogImageScanner,
  ) {}

  async uploadCatalogImage(
    buffer: Buffer,
    input: DeclaredImageMetadata & { purpose: CatalogImagePurpose },
    verifiedUploaderId: string,
  ): Promise<{ fileId: string }> {
    if (!Object.values(CatalogImagePurpose).includes(input.purpose)) {
      throw new BadRequestException('Unsupported catalog image purpose');
    }
    const image = await validateCatalogImage(buffer, input);
    const fileId = randomUUID();
    const storageKey = `catalog/${fileId}`;

    try {
      await this.files.insert({
        id: fileId,
        uploadedBy: verifiedUploaderId,
        storageKey,
        mimeType: image.mimeType,
        sizeBytes: String(image.sizeBytes),
        checksum: image.checksum,
        purpose: input.purpose,
        status: FileStatus.PENDING,
        uploadedAt: null,
      });
    } catch {
      throw new ServiceUnavailableException('File upload could not be started');
    }

    // Keep the committed record and its storage key if the provider outcome is uncertain.
    await this.storage.uploadAuthenticatedImage(storageKey, buffer);

    try {
      const result = await this.files.update(
        { id: fileId, status: FileStatus.PENDING, uploadedAt: IsNull() },
        { uploadedAt: new Date() },
      );
      if (result.affected !== 1) {
        throw new Error('Pending file record could not be updated');
      }
    } catch {
      throw new ServiceUnavailableException(
        'File upload could not be confirmed',
      );
    }

    return { fileId };
  }

  async verifyStoredOriginal(
    file: Pick<
      FileEntity,
      'storageKey' | 'mimeType' | 'sizeBytes' | 'checksum'
    >,
  ): Promise<Buffer> {
    try {
      if (!file.checksum) {
        throw new BadRequestException('Stored image checksum is missing');
      }
      const buffer = await this.storage.downloadAuthenticatedOriginal(
        file.storageKey,
      );
      await validateCatalogImage(buffer, {
        mimeType: file.mimeType,
        sizeBytes: Number(file.sizeBytes),
        checksum: file.checksum,
      });
      return buffer;
    } catch (error) {
      if (
        error instanceof BadRequestException ||
        error instanceof PayloadTooLargeException ||
        error instanceof UnsupportedMediaTypeException
      ) {
        throw new UnprocessableEntityException(
          'Stored image failed integrity verification',
        );
      }
      throw error;
    }
  }

  async finalizeCatalogImage(fileId: string): Promise<FileView> {
    const file = await this.findAvailableFile(fileId);
    if (file.status !== FileStatus.PENDING) {
      return this.toFileView(file);
    }
    if (!file.uploadedAt) {
      throw new ServiceUnavailableException('File upload is not confirmed');
    }

    const status = await this.verifyAndScan(file);
    const updated = await this.files
      .update(
        {
          id: file.id,
          status: FileStatus.PENDING,
          uploadedAt: file.uploadedAt,
          storageKey: file.storageKey,
          mimeType: file.mimeType,
          sizeBytes: file.sizeBytes,
          checksum: file.checksum,
          purpose: file.purpose,
        },
        { status },
      )
      .catch(() => {
        throw new ServiceUnavailableException(
          'File finalization is unavailable',
        );
      });

    if (updated.affected === 1) {
      return this.toFileView(file, status);
    }
    return this.toFileView(await this.findAvailableFile(fileId));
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
    return file.status === FileStatus.READY
      ? this.createReadyFileView(file)
      : this.toFileView(file);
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
    return this.createReadyFileView(file);
  }

  /** Called by Catalog after checking that the cover belongs to a visible record. */
  async getPublishedCoverUrl(
    fileId: string,
    purpose: CatalogImagePurpose,
  ): Promise<string | undefined> {
    try {
      const file = await this.findAvailableFile(fileId);
      if (file.purpose !== purpose || file.status !== FileStatus.READY) return;
      return (await this.createReadyFileView(file)).viewUrl;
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
  ): Promise<void> {
    const file = await manager.getRepository(FileEntity).findOne({
      where: { id: fileId },
      lock: { mode: 'pessimistic_write' },
    });
    if (
      !file ||
      file.purpose !== purpose ||
      file.status === FileStatus.DELETED
    ) {
      throw new NotFoundException('File was not found');
    }
    if (file.status !== FileStatus.READY) {
      throw new ConflictException('File is not ready for attachment');
    }
  }

  private async createReadyFileView(file: FileEntity): Promise<FileView> {
    if (file.status !== FileStatus.READY) {
      throw new ConflictException('File is not ready for delivery');
    }

    const viewUrl = await this.storage.createAuthenticatedImageUrl(
      file.storageKey,
    );
    // The provider lookup is asynchronous. Recheck before sharing the signed link.
    const current = await this.findAvailableFile(file.id);
    if (current.purpose !== file.purpose) {
      throw new NotFoundException('File was not found');
    }
    if (
      current.status !== FileStatus.READY ||
      current.storageKey !== file.storageKey
    ) {
      throw new ConflictException('File is not ready for delivery');
    }
    return { ...this.toFileView(current), viewUrl };
  }

  /**
   * Catalog attachment must lock this file row FOR UPDATE before writing the
   * catalog row, then check READY and the expected purpose in that transaction.
   */
  async deleteCatalogImage(
    fileId: string,
    reason: string,
    actor: VerifiedFileActor,
  ): Promise<void> {
    await this.authorizeFileOperation(
      actor,
      PermissionRegistry.FILES_DELETE.code,
    );
    if (typeof reason !== 'string' || !reason.trim()) {
      throw new BadRequestException('File deletion reason is required');
    }

    await this.files.manager.transaction('READ COMMITTED', async (manager) => {
      const repository = manager.getRepository(FileEntity);
      const file = await repository.findOne({
        where: { id: fileId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!file) {
        throw new NotFoundException('File was not found');
      }
      this.assertCatalogPurpose(file);
      if (file.status === FileStatus.DELETED) return;

      const [references]: { referenced: boolean }[] = await manager.query(
        `SELECT EXISTS (SELECT 1 FROM "services" WHERE "image_file_id" = $1)
           OR EXISTS (SELECT 1 FROM "packages" WHERE "image_file_id" = $1)
           AS referenced`,
        [fileId],
      );
      if (references.referenced) {
        throw new ConflictException('Catalog image is still referenced');
      }

      const deleted = await repository.update(fileId, {
        status: FileStatus.DELETED,
        deletedAt: new Date(),
      });
      if (deleted.affected !== 1) {
        throw new ServiceUnavailableException('File deletion is unavailable');
      }
    });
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
  ): Promise<FileEntity> {
    await this.authorizeFileOperation(
      actor,
      PermissionRegistry.FILES_READ.code,
    );
    const file = await this.findAvailableFile(fileId);
    this.assertCatalogPurpose(file);
    return file;
  }

  private assertCatalogPurpose(file: FileEntity): void {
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
    if (!file || file.status === FileStatus.DELETED) {
      throw new NotFoundException('File was not found');
    }
    return file;
  }

  private async verifyAndScan(
    file: FileEntity,
  ): Promise<FileStatus.READY | FileStatus.REJECTED> {
    let buffer: Buffer;
    try {
      buffer = await this.verifyStoredOriginal(file);
    } catch (error) {
      if (
        error instanceof NotFoundException ||
        error instanceof UnprocessableEntityException
      ) {
        return FileStatus.REJECTED;
      }
      throw error;
    }

    try {
      const verdict = await this.scanner?.scan(buffer);
      if (verdict === 'clean') return FileStatus.READY;
      if (verdict === 'infected') return FileStatus.REJECTED;
    } catch {
      // An unavailable scanner leaves the file pending for a later attempt.
    }
    throw new ServiceUnavailableException('File security scan is unavailable');
  }

  private toFileView(file: FileEntity, status = file.status): FileView {
    return {
      id: file.id,
      status,
      mimeType: file.mimeType,
      sizeBytes: Number(file.sizeBytes),
      purpose: file.purpose,
    };
  }
}
