import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { NestExpressApplication } from '@nestjs/platform-express';
import { httpTestConfig } from '../../../../test/support/http.js';
import { configureApp } from '../../../config/configure-app.js';
import { UpdateServiceDto } from './update-service.dto.js';

describe('UpdateServiceDto', () => {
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

  function validate(body: unknown): Promise<UpdateServiceDto> {
    return pipe.transform(body, { type: 'body', metatype: UpdateServiceDto });
  }

  it('trims text and accepts the endpoints of the display order range', async () => {
    await expect(
      validate({
        nameEn: ` ${'a'.repeat(150)} `,
        description: ' Details ',
        displayOrder: 0,
      }),
    ).resolves.toEqual({
      nameEn: 'a'.repeat(150),
      description: 'Details',
      displayOrder: 0,
    });
    await expect(validate({ displayOrder: 2_147_483_647 })).resolves.toEqual({
      displayOrder: 2_147_483_647,
    });
  });

  it.each([
    ['empty patch', {}],
    ['missing body', undefined],
    ['null name', { nameAr: null }],
    ['blank description', { description: '   ' }],
    ['long name', { nameEn: 'a'.repeat(151) }],
    ['negative order', { displayOrder: -1 }],
    ['fractional order', { displayOrder: 1.5 }],
    ['string order', { displayOrder: '1' }],
    ['out-of-range order', { displayOrder: 2_147_483_648 }],
    ['invalid image identifier', { imageFileId: 'invalid' }],
  ])('rejects %s', async (_label, body) => {
    await expect(validate(body)).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
    });
  });

  it('accepts explicit image removal and a cover UUID as standalone patches', async () => {
    await expect(validate({ imageFileId: null })).resolves.toEqual({
      imageFileId: null,
    });
    const imageFileId = 'c38d2826-ca08-4d94-8b78-43f3630b50ea';
    await expect(validate({ imageFileId })).resolves.toEqual({ imageFileId });
  });

  it('rejects deferred, immutable, and unknown fields alongside a valid edit', async () => {
    await expect(
      validate({
        nameEn: 'Full Moving',
        imageFileId: null,
        id: 2,
        slug: 'another-service',
        createdAt: '2026-01-01',
        unexpected: true,
      }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      details: expect.arrayContaining(
        ['id', 'slug', 'createdAt', 'unexpected'].map((field) =>
          expect.objectContaining({ field }),
        ),
      ),
    });
  });
});
