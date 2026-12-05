import {
  BadRequestException,
  ConflictException,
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
import type { EntityManager, Repository } from 'typeorm';

import { ServiceComponentCode } from './constants/service-component-code.js';
import {
  serviceComponentsBySlug,
  ServiceSlug,
} from './constants/service-components-by-slug.js';
import type { PackageAdminResponseDto } from './dto/package-admin-response.dto.js';
import type { PackagePublicResponseDto } from './dto/package-public-response.dto.js';
import type { UpdatePackageDto } from './dto/update-package.dto.js';
import { Package } from './entities/package.entity.js';
import { Service } from './entities/service.entity.js';
import { ServicesService } from './services.service.js';

const commercialFields = [
  'propertyCategory',
  'minAreaM2',
  'maxAreaM2',
  'minRooms',
  'maxRooms',
  'inspectionRequired',
  'includedBoxes',
  'includedTrips',
  'includedRentalDays',
  'includesPacking',
  'includesDisassembly',
  'includesAssembly',
  'includesArrangement',
] as const;

function areaInHundredths(area: string | null): number | null {
  if (area === null) return null;

  const [whole, fraction = ''] = area.split('.');
  return Number(whole + fraction.padEnd(2, '0'));
}

const coverPurpose = CatalogImagePurpose.PACKAGE_COVER;

@Injectable()
export class PackagesService {
  constructor(
    @InjectRepository(Package)
    private readonly packages: Repository<Package>,
    private readonly services: ServicesService,
    private readonly images: CatalogImagesService,
    private readonly access: CatalogAccessService,
    @Inject(CATALOG_IMAGE_AUDIT) private readonly audit: CatalogImageAudit,
  ) {}

  async listActivePackages(
    serviceId: number,
  ): Promise<PackagePublicResponseDto[]> {
    const service = await this.services.getActiveService(serviceId);
    if (service.slug !== ServiceSlug.FULL_MOVING) {
      return [];
    }

    const packages = await this.packages.find({
      where: { serviceId, isActive: true },
      order: { displayOrder: 'ASC', id: 'ASC' },
    });

    return Promise.all(packages.map((item) => this.toPublicWithImage(item)));
  }

  async getActivePackageDetail(
    packageId: number,
  ): Promise<PackagePublicResponseDto> {
    const item = await this.packages.findOneBy({
      id: packageId,
      isActive: true,
      service: { isActive: true, slug: ServiceSlug.FULL_MOVING },
    });
    if (!item) {
      throw new NotFoundException('Package not found');
    }

    return this.toPublicWithImage(item);
  }

  async listAdminPackages({
    serviceId,
    isActive,
  }: { serviceId?: number; isActive?: boolean } = {}): Promise<
    PackageAdminResponseDto[]
  > {
    const packages = await this.packages.find({
      where: {
        ...(serviceId !== undefined && { serviceId }),
        ...(isActive !== undefined && { isActive }),
      },
      order: { serviceId: 'ASC', displayOrder: 'ASC', id: 'ASC' },
    });

    return Promise.all(
      packages.map(async (item) => {
        const imageUrl = await this.images.coverUrl(
          item.imageFileId,
          coverPurpose,
        );
        return { ...this.toAdminResponse(item), ...(imageUrl && { imageUrl }) };
      }),
    );
  }

  async updatePackage(
    packageId: number,
    patch: UpdatePackageDto,
    context: CatalogMutationContext,
  ): Promise<PackageAdminResponseDto> {
    const requestedCover =
      patch.imageFileId?.toLowerCase() ?? patch.imageFileId;
    return this.images.retryCoverChange(
      (observation) =>
        this.packages.manager.transaction(async (manager) => {
          const actorId = await this.access.requireCurrentAdmin(
            manager,
            context.authentication,
            PermissionRegistry.CATALOG_PACKAGES_UPDATE.code,
          );
          if (requestedCover !== undefined)
            this.images.requirePackageReason(patch.reason);
          const repository = manager.getRepository(Package);
          const item = await this.images.lockResource(
            repository,
            { id: packageId },
            requestedCover,
            coverPurpose,
            observation,
          );
          if (!item) {
            throw new NotFoundException('Package not found');
          }

          await this.validateCommercialPatch(manager, item, patch);

          const changes: Omit<UpdatePackageDto, 'reason'> = {};
          if (
            patch.isActive !== undefined &&
            patch.isActive !== item.isActive
          ) {
            if (patch.isActive) {
              throw new ServiceUnavailableException(
                'Package activation requires Pricing integration',
              );
            }
            changes.isActive = false;
          }
          for (const field of ['nameAr', 'nameEn', 'description'] as const) {
            const value = patch[field];
            if (value !== undefined && value !== item[field]) {
              changes[field] = value;
            }
          }
          if (
            patch.displayOrder !== undefined &&
            patch.displayOrder !== item.displayOrder
          ) {
            changes.displayOrder = patch.displayOrder;
          }

          const imageFileId = this.images.checkCoverChange(
            item.imageFileId,
            requestedCover,
            observation,
          );
          if (imageFileId !== undefined) changes.imageFileId = imageFileId;

          if (Object.keys(changes).length > 0) {
            await repository.update(packageId, changes);
            await this.audit.recordCatalogChange(
              manager,
              { actorId, request: context.request },
              {
                action: 'CATALOG_PACKAGE_UPDATED',
                entityType: 'package',
                entityId: String(item.id),
                afterValue: catalogCoverSnapshot(changes),
              },
            );
          }

          return this.toAdminResponse({ ...item, ...changes });
        }),
      requestedCover,
      coverPurpose,
    );
  }

  private async validateCommercialPatch(
    manager: EntityManager,
    item: Package,
    patch: UpdatePackageDto,
  ): Promise<void> {
    const suppliedFields = commercialFields.filter(
      (field) => patch[field] !== undefined,
    );
    const activating = patch.isActive === true && !item.isActive;
    if (suppliedFields.length === 0 && !activating) return;

    const proposed = { ...item };
    for (const field of suppliedFields) {
      Object.assign(proposed, { [field]: patch[field] });
    }

    const minArea = areaInHundredths(proposed.minAreaM2);
    const maxArea = areaInHundredths(proposed.maxAreaM2);
    if (minArea !== null && maxArea !== null && minArea > maxArea) {
      throw new BadRequestException('minAreaM2 must not exceed maxAreaM2');
    }
    if (
      proposed.minRooms !== null &&
      proposed.maxRooms !== null &&
      proposed.minRooms > proposed.maxRooms
    ) {
      throw new BadRequestException('minRooms must not exceed maxRooms');
    }

    const owner = await manager
      .getRepository(Service)
      .findOneBy({ id: item.serviceId });
    const supportedCodes = owner && serviceComponentsBySlug.get(owner.slug);
    if (!supportedCodes) {
      throw new InternalServerErrorException(
        'Invalid package owner configuration',
      );
    }
    if (
      activating &&
      (owner.slug !== ServiceSlug.FULL_MOVING || !owner.isActive)
    ) {
      throw new ConflictException(
        'Package activation requires an active Full Moving service',
      );
    }

    const requiredComponents = [
      [
        proposed.includedBoxes > 0 || proposed.includedRentalDays > 0,
        ServiceComponentCode.BOX_RENTAL,
      ],
      [proposed.includedTrips > 0, ServiceComponentCode.TRANSPORTATION],
      [proposed.includesPacking, ServiceComponentCode.PACKING],
      [proposed.includesDisassembly, ServiceComponentCode.DISASSEMBLY],
      [proposed.includesAssembly, ServiceComponentCode.ASSEMBLY],
      [proposed.includesArrangement, ServiceComponentCode.ARRANGEMENT],
    ] as const;
    const unsupported = requiredComponents.find(
      ([included, code]) => included && !supportedCodes.includes(code),
    );
    if (unsupported) {
      throw new BadRequestException(
        `The owning service does not support ${unsupported[1]}`,
      );
    }

    const commercialChange = suppliedFields.some((field) => {
      if (field === 'minAreaM2' || field === 'maxAreaM2') {
        return (
          areaInHundredths(proposed[field]) !== areaInHundredths(item[field])
        );
      }
      return proposed[field] !== item[field];
    });
    if (commercialChange) {
      throw new ConflictException(
        'Commercial package changes cannot be saved until the required integrations are available',
      );
    }
  }

  private async toPublicWithImage(
    item: Package,
  ): Promise<PackagePublicResponseDto> {
    const imageUrl = await this.images.coverUrl(item.imageFileId, coverPurpose);
    return { ...this.toPublicResponse(item), ...(imageUrl && { imageUrl }) };
  }

  private toAdminResponse(item: Package): PackageAdminResponseDto {
    return {
      ...this.toPublicResponse(item),
      ...(item.imageFileId !== null && { imageFileId: item.imageFileId }),
      displayOrder: item.displayOrder,
      isActive: item.isActive,
    };
  }

  private toPublicResponse(item: Package): PackagePublicResponseDto {
    return {
      id: item.id,
      serviceId: item.serviceId,
      code: item.code,
      nameAr: item.nameAr,
      nameEn: item.nameEn,
      description: item.description,
      propertyCategory: item.propertyCategory,
      minAreaM2: item.minAreaM2,
      maxAreaM2: item.maxAreaM2,
      minRooms: item.minRooms,
      maxRooms: item.maxRooms,
      inspectionRequired: item.inspectionRequired,
      includedBoxes: item.includedBoxes,
      includedTrips: item.includedTrips,
      includedRentalDays: item.includedRentalDays,
      includesPacking: item.includesPacking,
      includesDisassembly: item.includesDisassembly,
      includesAssembly: item.includesAssembly,
      includesArrangement: item.includesArrangement,
    };
  }
}
