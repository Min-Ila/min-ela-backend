import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Raw, Repository } from 'typeorm';

import { BusinessException } from '../common/exceptions/business.exception.js';
import { UserEntity } from './user.entity.js';

@Injectable()
export class UsersService {
  constructor(
    @InjectRepository(UserEntity)
    private readonly userRepository: Repository<UserEntity>,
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

  async findByAuth0Id(auth0Id: string): Promise<UserEntity | null> {
    if (!this.isValidAuth0Id(auth0Id)) {
      return null;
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
