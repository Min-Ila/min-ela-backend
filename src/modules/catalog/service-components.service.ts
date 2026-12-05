import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';

import { catalogComponentFields } from '../../audit/audit-event.js';
import { PermissionRegistry } from '../../permissions/permission-registry.js';
import {
  CATALOG_IMAGE_AUDIT,
  type CatalogImageAudit,
} from './catalog-audit.adapter.js';
import {
  CatalogAccessService,
  type CatalogMutationContext,
} from './controllers/admin-catalog.guard.js';
import type { ServiceComponentResponseDto } from './dto/service-component-response.dto.js';
import type { UpdateServiceComponentDto } from './dto/update-service-component.dto.js';
import { ServiceComponent } from './entities/service-component.entity.js';

@Injectable()
export class ServiceComponentsService {
  constructor(
    @InjectRepository(ServiceComponent)
    private readonly serviceComponents: Repository<ServiceComponent>,
    private readonly access: CatalogAccessService,
    @Inject(CATALOG_IMAGE_AUDIT) private readonly audit: CatalogImageAudit,
  ) {}

  async listComponents(): Promise<ServiceComponentResponseDto[]> {
    const components = await this.serviceComponents.find({
      order: { code: 'ASC' },
    });

    return components.map((component) => this.toResponse(component));
  }

  updateComponent(
    componentId: number,
    patch: UpdateServiceComponentDto,
    context: CatalogMutationContext,
  ): Promise<ServiceComponentResponseDto> {
    return this.serviceComponents.manager.transaction(async (manager) => {
      const actorId = await this.access.requireCurrentAdmin(
        manager,
        context.authentication,
        PermissionRegistry.CATALOG_COMPONENTS_UPDATE.code,
      );
      const repository = manager.getRepository(ServiceComponent);
      const component = await repository.findOne({
        where: { id: componentId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!component) {
        throw new NotFoundException('Service component not found');
      }

      const changes: UpdateServiceComponentDto = {};
      for (const field of catalogComponentFields) {
        const value = patch[field];
        if (value !== undefined && value !== component[field]) {
          changes[field] = value;
        }
      }

      const changedFields = catalogComponentFields.filter(
        (field) => changes[field] !== undefined,
      );
      if (changedFields.length > 0) {
        await repository.update(componentId, changes);
        await this.audit.recordCatalogChange(
          manager,
          { actorId, request: context.request },
          {
            action: 'CATALOG_COMPONENT_UPDATED',
            entityType: 'service_component',
            entityId: String(component.id),
            afterValue: { changedFields },
          },
        );
      }

      return this.toResponse({ ...component, ...changes });
    });
  }

  private toResponse({
    id,
    code,
    nameAr,
    nameEn,
    description,
  }: ServiceComponent): ServiceComponentResponseDto {
    return {
      id,
      code: code as ServiceComponentResponseDto['code'],
      nameAr,
      nameEn,
      description,
    };
  }
}
