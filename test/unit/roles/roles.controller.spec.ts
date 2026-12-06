import { Test, TestingModule } from '@nestjs/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { RolesController } from '../../../project/src/roles/roles.controller.js';
import { RolesService } from '../../../project/src/roles/roles.service.js';
import { RoleCode } from '../../../project/src/roles/role-code.enum.js';
import { PermissionScope } from '../../../project/src/roles/permission-scope.enum.js';

describe('RolesController', () => {
  let controller: RolesController;

  const rolesService = {
    findAll: vi.fn(),
    getRoleWithPermissions: vi.fn(),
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
      const roles = [
        { id: 1, code: RoleCode.ADMIN, name: 'Stored Admin' },
        mockRole,
        { id: 10, code: RoleCode.OPERATIONS, name: 'Stored Operations' },
        { id: 12, code: RoleCode.INVENTORY, name: 'Stored Inventory' },
        { id: 20, code: RoleCode.FIELD_TEAM_LEADER, name: 'Stored Leader' },
      ];
      rolesService.findAll.mockResolvedValue(
        roles.map((role) => ({ ...role, users: [{ id: 'private' }] })),
      );

      expect(await controller.findAll()).toEqual(roles);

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
      rolesService.getRoleWithPermissions.mockResolvedValue({
        role: mockRole,
        permissions: [mockPermission],
      });

      expect(await controller.getRolePermissions(2)).toEqual({
        role: mockRole,
        permissions: [mockPermission],
      });

      expect(
        rolesService.getRoleWithPermissions,
      ).toHaveBeenCalledExactlyOnceWith(2);
    });

    it('should return a role without permissions', async () => {
      rolesService.getRoleWithPermissions.mockResolvedValue({
        role: mockRole,
        permissions: [],
      });

      expect(await controller.getRolePermissions(2)).toEqual({
        role: mockRole,
        permissions: [],
      });
    });

    it('should exclude internal response properties', async () => {
      rolesService.getRoleWithPermissions.mockResolvedValue({
        role: { ...mockRole, internalField: 'private' },
        permissions: [
          { ...mockPermission, roleId: 2, internalField: 'private' },
        ],
      });

      expect(await controller.getRolePermissions(2)).toEqual({
        role: mockRole,
        permissions: [mockPermission],
      });
    });

    it('should stop when the role does not exist', async () => {
      const error = new Error('Role was not found');

      rolesService.getRoleWithPermissions.mockRejectedValue(error);

      await expect(controller.getRolePermissions(999)).rejects.toBe(error);

      expect(
        rolesService.getRoleWithPermissions,
      ).toHaveBeenCalledExactlyOnceWith(999);
    });

    it('should propagate permission service errors', async () => {
      const error = new Error('Database error');

      rolesService.getRoleWithPermissions.mockRejectedValue(error);

      await expect(controller.getRolePermissions(2)).rejects.toBe(error);
    });
  });
});
