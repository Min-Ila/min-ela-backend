import { Test, TestingModule } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { In } from 'typeorm';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { RolesService } from '../../../project/src/roles/roles.service.js';
import { RoleEntity } from '../../../project/src/roles/role.entity.js';
import { RolePermissionEntity } from '../../../project/src/roles/role-permission.entity.js';
import { RoleCode } from '../../../project/src/roles/role-code.enum.js';
import { PermissionScope } from '../../../project/src/roles/permission-scope.enum.js';

describe('RolesService', () => {
  let service: RolesService;

  const roleRepository = {
    find: vi.fn(),
    findOneBy: vi.fn(),
  };

  const rolePermissionRepository = {
    find: vi.fn(),
    findOne: vi.fn(),
  };

  const mockRole = {
    id: 1,
    code: RoleCode.ADMIN,
    name: 'مدير النظام',
  };

  const mockGrant = {
    roleId: 1,
    permissionId: 10,
    scope: PermissionScope.ALL,
    permission: {
      id: 10,
      code: 'users.read',
      name: 'عرض المستخدمين',
    },
  };

  beforeEach(async () => {
    vi.resetAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        RolesService,
        {
          provide: getRepositoryToken(RoleEntity),
          useValue: roleRepository,
        },
        {
          provide: getRepositoryToken(RolePermissionEntity),
          useValue: rolePermissionRepository,
        },
      ],
    }).compile();

    service = module.get<RolesService>(RolesService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  // ==========================================
  // Role Management
  // ==========================================

  describe('findAll', () => {
    it('should select only the five fixed persisted roles ordered by id', async () => {
      roleRepository.find.mockResolvedValue([mockRole]);

      expect(await service.findAll()).toEqual([mockRole]);

      expect(roleRepository.find).toHaveBeenCalledWith({
        where: {
          code: In([
            RoleCode.ADMIN,
            RoleCode.CUSTOMER,
            RoleCode.OPERATIONS,
            RoleCode.INVENTORY,
            RoleCode.FIELD_TEAM_LEADER,
          ]),
        },
        order: { id: 'ASC' },
      });
    });
  });

  describe('findById', () => {
    it('should find a role by id', async () => {
      roleRepository.findOneBy.mockResolvedValue(mockRole);

      expect(await service.findById(1)).toEqual(mockRole);

      expect(roleRepository.findOneBy).toHaveBeenCalledWith({ id: 1 });
    });

    it('should return null when role does not exist', async () => {
      roleRepository.findOneBy.mockResolvedValue(null);

      expect(await service.findById(999)).toBeNull();
    });

    it.each([0, -1, 1.5, NaN, 2147483648])(
      'should reject invalid role id: %s',
      async (id) => {
        expect(await service.findById(id)).toBeNull();

        expect(roleRepository.findOneBy).not.toHaveBeenCalled();
      },
    );
  });

  describe('findByCode', () => {
    it('should find a role by code', async () => {
      roleRepository.findOneBy.mockResolvedValue(mockRole);

      expect(await service.findByCode(RoleCode.ADMIN)).toEqual(mockRole);
    });

    it('should reject an invalid role code', async () => {
      expect(await service.findByCode('INVALID' as RoleCode)).toBeNull();

      expect(roleRepository.findOneBy).not.toHaveBeenCalled();
    });
  });

  describe('getByIdOrThrow', () => {
    it('should return the existing role', async () => {
      roleRepository.findOneBy.mockResolvedValue(mockRole);

      expect(await service.getByIdOrThrow(1)).toEqual(mockRole);
    });

    it('should throw when role does not exist', async () => {
      roleRepository.findOneBy.mockResolvedValue(null);

      await expect(service.getByIdOrThrow(999)).rejects.toMatchObject({
        code: 'ROLE_NOT_FOUND',
      });
    });
  });

  describe('getByCodeOrThrow', () => {
    it('should return the existing role', async () => {
      roleRepository.findOneBy.mockResolvedValue(mockRole);

      expect(await service.getByCodeOrThrow(RoleCode.ADMIN)).toEqual(mockRole);
    });

    it('should throw when role does not exist', async () => {
      roleRepository.findOneBy.mockResolvedValue(null);

      await expect(
        service.getByCodeOrThrow(RoleCode.ADMIN),
      ).rejects.toMatchObject({
        code: 'ROLE_NOT_FOUND',
      });
    });
  });

  // ==========================================
  // Role Permissions
  // ==========================================

  describe('getRolePermissions', () => {
    it('should return permission grants', async () => {
      roleRepository.findOneBy.mockResolvedValue(mockRole);

      rolePermissionRepository.find.mockResolvedValue([mockGrant]);

      expect(await service.getRolePermissions(1)).toEqual([
        {
          permissionId: 10,
          code: 'users.read',
          name: 'عرض المستخدمين',
          scope: PermissionScope.ALL,
        },
      ]);
    });

    it('should return an empty array for a role without grants', async () => {
      roleRepository.findOneBy.mockResolvedValue(mockRole);
      rolePermissionRepository.find.mockResolvedValue([]);

      expect(await service.getRolePermissions(1)).toEqual([]);
    });

    it('should throw when role does not exist', async () => {
      roleRepository.findOneBy.mockResolvedValue(null);

      await expect(service.getRolePermissions(999)).rejects.toMatchObject({
        code: 'ROLE_NOT_FOUND',
      });
      expect(rolePermissionRepository.find).not.toHaveBeenCalled();
    });

    it('treats persisted role code drift as absent before reading grants', async () => {
      roleRepository.findOneBy.mockResolvedValue({
        ...mockRole,
        code: 'DRIFT',
      });

      await expect(service.getRoleWithPermissions(1)).rejects.toMatchObject({
        code: 'ROLE_NOT_FOUND',
        status: 404,
      });
      expect(rolePermissionRepository.find).not.toHaveBeenCalled();
    });

    it('reads only stored grants by permission ID and projects their exact scopes', async () => {
      const secondGrant = {
        ...mockGrant,
        permissionId: 20,
        permission: {
          id: 20,
          code: 'tasks.preparation.complete',
          name: 'Stored name',
        },
        scope: PermissionScope.WAREHOUSE,
      };
      roleRepository.findOneBy.mockResolvedValue(mockRole);
      rolePermissionRepository.find.mockResolvedValue([mockGrant, secondGrant]);

      expect(await service.getRoleWithPermissions(1)).toEqual({
        role: mockRole,
        permissions: [
          {
            permissionId: 10,
            code: 'users.read',
            name: mockGrant.permission.name,
            scope: PermissionScope.ALL,
          },
          {
            permissionId: 20,
            code: 'tasks.preparation.complete',
            name: 'Stored name',
            scope: PermissionScope.WAREHOUSE,
          },
        ],
      });
      expect(roleRepository.findOneBy).toHaveBeenCalledExactlyOnceWith({
        id: 1,
      });
      expect(rolePermissionRepository.find).toHaveBeenCalledExactlyOnceWith({
        where: { roleId: 1 },
        relations: { permission: true },
        order: { permissionId: 'ASC' },
      });
    });
  });

  describe('getPermissionScope', () => {
    it.each([
      PermissionScope.ALL,
      PermissionScope.OWN,
      PermissionScope.WAREHOUSE,
      PermissionScope.ASSIGNED,
    ])('should return supported scope: %s', async (scope) => {
      rolePermissionRepository.findOne.mockResolvedValue({
        ...mockGrant,
        scope,
      });

      expect(await service.getPermissionScope(1, 'users.read')).toBe(scope);
    });

    it('should return null when permission is not granted', async () => {
      rolePermissionRepository.findOne.mockResolvedValue(null);

      expect(await service.getPermissionScope(1, 'users.read')).toBeNull();
    });

    it('should reject unsupported TEAM scope', async () => {
      rolePermissionRepository.findOne.mockResolvedValue({
        ...mockGrant,
        scope: PermissionScope.TEAM,
      });

      expect(await service.getPermissionScope(1, 'users.read')).toBeNull();
    });

    it.each(['', '*', 'users.*', 'USERS.READ', 'invalid'])(
      'should reject invalid permission code: %s',
      async (code) => {
        expect(await service.getPermissionScope(1, code)).toBeNull();

        expect(rolePermissionRepository.findOne).not.toHaveBeenCalled();
      },
    );
  });

  // ==========================================
  // Authorization
  // ==========================================

  describe('hasPermission', () => {
    it('should return true when permission is granted', async () => {
      rolePermissionRepository.findOne.mockResolvedValue(mockGrant);

      expect(await service.hasPermission(1, 'users.read')).toBe(true);
    });

    it('should return false when permission is not granted', async () => {
      rolePermissionRepository.findOne.mockResolvedValue(null);

      expect(await service.hasPermission(1, 'users.read')).toBe(false);
    });
  });

  describe('hasAllPermissions', () => {
    it('should return true when all permissions are granted', async () => {
      rolePermissionRepository.find.mockResolvedValue([
        mockGrant,
        {
          ...mockGrant,
          permissionId: 11,
          permission: {
            id: 11,
            code: 'roles.read',
            name: 'عرض الأدوار',
          },
        },
      ]);

      expect(
        await service.hasAllPermissions(1, ['users.read', 'roles.read']),
      ).toBe(true);
    });

    it('should return false when a permission is missing', async () => {
      rolePermissionRepository.find.mockResolvedValue([mockGrant]);

      expect(
        await service.hasAllPermissions(1, ['users.read', 'roles.read']),
      ).toBe(false);
    });

    it('should handle duplicate permission codes', async () => {
      rolePermissionRepository.find.mockResolvedValue([mockGrant]);

      expect(
        await service.hasAllPermissions(1, ['users.read', 'users.read']),
      ).toBe(true);
    });

    it('should reject an empty permission list', async () => {
      expect(await service.hasAllPermissions(1, [])).toBe(false);

      expect(rolePermissionRepository.find).not.toHaveBeenCalled();
    });

    it('should reject unsupported TEAM scope', async () => {
      rolePermissionRepository.find.mockResolvedValue([
        {
          ...mockGrant,
          scope: PermissionScope.TEAM,
        },
      ]);

      expect(await service.hasAllPermissions(1, ['users.read'])).toBe(false);
    });
  });

  describe('hasAnyPermission', () => {
    it('should return true when one permission is granted', async () => {
      rolePermissionRepository.find.mockResolvedValue([mockGrant]);

      expect(
        await service.hasAnyPermission(1, ['users.read', 'roles.read']),
      ).toBe(true);
    });

    it('should return false when no permissions are granted', async () => {
      rolePermissionRepository.find.mockResolvedValue([]);

      expect(
        await service.hasAnyPermission(1, ['users.read', 'roles.read']),
      ).toBe(false);
    });

    it('should reject an empty permission list', async () => {
      expect(await service.hasAnyPermission(1, [])).toBe(false);
    });

    it('should reject unsupported TEAM scope', async () => {
      rolePermissionRepository.find.mockResolvedValue([
        {
          ...mockGrant,
          scope: PermissionScope.TEAM,
        },
      ]);

      expect(await service.hasAnyPermission(1, ['users.read'])).toBe(false);
    });
  });
});
