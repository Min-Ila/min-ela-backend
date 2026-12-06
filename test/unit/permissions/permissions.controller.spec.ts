import { Test, TestingModule } from '@nestjs/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { PermissionsController } from '../../../project/src/permissions/permissions.controller.js';
import { PermissionsService } from '../../../project/src/permissions/permissions.service.js';
import { PermissionQueryDto } from '../../../project/src/permissions/dto/permission-query.dto.js';

describe('PermissionsController', () => {
  let controller: PermissionsController;

  const permissionsService = {
    findPaginated: vi.fn(),
  };

  const mockPermission = {
    id: 10,
    code: 'orders.read',
    name: 'عرض الطلبات',
  };

  const mockResult = {
    items: [mockPermission],
    total: 1,
    page: 1,
    limit: 20,
    totalPages: 1,
  };

  beforeEach(async () => {
    vi.resetAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [PermissionsController],
      providers: [
        {
          provide: PermissionsService,
          useValue: permissionsService,
        },
      ],
    }).compile();

    controller = module.get(PermissionsController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  // ==========================================
  // GET /admin/permissions
  // ==========================================

  describe('findAll', () => {
    it('should return paginated permissions', async () => {
      permissionsService.findPaginated.mockResolvedValue(mockResult);

      const query = new PermissionQueryDto();

      expect(await controller.findAll(query)).toEqual(mockResult);

      expect(permissionsService.findPaginated).toHaveBeenCalledWith(
        1,
        20,
        undefined,
      );
    });

    it('should forward custom pagination parameters', async () => {
      const query: PermissionQueryDto = {
        page: 2,
        limit: 10,
      };

      const result = {
        items: [mockPermission],
        total: 30,
        page: 2,
        limit: 10,
        totalPages: 3,
      };

      permissionsService.findPaginated.mockResolvedValue(result);

      expect(await controller.findAll(query)).toEqual(result);

      expect(permissionsService.findPaginated).toHaveBeenCalledWith(
        2,
        10,
        undefined,
      );
    });

    it('should forward the search parameter', async () => {
      const query: PermissionQueryDto = {
        page: 1,
        limit: 20,
        search: 'orders',
      };

      permissionsService.findPaginated.mockResolvedValue(mockResult);

      await controller.findAll(query);

      expect(permissionsService.findPaginated).toHaveBeenCalledWith(
        1,
        20,
        'orders',
      );
    });

    it('should return empty paginated results', async () => {
      const result = {
        items: [],
        total: 0,
        page: 1,
        limit: 20,
        totalPages: 0,
      };

      permissionsService.findPaginated.mockResolvedValue(result);

      expect(await controller.findAll(new PermissionQueryDto())).toEqual(
        result,
      );
    });

    it('should exclude internal entity properties', async () => {
      permissionsService.findPaginated.mockResolvedValue({
        ...mockResult,
        items: [
          {
            ...mockPermission,
            internalField: 'private',
          },
        ],
        internalMetadata: 'private',
      });

      expect(await controller.findAll(new PermissionQueryDto())).toEqual(
        mockResult,
      );
    });

    it('should propagate service errors', async () => {
      const error = new Error('Database error');

      permissionsService.findPaginated.mockRejectedValue(error);

      await expect(controller.findAll(new PermissionQueryDto())).rejects.toBe(
        error,
      );
    });
  });
});
