import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpStatus, InternalServerErrorException } from "@nestjs/common";
import type { Response } from "express";

import { BusinessException } from "../../common/exceptions/business.exception.js";
import type { JwtIdentity } from "../../auth/jwt-identity.interface.js";

import { PermissionRegistry as P } from "../../permissions/permission-registry.js";

import { AdminGovernoratesController } from "./admin-governorates.controller.js";
import { DeliveryZonesController } from "./delivery-zones.controller.js";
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
    requireAdmin: vi.fn(),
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
    accessService,
  );

  const zonesController = new DeliveryZonesController(
    deliveryZonesService as unknown as DeliveryZonesService,
    accessService,
  );

  const areasController = new AdminAreasController(
    areasService as unknown as AreasService,
    accessService,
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

    access.requireAdmin.mockResolvedValue(userId);
    access.requireCustomer.mockResolvedValue(userId);
    response.getHeader.mockReturnValue(requestId);
  });

  const cases = [
    {
      name: "GET admin governorates",
      mode: "requireAdmin",
      permission: P.GOVERNORATES_READ.code,
      invoke: () => governoratesController.findAll(identity),
      action: governoratesService.findAllForAdmin,
    },
    {
      name: "PATCH governorate status",
      mode: "requireAdmin",
      permission: P.GOVERNORATES_UPDATE.code,
      invoke: () =>
        governoratesController.changeStatus(
          identity,
          { id: 1 },
          { isActive: true },
          httpResponse,
        ),
      action: governoratesService.changeStatus,
      audited: true,
    },
    {
      name: "GET delivery zones",
      mode: "requireAdmin",
      permission: P.DELIVERY_ZONES_READ.code,
      invoke: () => zonesController.findAll(identity),
      action: deliveryZonesService.findAll,
    },
    {
      name: "POST delivery zone",
      mode: "requireAdmin",
      permission: P.DELIVERY_ZONES_CREATE.code,
      invoke: () =>
        zonesController.create(identity, { name: "دمشق الكبرى" }, httpResponse),
      action: deliveryZonesService.create,
      audited: true,
    },
    {
      name: "PATCH delivery zone status",
      mode: "requireAdmin",
      permission: P.DELIVERY_ZONES_UPDATE.code,
      invoke: () =>
        zonesController.changeStatus(
          identity,
          { id: 1 },
          { isServiceable: true },
          httpResponse,
        ),
      action: deliveryZonesService.changeStatus,
      audited: true,
    },
    {
      name: "GET admin areas",
      mode: "requireAdmin",
      permission: P.AREAS_READ.code,
      invoke: () => areasController.findAll(identity),
      action: areasService.findAllForAdmin,
    },
    {
      name: "PATCH area delivery zone",
      mode: "requireAdmin",
      permission: P.AREAS_UPDATE.code,
      invoke: () =>
        areasController.assignDeliveryZone(
          identity,
          {
            areaIds: ["1"],
            deliveryZoneId: 1,
          },
          httpResponse,
        ),
      action: areasService.assignDeliveryZone,
      audited: true,
    },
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

    if (testCase.mode === "requireCustomer") {
      expect(testCase.action.mock.calls[0]?.[0]).toBe(userId);
    }
    if ("audited" in testCase) {
      expect(response.getHeader).toHaveBeenCalledWith("x-request-id");
      expect(testCase.action.mock.calls[0]?.at(-1)).toEqual({
        actorId: userId,
        requestId,
      });
    }
  });

  describe.each(cases.filter((testCase) => "audited" in testCase))(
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
