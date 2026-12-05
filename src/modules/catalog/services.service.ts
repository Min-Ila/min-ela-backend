import {
  Inject,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { PermissionRegistry } from '../../permissions/permission-registry.js';
import { CatalogImagePurpose } from '../files/constants/catalog-image-policy.js';
import {
  CATALOG_IMAGE_AUDIT,
  catalogCoverSnapshot,
  type CatalogImageAudit,
} from './catalog-audit.adapter.js';
import { CatalogImagesService } from './catalog-images.service.js';
import {
  CatalogAccessService,
  type CatalogMutationContext,
} from './controllers/admin-catalog.guard.js';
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
    private readonly access: CatalogAccessService,
    @Inject(CATALOG_IMAGE_AUDIT) private readonly audit: CatalogImageAudit,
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

  async listAdminServices(): Promise<ServiceAdminResponseDto[]> {
    const services = await this.services.find({ order: serviceDisplayOrder });

    return Promise.all(
      services.map(async (service) => {
        const imageUrl = await this.images.coverUrl(
          service.imageFileId,
          coverPurpose,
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
    context: CatalogMutationContext,
  ): Promise<ServiceAdminResponseDto> {
    const requestedCover =
      patch.imageFileId?.toLowerCase() ?? patch.imageFileId;
    return this.images.retryCoverChange(
      (observation) =>
        this.services.manager.transaction(async (manager) => {
          const actorId = await this.access.requireCurrentAdmin(
            manager,
            context.authentication,
            PermissionRegistry.CATALOG_SERVICES_UPDATE.code,
          );
          const repository = manager.getRepository(Service);
          const service = await this.images.lockResource(
            repository,
            { id: serviceId },
            requestedCover,
            coverPurpose,
            observation,
          );
          if (!service) {
            throw new NotFoundException('Service not found');
          }

          const changes: UpdateServiceDto = {};
          if (
            patch.isActive !== undefined &&
            patch.isActive !== service.isActive
          ) {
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

          const imageFileId = this.images.checkCoverChange(
            service.imageFileId,
            requestedCover,
            observation,
          );
          if (imageFileId !== undefined) changes.imageFileId = imageFileId;

          if (Object.keys(changes).length > 0) {
            await repository.update(serviceId, changes);
            await this.audit.recordCatalogChange(
              manager,
              { actorId, request: context.request },
              {
                action: 'CATALOG_SERVICE_UPDATED',
                entityType: 'service',
                entityId: String(service.id),
                afterValue: catalogCoverSnapshot(changes),
              },
            );
          }

          return this.toAdminResponse({ ...service, ...changes });
        }),
      requestedCover,
      coverPurpose,
    );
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
    const imageUrl = await this.images.coverUrl(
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
