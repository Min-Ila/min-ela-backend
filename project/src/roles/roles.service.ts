import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository, type EntityManager } from 'typeorm';

import { BusinessException } from '../common/exceptions/business.exception.js';

import { RoleEntity } from './role.entity.js';
import { RolePermissionEntity } from './role-permission.entity.js';

import { RoleCode } from './role-code.enum.js';
import { PermissionScope } from './permission-scope.enum.js';

import type { PermissionGrant } from './permission-grant.interface.js';

@Injectable()
export class RolesService {
  constructor(
    @InjectRepository(RoleEntity)
    private readonly roleRepository: Repository<RoleEntity>,

    @InjectRepository(RolePermissionEntity)
    private readonly rolePermissionRepository: Repository<RolePermissionEntity>,
  ) {}

  // ==========================================
  // Role Management
  // ==========================================

  async findAll(): Promise<RoleEntity[]> {
    return this.roleRepository.find({
      where: { code: In(Object.values(RoleCode)) },
      order: {
        id: 'ASC',
      },
    });
  }

  async findById(id: number): Promise<RoleEntity | null> {
    if (!this.isValidRoleId(id)) {
      return null;
    }

    return this.roleRepository.findOneBy({ id });
  }

  async findByCode(
    code: RoleCode,
    manager?: EntityManager,
  ): Promise<RoleEntity | null> {
    if (!Object.values(RoleCode).includes(code)) {
      return null;
    }

    return (
      manager?.getRepository(RoleEntity) ?? this.roleRepository
    ).findOneBy({ code });
  }

  async getByIdOrThrow(id: number): Promise<RoleEntity> {
    const role = await this.findById(id);

    if (!role || !Object.values(RoleCode).includes(role.code)) {
      throw new BusinessException(
        'ROLE_NOT_FOUND',
        'Role was not found',
        HttpStatus.NOT_FOUND,
      );
    }

    return role;
  }

  async getByCodeOrThrow(
    code: RoleCode,
    manager?: EntityManager,
  ): Promise<RoleEntity> {
    const role = await this.findByCode(code, manager);

    if (!role) {
      throw new BusinessException(
        'ROLE_NOT_FOUND',
        'Role was not found',
        HttpStatus.NOT_FOUND,
      );
    }

    return role;
  }

  // ==========================================
  // Role Permissions
  // ==========================================

  async getRolePermissions(roleId: number): Promise<PermissionGrant[]> {
    return (await this.getRoleWithPermissions(roleId)).permissions;
  }

  async getRoleWithPermissions(roleId: number) {
    const role = await this.getByIdOrThrow(roleId);
    const grants = await this.rolePermissionRepository.find({
      where: { roleId },
      relations: {
        permission: true,
      },
      order: {
        permissionId: 'ASC',
      },
    });

    return {
      role,
      permissions: grants.map((grant) => ({
        permissionId: grant.permissionId,
        code: grant.permission.code,
        name: grant.permission.name,
        scope: grant.scope,
      })),
    };
  }

  async getPermissionScope(
    roleId: number,
    permissionCode: string,
    manager?: EntityManager,
  ): Promise<PermissionScope | null> {
    if (
      !this.isValidRoleId(roleId) ||
      !this.isValidPermissionCode(permissionCode)
    ) {
      return null;
    }

    const repository =
      manager?.getRepository(RolePermissionEntity) ??
      this.rolePermissionRepository;
    const grant = await repository.findOne({
      where: {
        roleId,
        permission: {
          code: permissionCode,
        },
      },
    });

    if (!grant || !this.isSupportedScope(grant.scope)) {
      return null;
    }

    return grant.scope;
  }

  async lockPermissionScope(
    manager: EntityManager,
    roleId: number,
    permissionCode: string,
  ): Promise<PermissionScope | null> {
    if (
      !this.isValidRoleId(roleId) ||
      !this.isValidPermissionCode(permissionCode)
    ) {
      return null;
    }

    const grant = await manager
      .getRepository(RolePermissionEntity)
      .createQueryBuilder('role_grant')
      .select('role_grant.scope')
      .innerJoin('role_grant.permission', 'permission')
      .where(
        'role_grant.roleId = :roleId AND permission.code = :permissionCode',
        {
          roleId,
          permissionCode,
        },
      )
      .setLock('pessimistic_read', undefined, ['role_grant', 'permission'])
      .getOne();

    return grant && this.isSupportedScope(grant.scope) ? grant.scope : null;
  }

  // ==========================================
  // Authorization
  // ==========================================

  async hasPermission(
    roleId: number,
    permissionCode: string,
  ): Promise<boolean> {
    const scope = await this.getPermissionScope(roleId, permissionCode);

    return scope !== null;
  }

  async hasAllPermissions(
    roleId: number,
    permissionCodes: readonly string[],
  ): Promise<boolean> {
    if (
      !this.isValidRoleId(roleId) ||
      permissionCodes.length === 0 ||
      !permissionCodes.every((code) => this.isValidPermissionCode(code))
    ) {
      return false;
    }

    const uniqueCodes = [...new Set(permissionCodes)];

    const grants = await this.findPermissionGrants(roleId, uniqueCodes);

    const grantedCodes = new Set(grants.map((grant) => grant.permission.code));

    return uniqueCodes.every((code) => grantedCodes.has(code));
  }

  async hasAnyPermission(
    roleId: number,
    permissionCodes: readonly string[],
  ): Promise<boolean> {
    if (
      !this.isValidRoleId(roleId) ||
      permissionCodes.length === 0 ||
      !permissionCodes.every((code) => this.isValidPermissionCode(code))
    ) {
      return false;
    }

    const grants = await this.findPermissionGrants(roleId, [
      ...new Set(permissionCodes),
    ]);

    return grants.length > 0;
  }

  // ==========================================
  // Private Helpers
  // ==========================================

  private async findPermissionGrants(
    roleId: number,
    permissionCodes: string[],
  ): Promise<RolePermissionEntity[]> {
    const grants = await this.rolePermissionRepository.find({
      where: {
        roleId,
        permission: {
          code: In(permissionCodes),
        },
      },
      relations: {
        permission: true,
      },
    });

    return grants.filter((grant) => this.isSupportedScope(grant.scope));
  }

  private isValidRoleId(id: number): boolean {
    return Number.isInteger(id) && id > 0 && id <= 2147483647;
  }

  private isValidPermissionCode(code: string): boolean {
    return (
      typeof code === 'string' &&
      code.length <= 100 &&
      /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(code)
    );
  }

  private isSupportedScope(scope: PermissionScope): boolean {
    return (
      scope === PermissionScope.ALL ||
      scope === PermissionScope.OWN ||
      scope === PermissionScope.WAREHOUSE ||
      scope === PermissionScope.ASSIGNED
    );
  }
}
