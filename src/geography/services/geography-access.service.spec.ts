import { beforeEach, describe, expect, it, vi } from "vitest";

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
  };

  const userId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

  const identity: JwtIdentity = {
    auth0Id: "auth0|customer-test",
    clientId: "test-client",
    issuedAt: 100,
    expiresAt: 200,
    tokenBinding: "fixture-token-binding",
  };

  function makeUser(roleCode = RoleCode.CUSTOMER, status = UserStatus.ACTIVE) {
    return {
      id: userId,
      roleId: 1,
      role: {
        code: roleCode,
      },
      status,
    };
  }

  beforeEach(() => {
    vi.resetAllMocks();

    usersService.findByAuth0Id.mockResolvedValue(makeUser());

    rolesService.getPermissionScope.mockResolvedValue(PermissionScope.OWN);

    service = new GeographyAccessService(
      usersService as unknown as UsersService,
      rolesService as unknown as RolesService,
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

  it("allows an active admin with ALL permission", async () => {
    usersService.findByAuth0Id.mockResolvedValue(makeUser(RoleCode.ADMIN));

    rolesService.getPermissionScope.mockResolvedValue(PermissionScope.ALL);

    const result = await service.requireAdmin(
      identity,
      P.GOVERNORATES_UPDATE.code,
    );

    expect(result).toBe(userId);
  });

  it("rejects a customer from admin operations", async () => {
    await expect(
      service.requireAdmin(identity, P.GOVERNORATES_UPDATE.code),
    ).rejects.toMatchObject({
      code: "INSUFFICIENT_PERMISSIONS",
    });
  });
});
