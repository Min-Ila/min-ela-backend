import type { EntityManager } from 'typeorm';

import { ServiceComponent } from '../../modules/catalog/entities/service-component.entity.js';

import { ServiceComponentCode } from '../../modules/catalog/constants/service-component-code.js';

const serviceComponents = [
  {
    code: ServiceComponentCode.BOX_RENTAL,
    nameAr: 'استئجار الصناديق',
    nameEn: 'Box Rental',
    description:
      'توفير صناديق لنقل وتعبئة الأغراض خلال مدة التأجير المتفق عليها.',
  },
  {
    code: ServiceComponentCode.TRANSPORTATION,
    nameAr: 'النقل',
    nameEn: 'Transportation',
    description:
      'نقل الأغراض أو الصناديق أو الأثاث حسب نطاق الخدمة المتفق عليه.',
  },
  {
    code: ServiceComponentCode.PACKING,
    nameAr: 'التعبئة',
    nameEn: 'Packing',
    description: 'تعبئة وتغليف الأغراض وفق نطاق الخدمة المتفق عليه.',
  },
  {
    code: ServiceComponentCode.DISASSEMBLY,
    nameAr: 'الفك',
    nameEn: 'Disassembly',
    description: 'فك قطع الأثاث التي يشملها نطاق الخدمة المتفق عليه.',
  },
  {
    code: ServiceComponentCode.ASSEMBLY,
    nameAr: 'التركيب',
    nameEn: 'Assembly',
    description: 'إعادة تركيب قطع الأثاث وفق نطاق الخدمة المتفق عليه.',
  },
  {
    code: ServiceComponentCode.ARRANGEMENT,
    nameAr: 'الترتيب',
    nameEn: 'Arrangement',
    description: 'ترتيب الأغراض وفق نطاق الخدمة المتفق عليه.',
  },
  {
    code: ServiceComponentCode.TEMPORARY_STORAGE,
    nameAr: 'التخزين المؤقت',
    nameEn: 'Temporary Storage',
    description: 'تخزين الأغراض مؤقتاً وفق اتفاق التخزين المعتمد.',
  },
];

export async function seedServiceComponents(
  manager: EntityManager,
): Promise<void> {
  await manager
    .createQueryBuilder()
    .insert()
    .into(ServiceComponent)
    .values(serviceComponents)
    .orIgnore()
    .execute();
}
