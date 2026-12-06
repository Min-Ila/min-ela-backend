import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';

import { type AuditRequest, userAuditContext } from '../audit/audit-event.js';
import { AuditService } from '../audit/audit.service.js';
import type { AuthenticationContext } from '../auth/auth-request.interface.js';
import { StaffSessionRevalidator } from '../auth/staff-session-revalidator.js';
import { AdminAddressReader } from '../geography/services/admin-address-reader.js';
import { PermissionRegistry } from '../permissions/permission-registry.js';
import { PermissionScope } from '../roles/permission-scope.enum.js';
import { RoleCode } from '../roles/role-code.enum.js';
import { RolesService } from '../roles/roles.service.js';
import { UserEntity } from '../users/user.entity.js';
import { UserStatus } from '../users/user-status.enum.js';
import {
  disclosureEmail,
  disclosurePhone,
  type AddressReadRequest,
  type AdminAddressViewPage,
  type ContactRevealView,
  type ContactSearchInput,
  type ContactSearchView,
  type PurposeInput,
} from './dto/admin-customer.dto.js';

export const customerDisclosurePermission = {
  search: PermissionRegistry.CUSTOMERS_CONTACTS_SEARCH.code,
  reveal: PermissionRegistry.CUSTOMERS_CONTACTS_REVEAL.code,
  addresses: PermissionRegistry.CUSTOMERS_ADDRESSES_READ.code,
} as const;

type DisclosurePermission =
  (typeof customerDisclosurePermission)[keyof typeof customerDisclosurePermission];

@Injectable()
export class AdminCustomerDisclosureService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly roles: RolesService,
    private readonly sessions: StaffSessionRevalidator,
    private readonly addresses: AdminAddressReader,
    private readonly audit: AuditService,
  ) {}

  searchCustomerContact(
    authentication: AuthenticationContext | undefined,
    request: AuditRequest,
    input: ContactSearchInput,
  ): Promise<ContactSearchView> {
    return this.disclose(
      authentication,
      customerDisclosurePermission.search,
      async (manager, actorId) => {
        const email = input.kind === 'EMAIL';
        const matches = await this.customerQuery(manager)
          .addSelect([
            'customer.firstName',
            'customer.lastName',
            'customer.status',
            email ? 'customer.email' : 'customer.phone',
          ])
          .andWhere(
            email
              ? 'LOWER(customer.email) = LOWER(:contact)'
              : 'customer.phone = :contact',
            { contact: input.value },
          )
          .limit(2)
          .getMany();
        if (matches.length > 1) throw new Error('Nonunique Customer contact');
        const [match] = matches;
        const items = match
          ? [
              {
                id: match.id,
                firstName: match.firstName,
                lastName: match.lastName,
                status: match.status,
                maskedContact: maskContact(
                  input.kind,
                  email ? match.email : match.phone,
                ),
              },
            ]
          : [];

        await this.audit.append(manager, {
          ...userAuditContext(actorId, request),
          action: 'CUSTOMER_CONTACT_SEARCHED',
          eventCategory: 'SECURITY',
          entityType: 'customer_contact_search',
          entityId: null,
          purposeCode: 'CUSTOMER_CONTACT_SEARCH',
          afterValue: {
            kind: input.kind,
            matched: items.length === 1,
            purpose: input.purpose,
          },
        });
        return { items };
      },
    );
  }

  revealCustomerContact(
    authentication: AuthenticationContext | undefined,
    request: AuditRequest,
    userId: string,
    { purpose }: PurposeInput,
  ): Promise<ContactRevealView> {
    return this.disclose(
      authentication,
      customerDisclosurePermission.reveal,
      async (manager, actorId) => {
        const customer = await this.customerById(manager, userId)
          .addSelect(['customer.email', 'customer.phone'])
          .getOne();
        if (!customer) throw new NotFoundException();
        const { id, email, phone } = customer;
        const view = { id, email, phone };

        await this.audit.append(manager, {
          ...userAuditContext(actorId, request),
          action: 'CUSTOMER_CONTACT_REVEALED',
          eventCategory: 'SECURITY',
          entityType: 'user',
          entityId: id,
          purposeCode: 'CUSTOMER_CONTACT_REVEAL',
          afterValue: { purpose },
        });
        return view;
      },
    );
  }

  readCustomerAddresses(
    authentication: AuthenticationContext | undefined,
    request: AuditRequest,
    userId: string,
    { purpose, page, limit }: AddressReadRequest,
  ): Promise<AdminAddressViewPage> {
    return this.disclose(
      authentication,
      customerDisclosurePermission.addresses,
      async (manager, actorId) => {
        const result = await this.addresses.readCustomerPage(
          manager,
          userId,
          page,
          limit,
        );
        if (!result) throw new NotFoundException();
        const { customerId, view } = result;

        await this.audit.append(manager, {
          ...userAuditContext(actorId, request),
          action: 'CUSTOMER_ADDRESSES_DISCLOSED',
          eventCategory: 'SECURITY',
          entityType: 'user',
          entityId: customerId,
          purposeCode: 'CUSTOMER_ADDRESS_READ',
          afterValue: { purpose, returnedCount: view.items.length },
        });
        return view;
      },
    );
  }

  private disclose<T>(
    authentication: AuthenticationContext | undefined,
    permission: DisclosurePermission,
    readAndAudit: (manager: EntityManager, actorId: string) => Promise<T>,
  ): Promise<T> {
    if (authentication?.kind !== 'staff-session' || !authentication.sessionId) {
      throw new ForbiddenException();
    }

    // TypeORM resolves the transaction promise after commit.
    return this.dataSource.transaction('READ COMMITTED', async (manager) => {
      const actor = await manager
        .getRepository(UserEntity)
        .createQueryBuilder('actor')
        .select(['actor.id', 'actor.roleId'])
        .innerJoin('actor.role', 'actor_role')
        .where('actor.id = :id AND actor.roleId = :roleId', {
          id: authentication.account.id,
          roleId: authentication.account.roleId,
        })
        .andWhere('actor.status = :status AND actor_role.code = :role', {
          status: UserStatus.ACTIVE,
          role: RoleCode.ADMIN,
        })
        .setLock('pessimistic_read', undefined, ['actor', 'actor_role'])
        .getOne();
      if (!actor) throw new ForbiddenException();

      if (
        (await this.roles.lockPermissionScope(
          manager,
          actor.roleId,
          permission,
        )) !== PermissionScope.ALL
      ) {
        throw new ForbiddenException();
      }
      await this.sessions.assertCurrent(manager, authentication);

      return readAndAudit(manager, actor.id);
    });
  }

  private customerQuery(manager: EntityManager) {
    return manager
      .getRepository(UserEntity)
      .createQueryBuilder('customer')
      .select('customer.id')
      .innerJoin('customer.role', 'role')
      .where('role.code = :customerRole', { customerRole: RoleCode.CUSTOMER });
  }

  private customerById(manager: EntityManager, userId: string) {
    return this.customerQuery(manager).andWhere('customer.id = :userId', {
      userId,
    });
  }
}

function maskContact(
  kind: ContactSearchInput['kind'],
  contact: string,
): string {
  if (kind === 'EMAIL') {
    if (!disclosureEmail.safeParse(contact).success) {
      throw new Error('Malformed persisted Customer email');
    }
    return `${contact[0]}***${contact.slice(contact.lastIndexOf('@'))}`;
  }

  const normalized = disclosurePhone.safeParse(contact);
  if (!normalized.success || normalized.data !== contact) {
    throw new Error('Malformed persisted Customer phone');
  }
  return `+963******${contact.slice(-4)}`;
}
