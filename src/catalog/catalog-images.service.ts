import {
  BadRequestException,
  ConflictException,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { FindOptionsWhere, Repository } from 'typeorm';

import type { CatalogImagePurpose } from '../files/constants/catalog-image-policy.js';
import { FileEntity } from '../files/entities/file.entity.js';
import { FilesService } from '../files/services/files.service.js';

const coverAssociationChanged = Symbol('coverAssociationChanged');

@Injectable()
export class CatalogImagesService {
  constructor(private readonly files: FilesService) {}

  async retryCoverChange<T>(
    transaction: (observation?: FileEntity) => Promise<T>,
    requested?: string | null,
    purpose?: CatalogImagePurpose,
  ): Promise<T> {
    for (let attempts = 0; attempts < 3; attempts++) {
      try {
        const observation =
          requested && purpose
            ? await this.files.observeReadyCatalogCover(requested, purpose)
            : undefined;
        return await transaction(observation);
      } catch (error) {
        if (error !== coverAssociationChanged) throw error;
      }
    }
    throw new ConflictException('The catalog image association changed');
  }

  async lockResource<T extends { imageFileId: string | null }>(
    repository: Repository<T>,
    where: FindOptionsWhere<T>,
    requested: string | null | undefined,
    purpose: CatalogImagePurpose,
    observation?: FileEntity,
  ): Promise<T | null> {
    const previous =
      requested === undefined ? undefined : await repository.findOneBy(where);
    if (requested !== undefined) {
      const currentId = previous?.imageFileId ?? null;
      const fileIds = new Set<string>();
      if (currentId !== null) fileIds.add(currentId);
      if (requested !== null) fileIds.add(requested);
      for (const fileId of [...fileIds].sort()) {
        if (fileId === requested && fileId !== currentId) {
          if (observation) {
            await this.files.lockReadyCatalogCover(
              repository.manager,
              fileId,
              purpose,
              observation,
            );
          } else {
            await this.files.lockReadyCatalogCover(
              repository.manager,
              fileId,
              purpose,
            );
          }
        } else {
          // Lock the existing reference for detachment or an unchanged association.
          await repository.manager.getRepository(FileEntity).findOne({
            where: { id: fileId },
            lock: { mode: 'pessimistic_write' },
          });
        }
      }
    }

    const current = await repository.findOne({
      where,
      lock: { mode: 'pessimistic_write' },
    });
    if (
      previous !== undefined &&
      previous?.imageFileId !== current?.imageFileId
    ) {
      // Roll back to release the Catalog lock before taking any newly discovered File lock.
      throw coverAssociationChanged;
    }
    return current;
  }

  checkCoverChange(
    current: string | null,
    requested: string | null | undefined,
    observation?: FileEntity,
  ) {
    if (requested === undefined || requested === current) return undefined;
    if (requested !== null && observation?.id !== requested) {
      throw new ServiceUnavailableException(
        'Verified original scan evidence is unavailable',
      );
    }
    return requested;
  }

  // Catalog reads establish visibility or administrative authorization first.
  coverUrl(id: string | null, purpose: CatalogImagePurpose) {
    if (id === null) return;
    return this.files.getPublishedCoverUrl(id, purpose);
  }

  requirePackageReason(reason?: string): void {
    if (typeof reason !== 'string' || !reason.trim()) {
      throw new BadRequestException('Package image change reason is required');
    }
  }
}
