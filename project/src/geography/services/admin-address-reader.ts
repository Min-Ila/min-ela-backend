import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';

import { RoleCode } from '../../roles/role-code.enum.js';
import { UserEntity } from '../../users/user.entity.js';
import { ResolvedLocationView } from '../dto/resolved-location-view.dto.js';
import { Address } from '../entities/address.entity.js';
import { CoverageService } from './coverage.service.js';

@Injectable()
export class AdminAddressReader {
  constructor(private readonly coverage: CoverageService) {}

  async readCustomerPage(
    manager: EntityManager,
    userId: string,
    page: number,
    limit: number,
  ) {
    const customers = manager
      .getRepository(UserEntity)
      .createQueryBuilder('customer');
    const pageIds = customers
      .subQuery()
      .select('owned.id')
      .from(Address, 'owned')
      .where('owned.userId = :userId')
      .orderBy('owned.createdAt', 'DESC')
      .addOrderBy('owned.id', 'DESC')
      .offset((page - 1) * limit)
      .limit(limit)
      .getQuery();

    // The Customer predicate, owner page and total share one SQL snapshot.
    // The left joins preserve the Customer row for an empty page.
    const { entities, raw } = await customers
      .innerJoin('customer.role', 'role')
      .leftJoinAndMapMany(
        'customer.addressPage',
        Address,
        'address',
        `address.userId = customer.id AND address.id IN ${pageIds}`,
      )
      .leftJoin('address.area', 'area')
      .leftJoin('area.governorate', 'governorate')
      .leftJoin('area.deliveryZone', 'zone')
      .select([
        'customer.id',
        'address.id',
        'address.label',
        'address.addressLine',
        'address.building',
        'address.floorNo',
        'address.elevatorType',
        'address.propertyType',
        'address.latitude',
        'address.longitude',
        'address.createdAt',
        'address.updatedAt',
        'area.id',
        'area.name',
        'area.governorateId',
        'governorate.id',
        'governorate.name',
        'governorate.isActive',
        'zone.id',
        'zone.isServiceable',
      ])
      .addSelect(
        (subQuery) =>
          subQuery
            .select('COUNT(*)')
            .from(Address, 'owned')
            .where('owned.userId = customer.id'),
        'address_total',
      )
      .where('customer.id = :userId', { userId })
      .andWhere('role.code = :customerRole', {
        customerRole: RoleCode.CUSTOMER,
      })
      .orderBy('address.createdAt', 'DESC')
      .addOrderBy('address.id', 'DESC')
      .getRawAndEntities<{ address_total: string }>();

    const [customer] = entities as (UserEntity & { addressPage: Address[] })[];
    if (!customer) return null;
    const total = Number(raw[0].address_total);

    return {
      customerId: customer.id,
      view: {
        items: customer.addressPage.map((address) => ({
          id: address.id,
          label: address.label,
          addressLine: address.addressLine,
          building: address.building,
          floorNo: address.floorNo,
          elevatorType: address.elevatorType,
          propertyType: address.propertyType,
          latitude: address.latitude,
          longitude: address.longitude,
          ...ResolvedLocationView.from(
            address.area,
            this.coverage.isCovered(address.area),
          ),
          createdAt: address.createdAt.toISOString(),
          updatedAt: address.updatedAt.toISOString(),
        })),
        total,
        page,
        limit,
        totalPages: Math.ceil(total / limit),
      },
    };
  }
}
