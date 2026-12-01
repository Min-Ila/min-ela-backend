import { Test, TestingModule } from '@nestjs/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { RolesController } from './roles.controller.js';
import { RolesService } from './roles.service.js';
import { RoleCode } from './role-code.enum.js';
import { PermissionScope } from './permission-scope.enum.js';

describe('RolesController', () => {
  let controller: RolesController;

  const rolesService = {
    findAll: vi.fn(),
    getByIdOrThrow: vi.fn(),
    getRolePermissions: vi.fn(),
  };

  const mockRole = {
    id: 2,
    code: RoleCode.CUSTOMER,
    name: 'العميل',
  };

  const mockPermission = {
    permissionId: 10,
    code: 'orders.read',
    name: 'عرض الطلبات',
    scope: PermissionScope.OWN,
  };

  beforeEach(async () => {
    vi.resetAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [RolesController],
      providers: [
        {
          provide: RolesService,
          useValue: rolesService,
        },
      ],
    }).compile();

    controller = module.get(RolesController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  // ==========================================
  // GET /admin/roles
  // ==========================================

  describe('findAll', () => {
    it('should return all roles', async () => {
      rolesService.findAll.mockResolvedValue([mockRole]);

      expect(await controller.findAll()).toEqual([mockRole]);

      expect(rolesService.findAll).toHaveBeenCalledTimes(1);
    });

    it('should return an empty array', async () => {
      rolesService.findAll.mockResolvedValue([]);

      expect(await controller.findAll()).toEqual([]);
    });

    it('should exclude internal entity properties', async () => {
      rolesService.findAll.mockResolvedValue([
        {
          ...mockRole,
          internalField: 'private',
        },
      ]);

      expect(await controller.findAll()).toEqual([mockRole]);
    });

    it('should propagate service errors', async () => {
      const error = new Error('Database error');

      rolesService.findAll.mockRejectedValue(error);

      await expect(controller.findAll()).rejects.toBe(error);
    });
  });

  // ==========================================
  // GET /admin/roles/:roleId/permissions
  // ==========================================

  describe('getRolePermissions', () => {
    it('should return role and its permissions', async () => {
      rolesService.getByIdOrThrow.mockResolvedValue(mockRole);

      rolesService.getRolePermissions.mockResolvedValue([mockPermission]);

      expect(await controller.getRolePermissions(2)).toEqual({
        role: mockRole,
        permissions: [mockPermission],
      });

      expect(rolesService.getByIdOrThrow).toHaveBeenCalledWith(2);

      expect(rolesService.getRolePermissions).toHaveBeenCalledWith(2);
    });

    it('should return a role without permissions', async () => {
      rolesService.getByIdOrThrow.mockResolvedValue(mockRole);

      rolesService.getRolePermissions.mockResolvedValue([]);

      expect(await controller.getRolePermissions(2)).toEqual({
        role: mockRole,
        permissions: [],
      });
    });

    it('should exclude internal response properties', async () => {
      rolesService.getByIdOrThrow.mockResolvedValue({
        ...mockRole,
        internalField: 'private',
      });

      rolesService.getRolePermissions.mockResolvedValue([
        {
          ...mockPermission,
          roleId: 2,
          internalField: 'private',
        },
      ]);

      expect(await controller.getRolePermissions(2)).toEqual({
        role: mockRole,
        permissions: [mockPermission],
      });
    });

    it('should stop when the role does not exist', async () => {
      const error = new Error('Role was not found');

      rolesService.getByIdOrThrow.mockRejectedValue(error);

      await expect(controller.getRolePermissions(999)).rejects.toBe(error);

      expect(rolesService.getRolePermissions).not.toHaveBeenCalled();
    });

    it('should propagate permission service errors', async () => {
      const error = new Error('Database error');

      rolesService.getByIdOrThrow.mockResolvedValue(mockRole);

      rolesService.getRolePermissions.mockRejectedValue(error);

      await expect(controller.getRolePermissions(2)).rejects.toBe(error);
    });
  });
});
