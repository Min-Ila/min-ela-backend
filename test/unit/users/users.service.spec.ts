import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  FindOperator,
  type FindOneOptions,
  type FindOptionsWhere,
  type Repository,
} from 'typeorm';

import { BusinessException } from '../../../src/common/exceptions/business.exception.js';
import { RoleCode } from '../../../src/roles/role-code.enum.js';
import { UserEntity } from '../../../src/users/user.entity.js';
import { UserStatus } from '../../../src/users/user-status.enum.js';
import { UsersService } from '../../../src/users/users.service.js';
import { AuditService } from '../../../src/audit/audit.service.js';

describe('UsersService', () => {
  let service: UsersService;

  const findOne =
    vi.fn<
      (options: FindOneOptions<UserEntity>) => Promise<UserEntity | null>
    >();

  const userId = '550e8400-e29b-41d4-a716-446655440000';

  const auth0Id = 'auth0|123456789';
  const email = 'customer@example.com';
  const phone = '+963912345678';

  const mockUser = {
    id: userId,
    auth0Id,
    email,
    phone,
    firstName: 'Ahmad',
    lastName: 'Ali',
    roleId: 2,
    status: UserStatus.ACTIVE,
    createdAt: new Date(),
    updatedAt: new Date(),
    role: {
      id: 2,
      code: RoleCode.CUSTOMER,
      name: 'العميل',
    },
  } satisfies UserEntity;

  beforeEach(() => {
    findOne.mockReset();
    findOne.mockResolvedValue(null);

    const repository = {
      findOne,
    } as unknown as Repository<UserEntity>;

    service = new UsersService(repository, new AuditService());
  });

  // ==========================================
  // Initialization
  // ==========================================

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  // ==========================================
  // findById
  // ==========================================

  describe('findById', () => {
    it('should return a user with its role', async () => {
      findOne.mockResolvedValue(mockUser);

      const result = await service.findById(userId);

      expect(result).toEqual(mockUser);

      expect(findOne).toHaveBeenCalledWith({
        where: { id: userId },
        relations: { role: true },
      });

      expect(findOne).toHaveBeenCalledTimes(1);
    });

    it('should return null when user does not exist', async () => {
      const result = await service.findById(userId);

      expect(result).toBeNull();
      expect(findOne).toHaveBeenCalledTimes(1);
    });

    it.each([
      '',
      'invalid-uuid',
      '123',
      '550e8400-e29b-41d4-a716',
      `${userId}\n`,
    ])('should reject invalid UUID: %s', async (id) => {
      const result = await service.findById(id);

      expect(result).toBeNull();
      expect(findOne).not.toHaveBeenCalled();
    });
  });

  // ==========================================
  // findByAuth0Id
  // ==========================================

  describe('findByAuth0Id', () => {
    it.each(['auth0|123456789', 'google-oauth2|123456789', 'apple|123456789'])(
      'should find user by identity: %s',
      async (identity) => {
        const expectedUser = {
          ...mockUser,
          auth0Id: identity,
        };

        findOne.mockResolvedValue(expectedUser);

        const result = await service.findByAuth0Id(identity);

        expect(result).toEqual(expectedUser);

        expect(findOne).toHaveBeenCalledWith({
          where: { auth0Id: identity },
          relations: { role: true },
        });
      },
    );

    it('should return null for an unknown identity', async () => {
      const result = await service.findByAuth0Id(auth0Id);

      expect(result).toBeNull();
      expect(findOne).toHaveBeenCalledTimes(1);
    });

    it.each(['', ' ', ' auth0|123456789', 'auth0|123456789 ', 'a'.repeat(256)])(
      'should reject invalid Auth0 ID: %s',
      async (identity) => {
        const result = await service.findByAuth0Id(identity);

        expect(result).toBeNull();
        expect(findOne).not.toHaveBeenCalled();
      },
    );
  });

  // ==========================================
  // findByEmail
  // ==========================================

  describe('findByEmail', () => {
    it.each([
      'customer@example.com',
      'CUSTOMER@EXAMPLE.COM',
      'Customer@Example.com',
      '  customer@example.com  ',
    ])('should normalize email: %s', async (inputEmail) => {
      findOne.mockResolvedValue(mockUser);

      const result = await service.findByEmail(inputEmail);

      expect(result).toEqual(mockUser);
      expect(findOne).toHaveBeenCalledTimes(1);

      const options = findOne.mock.calls[0]![0];

      const where = options.where as FindOptionsWhere<UserEntity>;

      expect(options.relations).toEqual({
        role: true,
      });

      expect(where.email).toBeInstanceOf(FindOperator);

      const operator = where.email as FindOperator<string>;

      expect(operator.type).toBe('raw');

      expect(operator.objectLiteralParameters).toEqual({
        email: 'customer@example.com',
      });

      expect(operator.getSql?.('"user"."email"')).toBe(
        'LOWER("user"."email") = LOWER(:email)',
      );
    });

    it('should return null when email does not exist', async () => {
      const result = await service.findByEmail(email);

      expect(result).toBeNull();
      expect(findOne).toHaveBeenCalledTimes(1);
    });

    it.each(['', ' ', 'a'.repeat(255)])(
      'should reject invalid email input: %s',
      async (inputEmail) => {
        const result = await service.findByEmail(inputEmail);

        expect(result).toBeNull();
        expect(findOne).not.toHaveBeenCalled();
      },
    );
  });

  // ==========================================
  // findByPhone
  // ==========================================

  describe('findByPhone', () => {
    it.each(['+963912345678', '+201001234567', '+14155552671'])(
      'should find user by E.164 phone: %s',
      async (inputPhone) => {
        const expectedUser = {
          ...mockUser,
          phone: inputPhone,
        };

        findOne.mockResolvedValue(expectedUser);

        const result = await service.findByPhone(inputPhone);

        expect(result).toEqual(expectedUser);

        expect(findOne).toHaveBeenCalledWith({
          where: { phone: inputPhone },
          relations: { role: true },
        });
      },
    );

    it('should return null for an unknown phone', async () => {
      const result = await service.findByPhone(phone);

      expect(result).toBeNull();
      expect(findOne).toHaveBeenCalledTimes(1);
    });

    it.each([
      '',
      '0912345678',
      '963912345678',
      '+063912345678',
      '+963 912345678',
      '+963ABC123456',
      '+1234567890123456',
      ' +963912345678',
      '+963912345678 ',
      '+963912345678\n',
    ])('should reject invalid phone: %s', async (inputPhone) => {
      const result = await service.findByPhone(inputPhone);

      expect(result).toBeNull();
      expect(findOne).not.toHaveBeenCalled();
    });
  });

  // ==========================================
  // getByIdOrThrow
  // ==========================================

  describe('getByIdOrThrow', () => {
    it('should return an existing user', async () => {
      findOne.mockResolvedValue(mockUser);

      const result = await service.getByIdOrThrow(userId);

      expect(result).toEqual(mockUser);
    });

    it('should throw BusinessException when user does not exist', async () => {
      const result = service.getByIdOrThrow(userId);

      await expect(result).rejects.toBeInstanceOf(BusinessException);

      await expect(result).rejects.toMatchObject({
        status: 404,
      });
    });

    it('should throw BusinessException for invalid UUID', async () => {
      await expect(
        service.getByIdOrThrow('invalid-uuid'),
      ).rejects.toBeInstanceOf(BusinessException);

      expect(findOne).not.toHaveBeenCalled();
    });
  });

  // ==========================================
  // Account Status
  // ==========================================

  describe('account status', () => {
    it.each([UserStatus.ACTIVE, UserStatus.SUSPENDED, UserStatus.DEACTIVATED])(
      'should return a user with status %s',
      async (status) => {
        findOne.mockResolvedValue({
          ...mockUser,
          status,
        });

        const result = await service.findByAuth0Id(auth0Id);

        expect(result?.status).toBe(status);
      },
    );
  });

  // ==========================================
  // Database Errors
  // ==========================================

  describe('database errors', () => {
    it('should propagate repository errors', async () => {
      const error = new Error('Database connection failed');

      findOne.mockRejectedValue(error);

      await expect(service.findById(userId)).rejects.toBe(error);
    });

    it('should not treat database errors as missing users', async () => {
      const error = new Error('Database connection failed');

      findOne.mockRejectedValue(error);

      await expect(service.getByIdOrThrow(userId)).rejects.toBe(error);
    });
  });
});
