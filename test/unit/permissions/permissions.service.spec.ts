import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { ILike } from 'typeorm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { PermissionsService } from '../../../project/src/permissions/permissions.service.js';
import { PermissionEntity } from '../../../project/src/permissions/permission.entity.js';

describe('PermissionsService', () => {
  let service: PermissionsService;

  const permissionRepository = {
    find: vi.fn(),
    findOneBy: vi.fn(),
    findAndCount: vi.fn(),
  };

  const mockPermission: PermissionEntity = {
    id: 1,
    code: 'users.read',
    name: 'عرض المستخدمين',
  };

  beforeEach(async () => {
    vi.resetAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        PermissionsService,
        {
          provide: getRepositoryToken(PermissionEntity),
          useValue: permissionRepository,
        },
      ],
    }).compile();

    service = module.get(PermissionsService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  // ==========================================
  // findAll
  // ==========================================

  describe('findAll', () => {
    it('should return all permissions ordered by id', async () => {
      permissionRepository.find.mockResolvedValue([mockPermission]);

      expect(await service.findAll()).toEqual([mockPermission]);

      expect(permissionRepository.find).toHaveBeenCalledWith({
        order: { id: 'ASC' },
      });
    });

    it('should return an empty array', async () => {
      permissionRepository.find.mockResolvedValue([]);

      expect(await service.findAll()).toEqual([]);
    });
  });

  // ==========================================
  // findById
  // ==========================================

  describe('findById', () => {
    it('should find a permission by id', async () => {
      permissionRepository.findOneBy.mockResolvedValue(mockPermission);

      expect(await service.findById(1)).toEqual(mockPermission);

      expect(permissionRepository.findOneBy).toHaveBeenCalledWith({ id: 1 });
    });

    it('should return null when permission does not exist', async () => {
      permissionRepository.findOneBy.mockResolvedValue(null);

      expect(await service.findById(999)).toBeNull();
    });

    it.each([0, -1, 1.5, NaN, 2147483648])(
      'should reject invalid id: %s',
      async (id) => {
        expect(await service.findById(id)).toBeNull();

        expect(permissionRepository.findOneBy).not.toHaveBeenCalled();
      },
    );
  });

  // ==========================================
  // findByCode
  // ==========================================

  describe('findByCode', () => {
    it('should find a permission by code', async () => {
      permissionRepository.findOneBy.mockResolvedValue(mockPermission);

      expect(await service.findByCode('users.read')).toEqual(mockPermission);

      expect(permissionRepository.findOneBy).toHaveBeenCalledWith({
        code: 'users.read',
      });
    });

    it('should return null when permission does not exist', async () => {
      permissionRepository.findOneBy.mockResolvedValue(null);

      expect(await service.findByCode('unknown.read')).toBeNull();
    });

    it.each([
      '',
      '*',
      'users.*',
      'USERS.READ',
      'invalid',
      'users..read',
      'a'.repeat(101) + '.read',
    ])('should reject invalid code: %s', async (code) => {
      expect(await service.findByCode(code)).toBeNull();

      expect(permissionRepository.findOneBy).not.toHaveBeenCalled();
    });
  });

  // ==========================================
  // getByIdOrThrow
  // ==========================================

  describe('getByIdOrThrow', () => {
    it('should return an existing permission', async () => {
      permissionRepository.findOneBy.mockResolvedValue(mockPermission);

      expect(await service.getByIdOrThrow(1)).toEqual(mockPermission);
    });

    it('should throw when permission does not exist', async () => {
      permissionRepository.findOneBy.mockResolvedValue(null);

      await expect(service.getByIdOrThrow(999)).rejects.toMatchObject({
        code: 'PERMISSION_NOT_FOUND',
      });
    });
  });

  // ==========================================
  // getByCodeOrThrow
  // ==========================================

  describe('getByCodeOrThrow', () => {
    it('should return an existing permission', async () => {
      permissionRepository.findOneBy.mockResolvedValue(mockPermission);

      expect(await service.getByCodeOrThrow('users.read')).toEqual(
        mockPermission,
      );
    });

    it('should throw when permission does not exist', async () => {
      permissionRepository.findOneBy.mockResolvedValue(null);

      await expect(
        service.getByCodeOrThrow('unknown.read'),
      ).rejects.toMatchObject({
        code: 'PERMISSION_NOT_FOUND',
      });
    });
  });

  // ==========================================
  // Pagination & Search
  // ==========================================

  describe('findPaginated', () => {
    it('should use default pagination', async () => {
      permissionRepository.findAndCount.mockResolvedValue([
        [mockPermission],
        1,
      ]);

      expect(await service.findPaginated()).toEqual({
        items: [mockPermission],
        total: 1,
        page: 1,
        limit: 20,
        totalPages: 1,
      });

      expect(permissionRepository.findAndCount).toHaveBeenCalledWith({
        where: undefined,
        order: { id: 'ASC' },
        skip: 0,
        take: 20,
      });
    });

    it('should calculate pagination correctly', async () => {
      permissionRepository.findAndCount.mockResolvedValue([
        [mockPermission],
        45,
      ]);

      const result = await service.findPaginated(2, 10);

      expect(result).toEqual({
        items: [mockPermission],
        total: 45,
        page: 2,
        limit: 10,
        totalPages: 5,
      });

      expect(permissionRepository.findAndCount).toHaveBeenCalledWith({
        where: undefined,
        order: { id: 'ASC' },
        skip: 10,
        take: 10,
      });
    });

    it('should search by code or name', async () => {
      permissionRepository.findAndCount.mockResolvedValue([
        [mockPermission],
        1,
      ]);

      await service.findPaginated(1, 20, ' users ');

      expect(permissionRepository.findAndCount).toHaveBeenCalledWith({
        where: [{ code: ILike('%users%') }, { name: ILike('%users%') }],
        order: { id: 'ASC' },
        skip: 0,
        take: 20,
      });
    });

    it('should escape SQL LIKE wildcard characters', async () => {
      permissionRepository.findAndCount.mockResolvedValue([[], 0]);

      await service.findPaginated(1, 20, '%_\\');

      const pattern = '%\\%\\_\\\\%';

      expect(permissionRepository.findAndCount).toHaveBeenCalledWith({
        where: [{ code: ILike(pattern) }, { name: ILike(pattern) }],
        order: { id: 'ASC' },
        skip: 0,
        take: 20,
      });
    });

    it('should ignore blank search values', async () => {
      permissionRepository.findAndCount.mockResolvedValue([[], 0]);

      await service.findPaginated(1, 20, '   ');

      expect(permissionRepository.findAndCount).toHaveBeenCalledWith({
        where: undefined,
        order: { id: 'ASC' },
        skip: 0,
        take: 20,
      });
    });

    it('should return empty paginated results', async () => {
      permissionRepository.findAndCount.mockResolvedValue([[], 0]);

      expect(await service.findPaginated()).toEqual({
        items: [],
        total: 0,
        page: 1,
        limit: 20,
        totalPages: 0,
      });
    });

    it('includes ungranted definitions and preserves the filtered count on empty pages', async () => {
      const ungranted = {
        id: 29,
        code: 'areas.create',
        name: 'Stored definition',
      };
      permissionRepository.findAndCount
        .mockResolvedValueOnce([[ungranted], 1])
        .mockResolvedValueOnce([[], 1]);

      expect(await service.findPaginated(1, 1, 'AREAS.CREATE')).toEqual({
        items: [ungranted],
        total: 1,
        page: 1,
        limit: 1,
        totalPages: 1,
      });
      expect(await service.findPaginated(2, 1, 'AREAS.CREATE')).toEqual({
        items: [],
        total: 1,
        page: 2,
        limit: 1,
        totalPages: 1,
      });
      const where = [
        { code: ILike('%AREAS.CREATE%') },
        { name: ILike('%AREAS.CREATE%') },
      ];
      expect(permissionRepository.findAndCount.mock.calls).toEqual([
        [{ where, order: { id: 'ASC' }, skip: 0, take: 1 }],
        [{ where, order: { id: 'ASC' }, skip: 1, take: 1 }],
      ]);
    });

    it.each([
      [0, 20],
      [-1, 20],
      [1.5, 20],
      [1, 0],
      [1, -10],
      [1, 101],
      [1, 2.5],
      [Infinity, 20],
      [Number.MAX_SAFE_INTEGER + 1, 1],
      [Number.MAX_SAFE_INTEGER, 100],
    ])(
      'should reject invalid pagination: page=%s limit=%s',
      async (page, limit) => {
        await expect(service.findPaginated(page, limit)).rejects.toMatchObject({
          code: 'INVALID_PAGINATION',
        });

        expect(permissionRepository.findAndCount).not.toHaveBeenCalled();
      },
    );
  });
});
