import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ForbiddenException,
  HttpStatus,
  InternalServerErrorException,
  ValidationPipe,
  type ExecutionContext,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Response } from "express";

import { AuditCorrelation } from "../../audit/audit-event.js";
import { BusinessException } from "../../common/exceptions/business.exception.js";
import {
  AccessPolicy,
  AuthenticationIntent,
} from "../../auth/access-policy.js";
import type {
  AuthRequest,
  AuthenticationContext,
} from "../../auth/auth-request.interface.js";
import { RoleCode } from "../../roles/role-code.enum.js";
import { PermissionScope } from "../../roles/permission-scope.enum.js";
import type { UserEntity } from "../../users/user.entity.js";
import { UserStatus } from "../../users/user-status.enum.js";
import { DeliveryZoneIdParamDto } from "../dto/delivery-zone-id-param.dto.js";
import { RenameDeliveryZoneDto } from "../dto/rename-delivery-zone.dto.js";
import type { JwtIdentity } from "../../auth/jwt-identity.interface.js";

import { PermissionRegistry as P } from "../../permissions/permission-registry.js";

import { AdminGovernoratesController } from "./admin-governorates.controller.js";
import { DeliveryZonesController } from "./delivery-zones.controller.js";
import { GeographyAdminGuard } from "./geography-admin.guard.js";
import { AdminAreasController } from "./admin-areas.controller.js";
import { AddressesController } from "./addresses.controller.js";

import type { GovernoratesService } from "../services/governorates.service.js";
import type { DeliveryZonesService } from "../services/delivery-zones.service.js";
import type { AreasService } from "../services/areas.service.js";
import type { AddressesService } from "../services/addresses.service.js";
import type { GeographyAccessService } from "../services/geography-access.service.js";

import { ElevatorType, PropertyType } from "../constants/address.enums.js";

describe("Geography controller permissions", () => {
  const identity: JwtIdentity = {
    auth0Id: "auth0|test-user",
    clientId: "test-client",
    issuedAt: 100,
    expiresAt: 200,
    tokenBinding: "fixture-token-binding",
  };

  const userId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  const requestId = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  const response = { getHeader: vi.fn() };
  const httpResponse = response as unknown as Response;

  const addressId = "11111111-1111-4111-8111-111111111111";

  const access = {
    requireCustomer: vi.fn(),
  };

  const governoratesService = {
    findAllForAdmin: vi.fn(),
    changeStatus: vi.fn(),
  };

  const deliveryZonesService = {
    findAll: vi.fn(),
    create: vi.fn(),
    changeStatus: vi.fn(),
    renameDeliveryZone: vi.fn(),
  };

  const areasService = {
    findAllForAdmin: vi.fn(),
    assignDeliveryZone: vi.fn(),
  };

  const addressesService = {
    findAll: vi.fn(),
    findOne: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove: vi.fn(),
  };

  const accessService = access as unknown as GeographyAccessService;

  const governoratesController = new AdminGovernoratesController(
    governoratesService as unknown as GovernoratesService,
  );

  const zonesController = new DeliveryZonesController(
    deliveryZonesService as unknown as DeliveryZonesService,
  );

  const areasController = new AdminAreasController(
    areasService as unknown as AreasService,
  );

  const addressesController = new AddressesController(
    addressesService as unknown as AddressesService,
    accessService,
  );

  const addressDto = {
    areaId: "1",
    label: "المنزل",
    addressLine: "الشارع الرئيسي",
    floorNo: 2,
    elevatorType: ElevatorType.PASSENGER,
    propertyType: PropertyType.APARTMENT,
    latitude: 33.513807,
    longitude: 36.276528,
  };

  beforeEach(() => {
    vi.resetAllMocks();

    access.requireCustomer.mockResolvedValue(userId);
    response.getHeader.mockReturnValue(requestId);
  });

  const reflector = new Reflector();
  const geographyGuard = new GeographyAdminGuard(reflector);
  const authentication = {
    kind: "staff-session",
    sessionId: "fixture",
    account: {
      id: userId,
      auth0Id: identity.auth0Id,
      status: UserStatus.ACTIVE,
      role: { id: 2, code: RoleCode.ADMIN },
      roleId: 2,
    } as UserEntity,
  } as const satisfies AuthenticationContext;
  const request = { authentication } as AuthRequest;

  const adminCases = [
    {
      name: "GET admin governorates",
      permission: P.GOVERNORATES_READ.code,
      handler: AdminGovernoratesController.prototype.findAll,
    },
    {
      name: "PATCH governorate status",
      permission: P.GOVERNORATES_UPDATE.code,
      handler: AdminGovernoratesController.prototype.changeStatus,
    },
    {
      name: "GET delivery zones",
      permission: P.DELIVERY_ZONES_READ.code,
      handler: DeliveryZonesController.prototype.findAll,
    },
    {
      name: "POST delivery zone",
      permission: P.DELIVERY_ZONES_CREATE.code,
      handler: DeliveryZonesController.prototype.create,
    },
    {
      name: "PATCH delivery zone status",
      permission: P.DELIVERY_ZONES_UPDATE.code,
      handler: DeliveryZonesController.prototype.changeStatus,
    },
    {
      name: "GET admin areas",
      permission: P.AREAS_READ.code,
      handler: AdminAreasController.prototype.findAll,
    },
    {
      name: "PATCH area delivery zone",
      permission: P.AREAS_UPDATE.code,
      handler: AdminAreasController.prototype.assignDeliveryZone,
    },
    {
      name: "PATCH delivery zone name",
      permission: P.DELIVERY_ZONES_UPDATE.code,
      handler: DeliveryZonesController.prototype.renameDeliveryZone,
    },
  ] as const;

  const execution = (handler: Function, input: Partial<AuthRequest>) =>
    ({
      getHandler: () => handler,
      switchToHttp: () => ({ getRequest: () => input }),
    }) as unknown as ExecutionContext;

  it.each(adminCases)(
    "$name requires its exact persisted Staff ALL grant",
    ({ handler, permission }) => {
      expect(reflector.get(AccessPolicy, handler)).toEqual({
        kind: "permission",
        code: permission,
        scopes: [PermissionScope.ALL],
        intent: AuthenticationIntent.STAFF_PROTECTED,
        challengeWhenMissing: true,
      });
      const grant = {
        userId,
        auth0Id: identity.auth0Id,
        roleId: 2,
        role: RoleCode.ADMIN,
        permission,
        scope: PermissionScope.ALL,
      } as const;
      const guard = (input: Partial<AuthRequest>) =>
        geographyGuard.canActivate(execution(handler, input));
      expect(guard({ authentication, access: grant })).toBe(true);
      for (const access of [
        undefined,
        { ...grant, scope: PermissionScope.OWN },
        { ...grant, permission: P.ACCOUNT_READ.code },
        { ...grant, userId: addressId },
        { ...grant, roleId: 3 },
        { ...grant, role: RoleCode.CUSTOMER },
      ] as const) {
        expect(() => guard({ authentication, access })).toThrow(
          ForbiddenException,
        );
      }
      for (const admission of [
        undefined,
        { kind: "local-account", identity, account: authentication.account },
        {
          ...authentication,
          account: { ...authentication.account, status: UserStatus.SUSPENDED },
        },
        {
          ...authentication,
          account: {
            ...authentication.account,
            role: { ...authentication.account.role, code: RoleCode.OPERATIONS },
          },
        },
      ] as const) {
        expect(() =>
          guard({ authentication: admission, access: grant }),
        ).toThrow(ForbiddenException);
      }
    },
  );

  const mutations = [
    {
      name: "PATCH governorate status",
      invoke: () =>
        governoratesController.changeStatus(
          request,
          { id: 1 },
          { isActive: true },
          httpResponse,
        ),
      action: governoratesService.changeStatus,
    },
    {
      name: "POST delivery zone",
      invoke: () =>
        zonesController.create(request, { name: "New zone" }, httpResponse),
      action: deliveryZonesService.create,
    },
    {
      name: "PATCH delivery zone status",
      invoke: () =>
        zonesController.changeStatus(
          request,
          { id: 1 },
          { isServiceable: true },
          httpResponse,
        ),
      action: deliveryZonesService.changeStatus,
    },
    {
      name: "PATCH area delivery zone",
      invoke: () =>
        areasController.assignDeliveryZone(
          request,
          { areaIds: ["1"], deliveryZoneId: 1 },
          httpResponse,
        ),
      action: areasService.assignDeliveryZone,
    },
    {
      name: "PATCH delivery zone name",
      invoke: () =>
        zonesController.renameDeliveryZone(
          request,
          { id: 1 },
          { name: "Renamed" },
          "rename-key",
          httpResponse,
        ),
      action: deliveryZonesService.renameDeliveryZone,
    },
  ];

  it.each(mutations)(
    "$name forwards the trusted admission and server correlation",
    async ({ invoke, action }) => {
      await invoke();
      expect(action).toHaveBeenCalledTimes(1);
      const context = action.mock.calls[0]?.at(-1);
      expect(response.getHeader).toHaveBeenCalledWith("x-request-id");
      expect(context).toEqual({
        authentication,
        request: expect.objectContaining({ id: requestId }),
      });
      expect(AuditCorrelation.is(context.request, "request")).toBe(true);
    },
  );

  describe.each(mutations)(
    "$name request ID validation",
    ({ invoke, action }) => {
      it.each([
        { name: "missing", header: undefined },
        { name: "malformed", header: "undefined" },
        { name: "numeric", header: 123 },
        { name: "multi-valued", header: [requestId, requestId] },
      ])(
        "rejects a $name server request ID before the write",
        async ({ header }) => {
          response.getHeader.mockReturnValue(header);
          await expect(invoke()).rejects.toBeInstanceOf(
            InternalServerErrorException,
          );
          expect(action).not.toHaveBeenCalled();
        },
      );
    },
  );

  const cases = [
    {
      name: "GET addresses",
      mode: "requireCustomer",
      permission: P.ADDRESSES_READ.code,
      invoke: () => addressesController.findAll(identity),
      action: addressesService.findAll,
    },
    {
      name: "GET address by ID",
      mode: "requireCustomer",
      permission: P.ADDRESSES_READ.code,
      invoke: () => addressesController.findOne(identity, addressId),
      action: addressesService.findOne,
    },
    {
      name: "POST address",
      mode: "requireCustomer",
      permission: P.ADDRESSES_CREATE.code,
      invoke: () => addressesController.create(identity, addressDto),
      action: addressesService.create,
    },
    {
      name: "PATCH address",
      mode: "requireCustomer",
      permission: P.ADDRESSES_UPDATE.code,
      invoke: () =>
        addressesController.update(identity, addressId, { label: "المكتب" }),
      action: addressesService.update,
    },
    {
      name: "DELETE address",
      mode: "requireCustomer",
      permission: P.ADDRESSES_DELETE.code,
      invoke: () => addressesController.remove(identity, addressId),
      action: addressesService.remove,
    },
  ] as const;

  it.each(cases)("$name checks the required permission", async (testCase) => {
    await testCase.invoke();

    expect(access[testCase.mode]).toHaveBeenCalledWith(
      identity,
      testCase.permission,
    );

    expect(testCase.action).toHaveBeenCalledTimes(1);

    expect(testCase.action.mock.calls[0]?.[0]).toBe(userId);
  });

  it.each(cases)(
    "$name does not execute when access is denied",
    async (testCase) => {
      access[testCase.mode].mockRejectedValue(
        new BusinessException(
          "INSUFFICIENT_PERMISSIONS",
          "Insufficient permissions",
          HttpStatus.FORBIDDEN,
        ),
      );

      await expect(testCase.invoke()).rejects.toMatchObject({
        code: "INSUFFICIENT_PERMISSIONS",
      });

      expect(testCase.action).not.toHaveBeenCalled();
    },
  );
});

describe("Delivery Zone rename validation", () => {
  const pipe = new ValidationPipe({
    transform: true,
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  const name = (body: unknown) =>
    pipe.transform(body, { type: "body", metatype: RenameDeliveryZoneDto });
  const id = (value: string) =>
    pipe.transform(
      { id: value },
      { type: "param", metatype: DeliveryZoneIdParamDto },
    );

  it.each([
    ["  Damascus  ", "Damascus"],
    [
      " \u062f\u0645\u0634\u0642\n\u4e2d\u6587 ",
      "\u062f\u0645\u0634\u0642\n\u4e2d\u6587",
    ],
    ["\u{1F4E6}".repeat(100), "\u{1F4E6}".repeat(100)],
  ])(
    "accepts a trimmed, permitted Unicode name (%#)",
    async (input, expected) => {
      await expect(name({ name: input })).resolves.toEqual({ name: expected });
    },
  );

  it.each([
    {},
    { name: "" },
    { name: " \t\n" },
    { name: null },
    { name: 1 },
    { name: {} },
    { name: ["zone"] },
    { name: "a".repeat(101) },
    { name: "\u2764\ufe0f".repeat(51) },
    { name: "a", extra: true },
    { name: "z\u0000one" },
    { name: "z\udfff" },
  ])("rejects malformed or unexpected names (%#)", async (input) => {
    await expect(name(input)).rejects.toMatchObject({ status: 400 });
  });

  it.each([
    ["001", 1],
    ["2147483647", 2147483647],
  ])("accepts the positive int32 value %s", async (value, numeric) => {
    await expect(id(value)).resolves.toEqual({ id: numeric });
  });

  it.each(["0", "-1", "1.5", "2147483648", "1e2", "zone"])(
    "rejects invalid IDs (%s)",
    async (value) => {
      await expect(id(value)).rejects.toMatchObject({ status: 400 });
    },
  );
});
