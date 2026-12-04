import {
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { CatalogImagePurpose } from '../files/constants/catalog-image-policy.js';
import type { VerifiedFileActor } from '../files/services/files.service.js';
import {
  auditCatalogChanges,
  CatalogImagesService,
} from './catalog-images.service.js';
import type { CatalogAdminWrite } from './catalog-images.service.js';
import { In } from 'typeorm';
import type { FindOptionsOrder, Repository } from 'typeorm';

import { serviceComponentsBySlug } from './constants/service-components-by-slug.js';
import type { ServiceAdminResponseDto } from './dto/service-admin-response.dto.js';
import type { ServicePublicDetailResponseDto } from './dto/service-public-detail-response.dto.js';
import type { ServicePublicResponseDto } from './dto/service-public-response.dto.js';
import type { UpdateServiceDto } from './dto/update-service.dto.js';
import { Service } from './entities/service.entity.js';
import { ServiceComponent } from './entities/service-component.entity.js';
import { ServiceComponentsService } from './service-components.service.js';

const serviceDisplayOrder: FindOptionsOrder<Service> = {
  displayOrder: 'ASC',
  id: 'ASC',
};

const coverPurpose = CatalogImagePurpose.SERVICE_COVER;

@Injectable()
export class ServicesService {
  constructor(
    @InjectRepository(Service)
    private readonly services: Repository<Service>,
    private readonly serviceComponents: ServiceComponentsService,
    private readonly images: CatalogImagesService,
  ) {}

  async listActiveServices(): Promise<ServicePublicResponseDto[]> {
    const services = await this.services.find({
      where: { isActive: true },
      order: serviceDisplayOrder,
    });

    return Promise.all(
      services.map((service) => this.toPublicWithImage(service)),
    );
  }

  async listAdminServices(
    actor?: VerifiedFileActor,
  ): Promise<ServiceAdminResponseDto[]> {
    const services = await this.services.find({ order: serviceDisplayOrder });

    return Promise.all(
      services.map(async (service) => {
        const imageUrl = await this.images.adminUrl(
          service.imageFileId,
          coverPurpose,
          actor,
        );
        return {
          ...this.toAdminResponse(service),
          ...(imageUrl && { imageUrl }),
        };
      }),
    );
  }

  async updateService(
    serviceId: number,
    patch: UpdateServiceDto,
    actor?: VerifiedFileActor,
    adminWrite?: CatalogAdminWrite,
    imageRequestId?: string,
  ): Promise<ServiceAdminResponseDto> {
    const imageEdit =
      patch.imageFileId === undefined
        ? undefined
        : await this.images.authorizeEdit(
            coverPurpose,
            actor,
            adminWrite?.requestId ?? imageRequestId,
          );

    return this.services.manager.transaction(async (manager) => {
      // Take the target file lock before writing the catalog reference.
      if (imageEdit)
        await this.images.lockReplacement(
          manager,
          patch.imageFileId,
          coverPurpose,
        );
      const repository = manager.getRepository(Service);
      const service = await repository.findOne({
        where: { id: serviceId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!service) {
        throw new NotFoundException('Service not found');
      }

      const changes: UpdateServiceDto = {};
      if (patch.isActive !== undefined && patch.isActive !== service.isActive) {
        if (!adminWrite)
          throw new ServiceUnavailableException(
            'Central catalog auditing is unavailable',
          );
        if (patch.isActive) {
          const codes = serviceComponentsBySlug.get(service.slug);
          if (
            !codes ||
            (await manager
              .getRepository(ServiceComponent)
              .countBy({ code: In(codes) })) !== codes.length
          ) {
            throw new InternalServerErrorException(
              'Invalid catalog component configuration',
            );
          }
          throw new ServiceUnavailableException(
            'Service activation requires Pricing integration',
          );
        }
        changes.isActive = false;
      }
      for (const field of ['nameAr', 'nameEn', 'description'] as const) {
        const value = patch[field];
        if (value !== undefined && value !== service[field]) {
          changes[field] = value;
        }
      }
      if (
        patch.displayOrder !== undefined &&
        patch.displayOrder !== service.displayOrder
      ) {
        changes.displayOrder = patch.displayOrder;
      }

      if (
        imageEdit &&
        patch.imageFileId !== undefined &&
        patch.imageFileId !== service.imageFileId
      ) {
        changes.imageFileId = patch.imageFileId;
        if (!adminWrite)
          await imageEdit.audit.record(manager, {
            purpose: coverPurpose,
            entityId: serviceId,
            actorId: imageEdit.actor.userId,
            requestId: imageEdit.requestId,
            before: { imageFileId: service.imageFileId },
            after: { imageFileId: patch.imageFileId },
          });
      }

      if (Object.keys(changes).length > 0) {
        if (adminWrite)
          await auditCatalogChanges(
            adminWrite,
            manager,
            'service',
            serviceId,
            service,
            changes,
          );
        await repository.update(serviceId, changes);
      }

      return this.toAdminResponse({ ...service, ...changes });
    });
  }

  async getActiveService(serviceId: number): Promise<Service> {
    const service = await this.services.findOne({
      where: { id: serviceId, isActive: true },
    });
    if (!service) {
      throw new NotFoundException('Service not found');
    }

    return service;
  }

  async getActiveServiceDetail(
    serviceId: number,
  ): Promise<ServicePublicDetailResponseDto> {
    const service = await this.getActiveService(serviceId);

    const codes = serviceComponentsBySlug.get(service.slug);
    if (!codes) {
      throw new InternalServerErrorException(
        `Invalid catalog configuration: unknown service slug "${service.slug}"`,
      );
    }

    const components = await this.serviceComponents.listComponents();
    const supportedComponents = components.filter(({ code }) =>
      codes.includes(code),
    );
    if (supportedComponents.length !== codes.length) {
      throw new InternalServerErrorException(
        `Invalid catalog configuration: missing components for "${service.slug}"`,
      );
    }

    return { ...(await this.toPublicWithImage(service)), supportedComponents };
  }

  private async toPublicWithImage(
    service: Service,
  ): Promise<ServicePublicResponseDto> {
    const imageUrl = await this.images.publicUrl(
      service.imageFileId,
      coverPurpose,
    );
    return { ...this.toPublicResponse(service), ...(imageUrl && { imageUrl }) };
  }

  private toAdminResponse(service: Service): ServiceAdminResponseDto {
    return {
      ...this.toPublicResponse(service),
      ...(service.imageFileId !== null && { imageFileId: service.imageFileId }),
      displayOrder: service.displayOrder,
      isActive: service.isActive,
    };
  }

  private toPublicResponse({
    id,
    slug,
    nameAr,
    nameEn,
    description,
  }: Service): ServicePublicResponseDto {
    return {
      id,
      slug,
      nameAr,
      nameEn,
      description,
    };
  }
}
