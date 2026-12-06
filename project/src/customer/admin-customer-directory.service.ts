import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { accountProviderWorkState } from '../auth/provider-operations/provider-work-state.js';

import { RoleCode } from '../roles/role-code.enum.js';
import { UserEntity } from '../users/user.entity.js';
import {
  type CustomerView,
  type CustomerViewPage,
  type DirectoryQuery,
  WorkState,
} from './dto/admin-customer.dto.js';

@Injectable()
export class AdminCustomerDirectoryService {
  constructor(
    @InjectRepository(UserEntity)
    private readonly users: Repository<UserEntity>,
  ) {}

  async listCustomers({
    page,
    limit,
    id,
    name,
    firstName,
    lastName,
    status,
  }: DirectoryQuery): Promise<CustomerViewPage> {
    const query = this.customerQuery();
    if (id !== undefined) query.andWhere('customer.id = :id', { id });
    if (status !== undefined)
      query.andWhere('customer.status = :status', { status });
    if (name !== undefined) {
      const pattern = `%${name.replace(/[!%_]/g, '!$&')}%`;
      query.andWhere(
        `(customer.firstName ILIKE :name ESCAPE '!'
          OR customer.lastName ILIKE :name ESCAPE '!'
          OR (customer.firstName || ' ' || customer.lastName) ILIKE :name ESCAPE '!')`,
        { name: pattern },
      );
    }

    for (const [field, value] of [
      ['firstName', firstName],
      ['lastName', lastName],
    ] as const) {
      if (value !== undefined)
        query.andWhere(`customer.${field} ILIKE :${field} ESCAPE '!'`, {
          [field]: `%${value.replace(/[!%_]/g, '!$&')}%`,
        });
    }

    // The role join is many-to-one, so SQL offset and limit apply to Customer rows.
    const { entities, raw } = await query
      .orderBy('customer.createdAt', 'DESC')
      .addOrderBy('customer.id', 'DESC')
      .offset((page - 1) * limit)
      .limit(limit)
      .getRawAndEntities<{ provider_work: WorkState }>();
    const total = await query.getCount();

    return {
      items: entities.map((user, index) =>
        toCustomerView(user, raw[index].provider_work),
      ),
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  async getCustomer(userId: string): Promise<CustomerView> {
    const {
      entities: [user],
      raw,
    } = await this.customerQuery()
      .andWhere('customer.id = :userId', { userId })
      .getRawAndEntities<{ provider_work: WorkState }>();
    if (!user) throw new NotFoundException();
    return toCustomerView(user, raw[0].provider_work);
  }

  private customerQuery() {
    return this.users
      .createQueryBuilder('customer')
      .select([
        'customer.id',
        'customer.firstName',
        'customer.lastName',
        'customer.status',
        'customer.createdAt',
      ])
      .addSelect(accountProviderWorkState('customer.id'), 'provider_work')
      .innerJoin('customer.role', 'role')
      .where('role.code = :customerRole', { customerRole: RoleCode.CUSTOMER });
  }
}

function toCustomerView(
  user: Pick<
    UserEntity,
    'id' | 'firstName' | 'lastName' | 'status' | 'createdAt'
  >,
  providerOperation: WorkState,
): CustomerView {
  return {
    id: user.id,
    firstName: user.firstName,
    lastName: user.lastName,
    status: user.status,
    createdAt: user.createdAt.toISOString(),
    providerOperation,
  };
}
