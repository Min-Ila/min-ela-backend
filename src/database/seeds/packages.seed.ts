import type { EntityManager } from 'typeorm';

import { ServiceSlug } from '../../modules/catalog/constants/service-components-by-slug.js';
import {
  Package,
  PackagePropertyCategory,
} from '../../modules/catalog/entities/package.entity.js';
import { Service } from '../../modules/catalog/entities/service.entity.js';

const packages = [
  {
    code: 'HOME_SMALL',
    nameAr: 'الباقة الصغيرة',
    nameEn: 'Small',
    description:
      'باقة نقل منزلي تشمل 30 صندوقًا لمدة 7 أيام ورحلة واحدة، مع التغليف والفك والتركيب والترتيب.',
    propertyCategory: PackagePropertyCategory.HOME,
    minAreaM2: '80',
    maxAreaM2: '120',
    minRooms: 2,
    maxRooms: 3,
    includedBoxes: 30,
    includedTrips: 1,
    inspectionRequired: false,
    displayOrder: 10,
  },
  {
    code: 'HOME_MEDIUM',
    nameAr: 'الباقة المتوسطة',
    nameEn: 'Medium',
    description:
      'باقة نقل منزلي تشمل 50 صندوقًا لمدة 7 أيام ورحلتين، مع التغليف والفك والتركيب والترتيب.',
    propertyCategory: PackagePropertyCategory.HOME,
    minAreaM2: '130',
    maxAreaM2: '190',
    minRooms: 3,
    maxRooms: 5,
    includedBoxes: 50,
    includedTrips: 2,
    inspectionRequired: false,
    displayOrder: 20,
  },
  {
    code: 'HOME_LARGE',
    nameAr: 'الباقة الكبيرة',
    nameEn: 'Large',
    description:
      'باقة نقل منزلي تتطلب معاينة وتشمل 80 صندوقًا لمدة 7 أيام وثلاث رحلات، مع التغليف والفك والتركيب والترتيب.',
    propertyCategory: PackagePropertyCategory.HOME,
    minAreaM2: '200',
    maxAreaM2: '280',
    minRooms: 4,
    maxRooms: 7,
    includedBoxes: 80,
    includedTrips: 3,
    inspectionRequired: true,
    displayOrder: 30,
  },
  {
    code: 'OFFICE',
    nameAr: 'باقة المكاتب',
    nameEn: 'Office',
    description:
      'باقة نقل مكاتب تتطلب معاينة وتشمل 50 صندوقًا لمدة 7 أيام ورحلتين، مع التغليف والفك والتركيب والترتيب.',
    propertyCategory: PackagePropertyCategory.OFFICE,
    minAreaM2: null,
    maxAreaM2: null,
    minRooms: null,
    maxRooms: null,
    includedBoxes: 50,
    includedTrips: 2,
    inspectionRequired: true,
    displayOrder: 40,
  },
];

export async function seedPackages(manager: EntityManager): Promise<void> {
  const service = await manager.findOneBy(Service, {
    slug: ServiceSlug.FULL_MOVING,
  });
  if (!service) {
    throw new Error(
      'SeedPackages requires the full-moving service. Run SeedServices first.',
    );
  }

  await manager
    .createQueryBuilder()
    .insert()
    .into(Package)
    .values(
      packages.map((item) => ({
        ...item,
        serviceId: service.id,
        includedRentalDays: 7,
        includesPacking: true,
        includesDisassembly: true,
        includesAssembly: true,
        includesArrangement: true,
        imageFileId: null,
        isActive: false,
      })),
    )
    .orIgnore()
    .execute();
}
