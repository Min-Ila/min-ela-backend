import type { EntityManager } from 'typeorm';

import { ServiceSlug } from '../../modules/catalog/constants/service-components-by-slug.js';
import { Service } from '../../modules/catalog/entities/service.entity.js';

const services = [
  {
    slug: ServiceSlug.BOX_RENTAL,
    nameAr: 'استئجار الصناديق',
    nameEn: 'Box Rental',
    displayOrder: 10,
  },
  {
    slug: ServiceSlug.BOX_RENTAL_MOVING,
    nameAr: 'استئجار ونقل الصناديق',
    nameEn: 'Box Rental + Moving',
    displayOrder: 20,
  },
  {
    slug: ServiceSlug.FURNITURE_MOVING,
    nameAr: 'نقل الأثاث',
    nameEn: 'Furniture Moving',
    displayOrder: 30,
  },
  {
    slug: ServiceSlug.FULL_MOVING,
    nameAr: 'النقل الكامل',
    nameEn: 'Full Moving',
    displayOrder: 40,
  },
];

export async function seedServices(manager: EntityManager): Promise<void> {
  await manager
    .createQueryBuilder()
    .insert()
    .into(Service)
    .values(
      services.map((service) => ({
        ...service,
        // The description is mandatory. Reuse the approved Arabic title.
        description: service.nameAr,
        isActive: false,
        imageFileId: null,
      })),
    )
    .orIgnore()
    .execute();
}
