import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpStatus } from "@nestjs/common";
import {
  DataSource,
  EntityManager,
  QueryFailedError,
  Repository,
} from "typeorm";

import { BusinessException } from "../../common/exceptions/business.exception.js";

import { Address } from "../entities/address.entity.js";
import { Area } from "../entities/area.entity.js";
import { Governorate } from "../entities/governorate.entity.js";
import { DeliveryZone } from "../entities/delivery-zone.entity.js";

import { ElevatorType, PropertyType } from "../constants/address.enums.js";

import { CreateAddressDto } from "../dto/create-address.dto.js";

import { AddressesService } from "./addresses.service.js";
import type { AreasService } from "./areas.service.js";
import { CoverageService } from "./coverage.service.js";

describe("AddressesService", () => {
  let service: AddressesService;

  const userId = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";

  const addressId = "11111111-1111-4111-8111-111111111111";

  const addressRepository = {
    find: vi.fn(),
    findOne: vi.fn(),
    create: vi.fn(),
    save: vi.fn(),
    delete: vi.fn(),
  };

  const areasService = {
    validateLocation: vi.fn(),
  };

  const manager = {
    getRepository: () => addressRepository,
  } as unknown as EntityManager;

  const transaction = vi.fn(
    async (work: (manager: EntityManager) => Promise<unknown>) => work(manager),
  );

  const createDto: CreateAddressDto = {
    areaId: "1",
    label: "المنزل",
    addressLine: "الشارع الرئيسي",
    building: "بناء 10",
    floorNo: 2,
    elevatorType: ElevatorType.PASSENGER,
    propertyType: PropertyType.APARTMENT,
    latitude: 33.513807,
    longitude: 36.276528,
    accessNotes: "بجانب الصيدلية",
  };

  function makeAddress(
    covered = true,
    overrides: Partial<Address> = {},
  ): Address {
    const governorate = Object.assign(new Governorate(), {
      id: 1,
      name: "دمشق",
      isActive: true,
    });

    const deliveryZone = Object.assign(new DeliveryZone(), {
      id: 7,
      name: "Test Zone",
      isServiceable: covered,
    });

    const area = Object.assign(new Area(), {
      id: "1",
      name: "المزة",
      governorateId: 1,
      governorate,
      deliveryZoneId: 7,
      deliveryZone,
    });

    return Object.assign(new Address(), {
      ...createDto,
      id: addressId,
      userId,
      area,
      createdAt: new Date(),
      updatedAt: new Date(),
      ...overrides,
    });
  }

  beforeEach(() => {
    vi.resetAllMocks();

    transaction.mockImplementation(async (work) => work(manager));

    addressRepository.create.mockImplementation((data: Partial<Address>) =>
      Object.assign(new Address(), data),
    );

    addressRepository.save.mockImplementation(async (address: Address) =>
      Object.assign(address, { id: addressId }),
    );

    areasService.validateLocation.mockResolvedValue({
      areaId: "1",
      governorateId: 1,
      deliveryZoneId: 7,
      isCovered: true,
    });

    service = new AddressesService(
      addressRepository as unknown as Repository<Address>,
      areasService as unknown as AreasService,
      new CoverageService(),
      { transaction } as unknown as DataSource,
    );
  });

  // Read addresses

  it("returns only addresses belonging to the current user", async () => {
    addressRepository.find.mockResolvedValue([makeAddress()]);

    const result = await service.findAll(userId);

    expect(addressRepository.find).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userId },
      }),
    );

    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      id: addressId,
      areaId: "1",
      isCovered: true,
    });
  });

  it("returns an owned address", async () => {
    addressRepository.findOne.mockResolvedValue(makeAddress());

    const result = await service.findOne(userId, addressId);

    expect(addressRepository.findOne).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: addressId, userId },
      }),
    );

    expect(result.id).toBe(addressId);
    expect(result).not.toHaveProperty("userId");
    expect(result).not.toHaveProperty("deliveryZoneId");
  });

  it("rejects an address not owned by the user", async () => {
    addressRepository.findOne.mockResolvedValue(null);

    await expect(service.findOne(userId, addressId)).rejects.toMatchObject({
      code: "ADDRESS_NOT_FOUND",
    });
  });

  it("rejects a missing user identity", async () => {
    await expect(service.findAll("")).rejects.toMatchObject({
      code: "UNAUTHENTICATED",
    });

    expect(addressRepository.find).not.toHaveBeenCalled();
  });

  it("rejects an invalid address ID", async () => {
    await expect(service.findOne(userId, "invalid")).rejects.toMatchObject({
      code: "INVALID_ADDRESS_ID",
    });

    expect(addressRepository.findOne).not.toHaveBeenCalled();
  });

  // Create addresses

  it.each([true, false])(
    "creates an address when coverage is %s",
    async (isCovered) => {
      areasService.validateLocation.mockResolvedValue({
        areaId: "1",
        governorateId: 1,
        deliveryZoneId: 7,
        isCovered,
      });

      addressRepository.findOne.mockResolvedValue(makeAddress(isCovered));

      const result = await service.create(userId, createDto);

      expect(areasService.validateLocation).toHaveBeenCalledWith(
        createDto.areaId,
        createDto.latitude,
        createDto.longitude,
      );

      expect(addressRepository.create).toHaveBeenCalledWith(
        expect.objectContaining({
          userId,
          areaId: "1",
        }),
      );

      expect(addressRepository.save).toHaveBeenCalledTimes(1);

      expect(result.isCovered).toBe(isCovered);
    },
  );

  it("uses the trusted user ID instead of a supplied owner", async () => {
    const maliciousDto = {
      ...createDto,
      userId: "22222222-2222-4222-8222-222222222222",
    };

    addressRepository.findOne.mockResolvedValue(makeAddress());

    await service.create(userId, maliciousDto);

    expect(addressRepository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        userId,
      }),
    );
  });

  it("rejects invalid geographic coordinates before saving", async () => {
    areasService.validateLocation.mockRejectedValue(
      new BusinessException(
        "LOCATION_OUTSIDE_AREA",
        "Location is outside the selected area",
        HttpStatus.UNPROCESSABLE_ENTITY,
      ),
    );

    await expect(service.create(userId, createDto)).rejects.toMatchObject({
      code: "LOCATION_OUTSIDE_AREA",
    });

    expect(addressRepository.save).not.toHaveBeenCalled();
  });

  // Update addresses

  it("validates the final coordinates during partial updates", async () => {
    const newLatitude = 33.514;

    addressRepository.findOne
      .mockResolvedValueOnce(makeAddress())
      .mockResolvedValueOnce(
        makeAddress(true, {
          latitude: newLatitude,
          building: null,
        }),
      );

    const result = await service.update(userId, addressId, {
      latitude: newLatitude,
      building: null,
    });

    expect(transaction).toHaveBeenCalledTimes(1);

    expect(addressRepository.findOne).toHaveBeenNthCalledWith(1, {
      where: { id: addressId, userId },
      lock: { mode: "pessimistic_write" },
    });

    expect(areasService.validateLocation).toHaveBeenCalledWith(
      "1",
      newLatitude,
      createDto.longitude,
    );

    expect(addressRepository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        latitude: newLatitude,
        building: null,
        userId,
      }),
    );

    expect(result.building).toBeNull();
    expect(result.latitude).toBe(newLatitude);
  });

  it("cannot update another user's address", async () => {
    addressRepository.findOne.mockResolvedValue(null);

    await expect(
      service.update(userId, addressId, {
        label: "المكتب",
      }),
    ).rejects.toMatchObject({
      code: "ADDRESS_NOT_FOUND",
    });

    expect(areasService.validateLocation).not.toHaveBeenCalled();

    expect(addressRepository.save).not.toHaveBeenCalled();
  });

  it("does not save an invalid location update", async () => {
    addressRepository.findOne.mockResolvedValue(makeAddress());

    areasService.validateLocation.mockRejectedValue(
      new BusinessException(
        "LOCATION_OUTSIDE_AREA",
        "Location is outside the selected area",
        HttpStatus.UNPROCESSABLE_ENTITY,
      ),
    );

    await expect(
      service.update(userId, addressId, {
        latitude: 0,
      }),
    ).rejects.toMatchObject({
      code: "LOCATION_OUTSIDE_AREA",
    });

    expect(addressRepository.save).not.toHaveBeenCalled();
  });

  // Delete addresses

  it("deletes only an address owned by the user", async () => {
    addressRepository.delete.mockResolvedValue({
      affected: 1,
    });

    await service.remove(userId, addressId);

    expect(addressRepository.delete).toHaveBeenCalledWith({
      id: addressId,
      userId,
    });
  });

  it("rejects deletion of an address not owned by the user", async () => {
    addressRepository.delete.mockResolvedValue({
      affected: 0,
    });

    await expect(service.remove(userId, addressId)).rejects.toMatchObject({
      code: "ADDRESS_NOT_FOUND",
    });
  });

  it("rejects deletion when the address is referenced", async () => {
    const error = new QueryFailedError(
      "DELETE FROM addresses",
      [],
      Object.assign(new Error("Foreign key violation"), {
        code: "23503",
      }),
    );

    addressRepository.delete.mockRejectedValue(error);

    await expect(service.remove(userId, addressId)).rejects.toMatchObject({
      code: "ADDRESS_IN_USE",
    });
  });
});
