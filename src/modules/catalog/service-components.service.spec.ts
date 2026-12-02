import { NotFoundException } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ServiceComponentCode } from './constants/service-component-code.js';
import { ServiceComponent } from './entities/service-component.entity.js';
import { ServiceComponentsService } from './service-components.service.js';

describe('ServiceComponentsService', () => {
  const find = vi.fn<Repository<ServiceComponent>['find']>();
  const findOne = vi.fn<Repository<ServiceComponent>['findOne']>();
  const update = vi.fn<Repository<ServiceComponent>['update']>();
  const transactionManager = { getRepository: () => ({ findOne, update }) };
  const transaction = vi.fn(
    async (work: (manager: typeof transactionManager) => Promise<unknown>) =>
      work(transactionManager),
  );
  let moduleRef: TestingModule;
  let service: ServiceComponentsService;

  beforeEach(async () => {
    find.mockReset();
    findOne.mockReset();
    update.mockReset();
    transaction.mockClear();
    moduleRef = await Test.createTestingModule({
      providers: [
        ServiceComponentsService,
        {
          provide: getRepositoryToken(ServiceComponent),
          useValue: { find, manager: { transaction } },
        },
      ],
    }).compile();
    service = moduleRef.get(ServiceComponentsService);
  });

  afterEach(async () => {
    await moduleRef.close();
  });

  it('requests ascending code order and returns only the approved response fields', async () => {
    const expected = [
      {
        id: 2,
        code: ServiceComponentCode.ASSEMBLY,
        nameAr: 'التركيب',
        nameEn: 'Assembly',
        description: 'Furniture assembly.',
      },
      {
        id: 1,
        code: ServiceComponentCode.PACKING,
        nameAr: 'التعبئة',
        nameEn: 'Packing',
        description: 'Packing items for transport.',
      },
    ];
    const components: ServiceComponent[] = expected.map((component) => ({
      ...component,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      updatedAt: new Date('2026-01-02T00:00:00Z'),
    }));
    find.mockResolvedValue(components);

    const result = await service.listComponents();

    expect(result).toEqual(expected);
    for (const component of result) {
      expect(Object.keys(component).sort()).toEqual([
        'code',
        'description',
        'id',
        'nameAr',
        'nameEn',
      ]);
    }
    expect(find).toHaveBeenCalledExactlyOnceWith({ order: { code: 'ASC' } });
  });

  it('returns an empty array when the repository has no components', async () => {
    find.mockResolvedValue([]);

    expect(await service.listComponents()).toEqual([]);
  });

  describe('updateComponent', () => {
    const component: ServiceComponent = {
      id: 2,
      code: ServiceComponentCode.ASSEMBLY,
      nameAr: 'التركيب',
      nameEn: 'Assembly',
      description: 'Furniture assembly.',
      createdAt: new Date('2026-01-01T00:00:00Z'),
      updatedAt: new Date('2026-01-02T00:00:00Z'),
    };

    beforeEach(() => {
      findOne.mockResolvedValue(component);
      update.mockResolvedValue({ affected: 1, raw: [], generatedMaps: [] });
    });

    it('updates all changed editable fields and returns only the response fields', async () => {
      const patch = {
        nameAr: 'تركيب الأثاث',
        nameEn: 'Furniture Assembly',
        description: 'Assembly after transport.',
      };

      const result = await service.updateComponent(component.id, patch);

      expect(result).toStrictEqual({
        id: component.id,
        code: component.code,
        ...patch,
      });
      expect(transaction).toHaveBeenCalledTimes(1);
      expect(findOne).toHaveBeenCalledExactlyOnceWith({
        where: { id: component.id },
        lock: { mode: 'pessimistic_write' },
      });
      expect(update).toHaveBeenCalledExactlyOnceWith(component.id, patch);
    });

    it('writes only changed editable fields and preserves omitted fields', async () => {
      const patch = {
        nameEn: component.nameEn,
        description: 'Updated description.',
        code: ServiceComponentCode.PACKING,
        updatedAt: new Date('2026-03-01T00:00:00Z'),
      };

      await expect(service.updateComponent(component.id, patch)).resolves.toEqual({
        id: component.id,
        code: component.code,
        nameAr: component.nameAr,
        nameEn: component.nameEn,
        description: patch.description,
      });
      expect(update).toHaveBeenCalledExactlyOnceWith(component.id, {
        description: patch.description,
      });
    });

    it('skips the write when supplied values are unchanged', async () => {
      const result = await service.updateComponent(component.id, {
        nameEn: component.nameEn,
      });

      expect(result.nameEn).toBe(component.nameEn);
      expect(update).not.toHaveBeenCalled();
    });

    it('throws NotFoundException without writing when the component is missing', async () => {
      findOne.mockResolvedValue(null);

      await expect(
        service.updateComponent(999, { nameEn: 'Updated' }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(update).not.toHaveBeenCalled();
    });
  });
});
