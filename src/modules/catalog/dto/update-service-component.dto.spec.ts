import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { NestExpressApplication } from '@nestjs/platform-express';
import { httpTestConfig } from '../../../../test/support/http.js';
import { configureApp } from '../../../config/configure-app.js';
import { UpdateServiceComponentDto } from './update-service-component.dto.js';

describe('UpdateServiceComponentDto', () => {
  let app: NestExpressApplication | undefined;
  let pipe: ValidationPipe;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      providers: [httpTestConfig],
    }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>();
    const useGlobalPipes = vi.spyOn(app, 'useGlobalPipes');
    configureApp(app);

    const [configuredPipe] = useGlobalPipes.mock.calls[0] ?? [];
    useGlobalPipes.mockRestore();
    if (!(configuredPipe instanceof ValidationPipe)) {
      throw new Error('Expected configureApp to register a ValidationPipe');
    }
    pipe = configuredPipe;
  });

  afterAll(async () => {
    await app?.close();
  });

  function validate(body: unknown): Promise<UpdateServiceComponentDto> {
    return pipe.transform(body, {
      type: 'body',
      metatype: UpdateServiceComponentDto,
    });
  }

  const fieldLimits = [
    ['nameAr', 150],
    ['nameEn', 150],
    ['description', 2000],
  ] as const;

  describe.each(fieldLimits)('%s', (field, maxLength) => {
    it('accepts this field alone and trims before checking the maximum', async () => {
      const value = 'a'.repeat(maxLength);

      await expect(validate({ [field]: `  ${value}\t` })).resolves.toEqual({
        [field]: value,
      });
    });

    it.each([
      null,
      '',
      ' \t\n ',
      123,
      false,
      {},
      [],
      'x'.repeat(maxLength + 1),
    ])('rejects invalid value %j', async (value) => {
      await expect(validate({ [field]: value })).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
        details: expect.arrayContaining([expect.objectContaining({ field })]),
      });
    });
  });

  it('accepts multiple editable fields in one patch', async () => {
    await expect(
      validate({ nameAr: ' أ ', nameEn: ' A ', description: ' B ' }),
    ).resolves.toEqual({ nameAr: 'أ', nameEn: 'A', description: 'B' });
  });

  it.each([{}, undefined, null, [], 'text'])(
    'rejects invalid body %j',
    async (body) => {
      await expect(validate(body)).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
      });
    },
  );

  it.each(['id', 'code', 'createdAt', 'updatedAt', 'unexpected'])(
    'rejects field %s even with a valid editable field',
    async (field) => {
      await expect(
        validate({ nameEn: 'Assembly', [field]: 'value' }),
      ).rejects.toMatchObject({
        code: 'VALIDATION_ERROR',
        details: expect.arrayContaining([expect.objectContaining({ field })]),
      });
    },
  );
});
