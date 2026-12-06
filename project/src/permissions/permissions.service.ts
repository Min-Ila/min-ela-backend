import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ILike, Repository } from 'typeorm';

import { BusinessException } from '../common/exceptions/business.exception.js';
import { PermissionEntity } from './permission.entity.js';

@Injectable()
export class PermissionsService {
  constructor(
    @InjectRepository(PermissionEntity)
    private readonly permissionRepository: Repository<PermissionEntity>,
  ) {}

  async findAll(): Promise<PermissionEntity[]> {
    return this.permissionRepository.find({
      order: { id: 'ASC' },
    });
  }

  async findById(id: number): Promise<PermissionEntity | null> {
    if (!this.isValidPermissionId(id)) {
      return null;
    }

    return this.permissionRepository.findOneBy({ id });
  }

  async findByCode(code: string): Promise<PermissionEntity | null> {
    if (!this.isValidPermissionCode(code)) {
      return null;
    }

    return this.permissionRepository.findOneBy({ code });
  }

  async getByIdOrThrow(id: number): Promise<PermissionEntity> {
    const permission = await this.findById(id);

    if (!permission) {
      throw new BusinessException(
        'PERMISSION_NOT_FOUND',
        'Permission was not found',
        HttpStatus.NOT_FOUND,
      );
    }

    return permission;
  }

  async getByCodeOrThrow(code: string): Promise<PermissionEntity> {
    const permission = await this.findByCode(code);

    if (!permission) {
      throw new BusinessException(
        'PERMISSION_NOT_FOUND',
        'Permission was not found',
        HttpStatus.NOT_FOUND,
      );
    }

    return permission;
  }

  async findPaginated(
    page = 1,
    limit = 20,
    search?: string,
  ): Promise<{
    items: PermissionEntity[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  }> {
    if (
      !Number.isSafeInteger(page) ||
      page < 1 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100 ||
      !Number.isSafeInteger((page - 1) * limit)
    ) {
      throw new BusinessException(
        'INVALID_PAGINATION',
        'Invalid pagination parameters',
        HttpStatus.BAD_REQUEST,
      );
    }

    const keyword = search?.trim();

    const pattern = keyword
      ? `%${keyword.replace(/[\\%_]/g, '\\$&')}%`
      : undefined;

    const [items, total] = await this.permissionRepository.findAndCount({
      where: pattern
        ? [{ code: ILike(pattern) }, { name: ILike(pattern) }]
        : undefined,

      order: { id: 'ASC' },
      skip: (page - 1) * limit,
      take: limit,
    });

    return {
      items,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  private isValidPermissionId(id: number): boolean {
    return Number.isInteger(id) && id > 0 && id <= 2147483647;
  }

  private isValidPermissionCode(code: string): boolean {
    return (
      typeof code === 'string' &&
      code.length <= 100 &&
      /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(code)
    );
  }
}
