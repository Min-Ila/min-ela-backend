import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { QueryFailedError, Raw, Repository, type EntityManager } from 'typeorm';

import { type AuditRequest, userAuditContext } from '../audit/audit-event.js';
import { AuditService } from '../audit/audit.service.js';
import type { AccessContext } from '../auth/auth-request.interface.js';
import { BusinessException } from '../common/exceptions/business.exception.js';
import type { ProfileNames } from './dto/account.dto.js';
import { UserStatus } from './user-status.enum.js';
import { UserEntity } from './user.entity.js';

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(UserEntity)
    private readonly userRepository: Repository<UserEntity>,
    private readonly audit: AuditService,
  ) {}

  // ==========================================
  // Find by Internal ID
  // ==========================================

  async findById(id: string): Promise<UserEntity | null> {
    if (!this.isValidUserId(id)) {
      return null;
    }

    return this.userRepository.findOne({
      where: { id },
      relations: { role: true },
    });
  }

  // ==========================================
  // Find by Auth0 Identity
  // ==========================================

  async findByAuth0Id(
    auth0Id: string,
    manager?: EntityManager,
    lock: 'pessimistic_read' | 'pessimistic_write' = 'pessimistic_write',
  ): Promise<UserEntity | null> {
    if (!this.isValidAuth0Id(auth0Id)) {
      return null;
    }

    if (manager) {
      return manager
        .createQueryBuilder(UserEntity, 'account')
        .innerJoinAndSelect('account.role', 'role')
        .where({ auth0Id })
        .setLock(lock, undefined, ['account'])
        .getOne();
    }
    return this.userRepository.findOne({
      where: { auth0Id },
      relations: { role: true },
    });
  }

  // ==========================================
  // Find by Email
  // ==========================================

  async findByEmail(email: string): Promise<UserEntity | null> {
    if (typeof email !== 'string') {
      return null;
    }

    const normalizedEmail = email.trim().toLowerCase();

    if (normalizedEmail.length === 0 || normalizedEmail.length > 254) {
      return null;
    }

    return this.userRepository.findOne({
      where: {
        email: Raw((alias) => `LOWER(${alias}) = LOWER(:email)`, {
          email: normalizedEmail,
        }),
      },
      relations: { role: true },
    });
  }

  async findContactAccount(auth0Id: string, manager?: EntityManager) {
    const query = (manager?.getRepository(UserEntity) ?? this.userRepository)
      .createQueryBuilder('account')
      .innerJoinAndSelect('account.role', 'role')
      .addSelect('account.xmin::text', 'account_revision')
      .where({ auth0Id });
    if (manager) query.setLock('pessimistic_write', undefined, ['account']);
    const result = await query.getRawAndEntities<{
      account_revision: string;
    }>();
    const [user] = result.entities;
    const [raw] = result.raw;
    return user && raw ? { user, revision: raw.account_revision } : null;
  }

  async updateContact(
    manager: EntityManager,
    userId: string,
    field: 'email' | 'phone',
    value: string,
  ): Promise<void> {
    try {
      const updated = await manager.update(
        UserEntity,
        { id: userId },
        {
          [field]: value,
        },
      );
      if (updated.affected !== 1) throw new Error('Contact update failed');
    } catch (error) {
      if (error instanceof QueryFailedError) {
        const { code, constraint } = error.driverError as {
          code?: string;
          constraint?: string;
        };
        if (
          code === '23505' &&
          constraint ===
            (field === 'email'
              ? 'UQ_users_email_lower'
              : 'UQ_a000cca60bcf04454e727699490')
        ) {
          throw new BusinessException(
            'CONTACT_CONFLICT',
            'These contact details are unavailable',
            HttpStatus.CONFLICT,
          );
        }
      }
      throw error;
    }
  }

  // ==========================================
  // Find by Phone
  // ==========================================

  async findByPhone(phone: string): Promise<UserEntity | null> {
    if (!this.isValidPhone(phone)) {
      return null;
    }

    return this.userRepository.findOne({
      where: { phone },
      relations: { role: true },
    });
  }

  // ==========================================
  // Get User or Throw
  // ==========================================

  async getByIdOrThrow(id: string): Promise<UserEntity> {
    const user = await this.findById(id);

    if (!user) {
      throw new BusinessException(
        'USER_NOT_FOUND',
        'User was not found',
        HttpStatus.NOT_FOUND,
      );
    }

    return user;
  }

  async createAccount(
    manager: EntityManager,
    input: ProfileNames &
      Pick<UserEntity, 'auth0Id' | 'email' | 'phone' | 'role'>,
  ): Promise<UserEntity> {
    const { role, ...fields } = input;
    const repository = manager.getRepository(UserEntity);
    const user = repository.create({
      ...fields,
      roleId: role.id,
      status: UserStatus.ACTIVE,
    });
    try {
      await repository.insert(user);
    } catch (error) {
      if (error instanceof QueryFailedError) {
        const { code, constraint } = error.driverError as {
          code?: string;
          constraint?: string;
        };
        if (
          code === '23505' &&
          typeof constraint === 'string' &&
          [
            'UQ_2356e187b2a6e1490e4f06f7508', // auth0_id
            'UQ_a000cca60bcf04454e727699490', // phone
            'UQ_users_email_lower',
          ].includes(constraint)
        ) {
          throw new BusinessException(
            'REGISTRATION_CONFLICT',
            'An account cannot be registered with these details',
            HttpStatus.CONFLICT,
          );
        }
      }
      throw error;
    }
    user.role = role;
    return user;
  }

  async updateOwnProfile(
    access: AccessContext,
    input: Partial<ProfileNames>,
    request: AuditRequest,
    revalidate?: (manager: EntityManager) => Promise<void>,
  ): Promise<UserEntity> {
    return this.userRepository.manager.transaction(async (manager) => {
      const target = {
        id: access.userId,
        auth0Id: access.auth0Id,
        roleId: access.roleId,
        status: UserStatus.ACTIVE,
      };
      const user = await manager
        .createQueryBuilder(UserEntity, 'account')
        .innerJoinAndSelect('account.role', 'role')
        .where(target)
        .setLock('pessimistic_write', undefined, ['account'])
        .getOne();
      if (!user)
        throw new BusinessException(
          'FORBIDDEN',
          'Access denied',
          HttpStatus.FORBIDDEN,
        );

      await revalidate?.(manager);
      const changes: Partial<ProfileNames> = {};
      if (input.firstName !== undefined && input.firstName !== user.firstName)
        changes.firstName = input.firstName;
      if (input.lastName !== undefined && input.lastName !== user.lastName)
        changes.lastName = input.lastName;

      const changedFields = (['firstName', 'lastName'] as const).filter(
        (field) => changes[field] !== undefined,
      );
      if (changedFields.length === 0) return user;

      const updated = await manager.update(UserEntity, target, changes);
      if (updated.affected !== 1) throw new Error('Profile update failed');
      await this.audit.append(manager, {
        ...userAuditContext(user.id, request),
        eventCategory: 'BUSINESS',
        action: 'USER_PROFILE_UPDATED',
        entityType: 'user',
        entityId: user.id,
        afterValue: { changedFields },
      });
      return Object.assign(user, changes);
    });
  }

  // ==========================================
  // Private Validation Helpers
  // ==========================================

  private isValidUserId(id: string): boolean {
    return (
      typeof id === 'string' &&
      id.length === 36 &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
    );
  }

  private isValidAuth0Id(auth0Id: string): boolean {
    return (
      typeof auth0Id === 'string' &&
      auth0Id.length > 0 &&
      auth0Id.length <= 255 &&
      auth0Id === auth0Id.trim()
    );
  }

  private isValidPhone(phone: string): boolean {
    return (
      typeof phone === 'string' &&
      phone === phone.trim() &&
      /^[+][1-9][0-9]{1,14}$/.test(phone)
    );
  }
}
