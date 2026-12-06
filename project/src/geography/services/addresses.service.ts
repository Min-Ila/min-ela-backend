import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, QueryFailedError, Repository } from 'typeorm';
import type { EntityManager } from 'typeorm';
import { isUUID } from 'class-validator';

import { BusinessException } from '../../common/exceptions/business.exception.js';

import { Address } from '../entities/address.entity.js';
import { CreateAddressDto } from '../dto/create-address.dto.js';
import { UpdateAddressDto } from '../dto/update-address.dto.js';
import { AddressView } from '../dto/address-view.dto.js';

import { AreasService } from './areas.service.js';
import { CoverageService } from './coverage.service.js';

@Injectable()
export class AddressesService {
  constructor(
    @InjectRepository(Address)
    private readonly addressRepository: Repository<Address>,

    private readonly areasService: AreasService,
    private readonly coverageService: CoverageService,
    private readonly dataSource: DataSource,
  ) {}

  // Get all addresses belonging to the current user.
  async findAll(userId: string): Promise<AddressView[]> {
    this.assertUserId(userId);

    const addresses = await this.addressRepository.find({
      where: { userId },
      relations: {
        area: {
          governorate: true,
          deliveryZone: true,
        },
      },
      order: {
        createdAt: 'DESC',
        id: 'ASC',
      },
    });

    return addresses.map((address) => this.toView(address));
  }

  // Get a single address owned by the current user.
  async findOne(userId: string, id: string): Promise<AddressView> {
    this.assertUserId(userId);
    this.assertAddressId(id);

    const address = await this.findOwned(this.addressRepository, userId, id);

    return this.toView(address);
  }

  /**
   * Internal read for Orders. A saved address alone does not imply coverage.
   * Use the caller's transaction, never a separate repository transaction.
   */
  async resolveOwnedCoveredAddressForOrder(
    userId: string,
    id: string,
    manager: EntityManager,
  ): Promise<AddressView & { deliveryZoneId: number; isCovered: true }> {
    this.assertUserId(userId);
    this.assertAddressId(id);

    if (!manager.queryRunner?.isTransactionActive) {
      throw new Error('An active Geography transaction is required');
    }

    const repository = manager.getRepository(Address);
    const address = await repository.findOne({
      where: { id, userId },
      lock: { mode: 'pessimistic_read' },
    });
    if (!address) throw this.notFound();

    const location = await this.areasService.requireCoveredLocation(
      address.areaId,
      address.latitude,
      address.longitude,
      manager,
    );

    // The address and the area, governorate and zone are already locked.
    // Reuse the existing view mapping; no external routing call.
    const withRelations = await this.findOwned(repository, userId, id);
    return {
      ...this.toView(withRelations),
      deliveryZoneId: location.deliveryZoneId,
      isCovered: true,
    };
  }

  // Create a new address.
  async create(userId: string, dto: CreateAddressDto): Promise<AddressView> {
    this.assertUserId(userId);

    // Validate geographic location.
    // Uncovered locations can still be saved.
    await this.areasService.validateLocation(
      dto.areaId,
      dto.latitude,
      dto.longitude,
    );

    const address = this.addressRepository.create({
      userId,
      areaId: dto.areaId,
      label: dto.label,
      addressLine: dto.addressLine,
      building: dto.building ?? null,
      floorNo: dto.floorNo,
      elevatorType: dto.elevatorType,
      propertyType: dto.propertyType,
      latitude: dto.latitude,
      longitude: dto.longitude,
      accessNotes: dto.accessNotes ?? null,
    });

    const saved = await this.addressRepository.save(address);

    const result = await this.findOwned(
      this.addressRepository,
      userId,
      saved.id,
    );

    return this.toView(result);
  }

  // Update an address owned by the current user.
  async update(
    userId: string,
    id: string,
    dto: UpdateAddressDto,
  ): Promise<AddressView> {
    this.assertUserId(userId);
    this.assertAddressId(id);

    return this.dataSource.transaction(async (manager) => {
      const repository = manager.getRepository(Address);

      const address = await repository.findOne({
        where: { id, userId },
        lock: { mode: 'pessimistic_write' },
      });

      if (!address) {
        throw this.notFound();
      }

      // Calculate the final location before saving.
      const areaId = dto.areaId ?? address.areaId;
      const latitude = dto.latitude ?? address.latitude;
      const longitude = dto.longitude ?? address.longitude;

      await this.areasService.validateLocation(areaId, latitude, longitude);

      address.areaId = areaId;
      address.latitude = latitude;
      address.longitude = longitude;

      address.label = dto.label ?? address.label;

      address.addressLine = dto.addressLine ?? address.addressLine;

      address.floorNo = dto.floorNo ?? address.floorNo;

      address.elevatorType = dto.elevatorType ?? address.elevatorType;

      address.propertyType = dto.propertyType ?? address.propertyType;

      // Allow explicitly clearing nullable fields.
      if (dto.building !== undefined) {
        address.building = dto.building;
      }

      if (dto.accessNotes !== undefined) {
        address.accessNotes = dto.accessNotes;
      }

      await repository.save(address);

      const updated = await this.findOwned(repository, userId, id);

      return this.toView(updated);
    });
  }

  // Delete an address owned by the current user.
  async remove(userId: string, id: string): Promise<void> {
    this.assertUserId(userId);
    this.assertAddressId(id);

    try {
      const result = await this.addressRepository.delete({
        id,
        userId,
      });

      if (!result.affected) {
        throw this.notFound();
      }
    } catch (error) {
      if (
        error instanceof QueryFailedError &&
        (error.driverError as { code?: string }).code === '23503'
      ) {
        throw new BusinessException(
          'ADDRESS_IN_USE',
          'Address is in use',
          HttpStatus.CONFLICT,
        );
      }

      throw error;
    }
  }

  // Load an address with its geographic relations.
  private async findOwned(
    repository: Repository<Address>,
    userId: string,
    id: string,
  ): Promise<Address> {
    const address = await repository.findOne({
      where: { id, userId },
      relations: {
        area: {
          governorate: true,
          deliveryZone: true,
        },
      },
    });

    if (!address) {
      throw this.notFound();
    }

    return address;
  }

  // Calculate current service availability.
  private toView(address: Address): AddressView {
    return AddressView.from(
      address,
      this.coverageService.isCovered(address.area),
    );
  }

  private assertUserId(userId: string): void {
    if (!isUUID(userId)) {
      throw new BusinessException(
        'UNAUTHENTICATED',
        'Authentication required',
        HttpStatus.UNAUTHORIZED,
      );
    }
  }

  private assertAddressId(id: string): void {
    if (!isUUID(id)) {
      throw new BusinessException(
        'INVALID_ADDRESS_ID',
        'Invalid address ID',
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  private notFound(): BusinessException {
    return new BusinessException(
      'ADDRESS_NOT_FOUND',
      'Address not found',
      HttpStatus.NOT_FOUND,
    );
  }
}
