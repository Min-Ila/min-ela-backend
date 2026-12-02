import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';

import { auditCatalogChanges } from './catalog-images.service.js';
import type { CatalogAdminWrite } from './catalog-images.service.js';
import type { ServiceComponentResponseDto } from './dto/service-component-response.dto.js';
import type { UpdateServiceComponentDto } from './dto/update-service-component.dto.js';
import { ServiceComponent } from './entities/service-component.entity.js';

@Injectable()
export class ServiceComponentsService {
  constructor(
    @InjectRepository(ServiceComponent)
    private readonly serviceComponents: Repository<ServiceComponent>,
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
    adminWrite?: CatalogAdminWrite,
  ): Promise<ServiceComponentResponseDto> {
    return this.serviceComponents.manager.transaction(async (manager) => {
      const repository = manager.getRepository(ServiceComponent);
      const component = await repository.findOne({
        where: { id: componentId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!component) {
        throw new NotFoundException('Service component not found');
      }

      const changes: UpdateServiceComponentDto = {};
      for (const field of ['nameAr', 'nameEn', 'description'] as const) {
        const value = patch[field];
        if (value !== undefined && value !== component[field]) {
          changes[field] = value;
        }
      }

      if (Object.keys(changes).length > 0) {
        if (adminWrite)
          await auditCatalogChanges(
            adminWrite,
            manager,
            'service_component',
            componentId,
            component,
            changes,
          );
        await repository.update(componentId, changes);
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
