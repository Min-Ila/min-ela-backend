import { beforeEach, describe, expect, it, vi } from "vitest";

import { ForbiddenException } from "@nestjs/common";
import type { EntityManager } from "typeorm";

import type { AuthenticationContext } from "../../auth/auth-request.interface.js";
import { StaffSessionRevalidator } from "../../auth/staff-session-revalidator.js";
import { UserEntity } from "../../users/user.entity.js";
import type { JwtIdentity } from "../../auth/jwt-identity.interface.js";
import type { UsersService } from "../../users/users.service.js";
import type { RolesService } from "../../roles/roles.service.js";

import { RoleCode } from "../../roles/role-code.enum.js";
import { UserStatus } from "../../users/user-status.enum.js";
import { PermissionScope } from "../../roles/permission-scope.enum.js";

import { PermissionRegistry as P } from "../../permissions/permission-registry.js";

import { GeographyAccessService } from "./geography-access.service.js";

describe("GeographyAccessService", () => {
  let service: GeographyAccessService;

  const usersService = {
    findByAuth0Id: vi.fn(),
  };

  const rolesService = {
    getPermissionScope: vi.fn(),
    lockPermissionScope: vi.fn(),
  };

  const userId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

  const identity: JwtIdentity = {
    auth0Id: "auth0|customer-test",
    clientId: "test-client",
    issuedAt: 100,
    expiresAt: 200,
    tokenBinding: "fixture-token-binding",
  };

  const revalidator = new StaffSessionRevalidator();
  const assertCurrent = vi.spyOn(revalidator, "assertCurrent");
  const builder = {
    select: vi.fn().mockReturnThis(),
    innerJoin: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    andWhere: vi.fn().mockReturnThis(),
    setLock: vi.fn().mockReturnThis(),
    getOne: vi.fn(),
  };
  const manager = {
    getRepository: vi.fn(() => ({ createQueryBuilder: () => builder })),
  } as unknown as EntityManager;

  function makeUser(roleCode = RoleCode.CUSTOMER, status = UserStatus.ACTIVE) {
    return {
      id: userId,
      roleId: 1,
      role: {
        id: 1,
        code: roleCode,
      },
      status,
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    builder.getOne.mockResolvedValue({ id: userId, roleId: 1 });
    rolesService.lockPermissionScope.mockResolvedValue(PermissionScope.ALL);
    assertCurrent.mockResolvedValue(undefined);

    usersService.findByAuth0Id.mockResolvedValue(makeUser());

    rolesService.getPermissionScope.mockResolvedValue(PermissionScope.OWN);

    service = new GeographyAccessService(
      usersService as unknown as UsersService,
      rolesService as unknown as RolesService,
      revalidator,
    );
  });

  it("allows an active customer with OWN permission", async () => {
    const result = await service.requireCustomer(
      identity,
      P.ADDRESSES_CREATE.code,
    );

    expect(result).toBe(userId);

    expect(usersService.findByAuth0Id).toHaveBeenCalledWith(identity.auth0Id);

    expect(rolesService.getPermissionScope).toHaveBeenCalledWith(
      1,
      P.ADDRESSES_CREATE.code,
    );
  });

  it("rejects an unknown local user", async () => {
    usersService.findByAuth0Id.mockResolvedValue(null);

    await expect(
      service.requireCustomer(identity, P.ADDRESSES_CREATE.code),
    ).rejects.toMatchObject({
      code: "AUTHENTICATION_REQUIRED",
    });
  });

  it.each([UserStatus.SUSPENDED, UserStatus.DEACTIVATED])(
    "rejects a customer with status %s",
    async (status) => {
      usersService.findByAuth0Id.mockResolvedValue(
        makeUser(RoleCode.CUSTOMER, status),
      );

      await expect(
        service.requireCustomer(identity, P.ADDRESSES_CREATE.code),
      ).rejects.toMatchObject({
        code: "ACCOUNT_NOT_ACTIVE",
      });
    },
  );

  it.each([
    RoleCode.ADMIN,
    RoleCode.OPERATIONS,
    RoleCode.INVENTORY,
    RoleCode.FIELD_TEAM_LEADER,
  ])("rejects role %s from the customer address book", async (role) => {
    usersService.findByAuth0Id.mockResolvedValue(makeUser(role));

    await expect(
      service.requireCustomer(identity, P.ADDRESSES_CREATE.code),
    ).rejects.toMatchObject({
      code: "INSUFFICIENT_PERMISSIONS",
    });

    expect(rolesService.getPermissionScope).not.toHaveBeenCalled();
  });

  it.each([null, PermissionScope.ALL])(
    "rejects a customer with invalid permission scope %s",
    async (scope) => {
      rolesService.getPermissionScope.mockResolvedValue(scope);

      await expect(
        service.requireCustomer(identity, P.ADDRESSES_CREATE.code),
      ).rejects.toMatchObject({
        code: "INSUFFICIENT_PERMISSIONS",
      });
    },
  );

  const session = {
    kind: "staff-session",
    sessionId: "fixture-session",
    account: makeUser(RoleCode.ADMIN) as UserEntity,
  } as const;

  it("binds the current ACTIVE ADMIN to the admitted ID and role, then locks the exact grant and revalidates the session", async () => {
    const permission = P.DELIVERY_ZONES_UPDATE.code;
    await expect(
      service.requireCurrentAdmin(manager, session, permission),
    ).resolves.toBe(userId);

    expect(manager.getRepository).toHaveBeenCalledExactlyOnceWith(UserEntity);
    expect(builder.where).toHaveBeenCalledExactlyOnceWith(
      "actor.id = :id AND actor.roleId = :roleId",
      { id: userId, roleId: 1 },
    );
    expect(builder.andWhere).toHaveBeenCalledExactlyOnceWith(
      "actor.status = :status AND actor_role.code = :role",
      { status: UserStatus.ACTIVE, role: RoleCode.ADMIN },
    );
    expect(builder.setLock).toHaveBeenCalledExactlyOnceWith(
      "pessimistic_read",
      undefined,
      ["actor", "actor_role"],
    );
    expect(rolesService.lockPermissionScope).toHaveBeenCalledExactlyOnceWith(
      manager,
      1,
      permission,
    );
    expect(assertCurrent).toHaveBeenCalledExactlyOnceWith(manager, session);
    expect(builder.getOne).toHaveBeenCalledBefore(
      rolesService.lockPermissionScope,
    );
    expect(rolesService.lockPermissionScope).toHaveBeenCalledBefore(
      assertCurrent,
    );
  });

  it.each<AuthenticationContext | undefined>([
    undefined,
    { kind: "bearer-identity", identity },
    { kind: "local-account", identity, account: session.account },
    { ...session, sessionId: "" },
    { ...session, account: makeUser(RoleCode.OPERATIONS) as UserEntity },
    {
      ...session,
      account: makeUser(RoleCode.ADMIN, UserStatus.SUSPENDED) as UserEntity,
    },
  ])(
    "rejects unsupported or ineligible admission %# before taking authority locks",
    async (admission) => {
      await expect(
        service.requireCurrentAdmin(
          manager,
          admission,
          P.GOVERNORATES_UPDATE.code,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(manager.getRepository).not.toHaveBeenCalled();
    },
  );

  it("denies an actor that no longer matches the admitted ACTIVE ADMIN", async () => {
    builder.getOne.mockResolvedValue(null);
    await expect(
      service.requireCurrentAdmin(manager, session, P.AREAS_UPDATE.code),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(rolesService.lockPermissionScope).not.toHaveBeenCalled();
    expect(assertCurrent).not.toHaveBeenCalled();
  });

  it.each([null, PermissionScope.OWN, PermissionScope.WAREHOUSE])(
    "denies the current scope %s before revalidating Staff",
    async (scope) => {
      rolesService.lockPermissionScope.mockResolvedValue(scope);
      await expect(
        service.requireCurrentAdmin(
          manager,
          session,
          P.DELIVERY_ZONES_CREATE.code,
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(assertCurrent).not.toHaveBeenCalled();
    },
  );

  it("fails closed with the real shared revalidator", async () => {
    const realRevalidator = new StaffSessionRevalidator();
    const readCurrent = vi.spyOn(realRevalidator, "readCurrent");
    assertCurrent.mockImplementationOnce((manager, session) =>
      realRevalidator.assertCurrent(manager, session),
    );
    await expect(
      service.requireCurrentAdmin(
        manager,
        session,
        P.DELIVERY_ZONES_UPDATE.code,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(readCurrent).toHaveBeenCalledExactlyOnceWith(
      manager,
      session.account.id,
      session.sessionId,
    );
  });
});
