import type { MigrationInterface, QueryRunner } from 'typeorm';

const namePairs = `
  (VALUES
    ('HOME_SMALL', 'الباقة الصغيرة', 'Small', 'من إلى 30', 'Min Ila 30'),
    ('HOME_MEDIUM', 'الباقة المتوسطة', 'Medium', 'من إلى 50', 'Min Ila 50'),
    ('HOME_LARGE', 'الباقة الكبيرة', 'Large', 'من إلى 80', 'Min Ila 80'),
    ('OFFICE', 'باقة المكاتب', 'Office', 'من إلى Business', 'Min Ila Business')
  ) AS names(code, old_ar, old_en, new_ar, new_en)
`;

export class RenameDefaultPackageDisplayNames1796342400002 implements MigrationInterface {
  name = 'RenameDefaultPackageDisplayNames1796342400002';

  async up(runner: QueryRunner): Promise<void> {
    await runner.query(`
      UPDATE public.packages AS package
      SET name_ar = names.new_ar, name_en = names.new_en
      FROM public.services AS service, ${namePairs}
      WHERE package.service_id = service.id
        AND service.slug = 'full-moving'
        AND package.code = names.code
        AND (package.name_ar, package.name_en)
          IS DISTINCT FROM (names.new_ar, names.new_en)
    `);
  }

  async down(runner: QueryRunner): Promise<void> {
    await runner.query(`
      UPDATE public.packages AS package
      SET name_ar = names.old_ar, name_en = names.old_en
      FROM public.services AS service, ${namePairs}
      WHERE package.service_id = service.id
        AND service.slug = 'full-moving'
        AND package.code = names.code
        AND (package.name_ar, package.name_en) = (names.new_ar, names.new_en)
    `);
  }
}
