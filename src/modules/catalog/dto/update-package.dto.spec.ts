import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { expect, it, vi } from 'vitest';

import type { NestExpressApplication } from '@nestjs/platform-express';
import { httpTestConfig } from '../../../../test/support/http.js';
import { configureApp } from '../../../config/configure-app.js';
import { UpdatePackageDto } from './update-package.dto.js';

it('validates display and commercial fields through the package patch contract', async () => {
  const moduleRef = await Test.createTestingModule({
    providers: [httpTestConfig],
  }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>();
  try {
    const useGlobalPipes = vi.spyOn(app, 'useGlobalPipes');
    configureApp(app);
    const [pipe] = useGlobalPipes.mock.calls[0] ?? [];
    useGlobalPipes.mockRestore();
    if (!(pipe instanceof ValidationPipe)) {
      throw new Error('Expected configureApp to register a ValidationPipe');
    }

    const validate = (body: unknown) =>
      pipe.transform(body, { type: 'body', metatype: UpdatePackageDto });

    await expect(
      validate({ nameEn: ' Updated package ', displayOrder: 0 }),
    ).resolves.toEqual({ nameEn: 'Updated package', displayOrder: 0 });

    await expect(validate({ minAreaM2: '99999999.99' })).resolves.toEqual({
      minAreaM2: '99999999.99',
    });
    const commercial = {
      propertyCategory: null,
      minAreaM2: null,
      minRooms: null,
      maxRooms: 0,
      inspectionRequired: false,
      includedBoxes: 0,
      includesPacking: false,
    };
    await expect(validate(commercial)).resolves.toEqual(commercial);
    await expect(
      validate({ imageFileId: null, reason: ' Replace cover ' }),
    ).resolves.toEqual({ imageFileId: null, reason: 'Replace cover' });

    for (const body of [
      {},
      { description: null },
      { displayOrder: 2_147_483_648 },
      { propertyCategory: 'OTHER' },
      { minAreaM2: 50.25 },
      { minAreaM2: '0.00' },
      { minAreaM2: '12.345' },
      { maxAreaM2: '100000000.00' },
      { maxRooms: 1.5 },
      { includedTrips: -1 },
      { includedRentalDays: null },
      { includesAssembly: 'false' },
      { imageFileId: null },
      { imageFileId: null, reason: ' ' },
      { imageFileId: 'invalid', reason: 'Replace cover' },
      { reason: 'No editable fields' },
    ]) {
      await expect(validate(body)).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
      });
    }

    const excludedFields = {
      code: 'ANOTHER_PACKAGE',
      serviceId: 2,
    };
    await expect(
      validate({ nameEn: 'Updated package', ...excludedFields }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      details: expect.arrayContaining(
        Object.keys(excludedFields).map((field) =>
          expect.objectContaining({ field }),
        ),
      ),
    });
  } finally {
    await app.close();
  }
});
