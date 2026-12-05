import { beforeEach, describe, expect, it, vi } from "vitest";
import { DataSource, EntityManager, In, Repository } from "typeorm";

import { AuditCorrelation } from "../../audit/audit-event.js";
import { ForbiddenException } from "@nestjs/common";
import type { GeographyAccessService } from "./geography-access.service.js";
import { AuditService } from "../../audit/audit.service.js";
import { Area } from "../entities/area.entity.js";
import { Governorate } from "../entities/governorate.entity.js";
import { DeliveryZone } from "../entities/delivery-zone.entity.js";
import type { GeographicValidator } from "../validators/geographic.validator.js";

import { AreasService } from "./areas.service.js";
import { CoverageService } from "./coverage.service.js";

describe("AreasService", () => {
  let service: AreasService;
  const audit = new AuditService();
  const append = vi.spyOn(audit, "append");
  const requireCurrentAdmin = vi.fn();
  const context = {
    authentication: undefined,
    actorId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    request: AuditCorrelation.fromResponse({
      getHeader: () => "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    }),
  };

  const areaRepository = {
    find: vi.fn(),
    findOne: vi.fn(),
    update: vi.fn(),
  };

  const governorateRepository = {
    existsBy: vi.fn(),
  };

  const zoneRepository = {
    existsBy: vi.fn(),
  };

  const geographicValidator = {
    assertPointInArea: vi.fn(),
    findAreaIdsForPoint: vi.fn(),
  };

  const manager = {
    getRepository: (entity: unknown) =>
      entity === Area ? areaRepository : zoneRepository,
  } as unknown as EntityManager;

  const transaction = vi.fn(
    async (
      _isolation: string,
      work: (manager: EntityManager) => Promise<unknown>,
    ) => work(manager),
  );

  function makeArea(id: string, zoneId: number | null): Area {
    const governorate = Object.assign(new Governorate(), {
      id: 1,
      name: "دمشق",
      isActive: true,
    });

    const deliveryZone =
      zoneId === null
        ? null
        : Object.assign(new DeliveryZone(), {
            id: zoneId,
            name: "Test Zone",
            isServiceable: true,
          });

    return Object.assign(new Area(), {
      id,
      name: `Area ${id}`,
      governorateId: 1,
      governorate,
      deliveryZoneId: zoneId,
      deliveryZone,
      updatedAt: new Date(),
    });
  }

  beforeEach(() => {
    vi.resetAllMocks();
    append.mockResolvedValue(undefined);
    requireCurrentAdmin.mockResolvedValue(context.actorId);

    transaction.mockImplementation(async (_isolation, work) => work(manager));

    service = new AreasService(
      areaRepository as unknown as Repository<Area>,
      governorateRepository as unknown as Repository<Governorate>,
      { transaction } as unknown as DataSource,
      new CoverageService(),
      geographicValidator as unknown as GeographicValidator,
      audit,
      { requireCurrentAdmin } as unknown as GeographyAccessService,
    );
  });

  // Governorate areas

  it("returns covered and uncovered areas", async () => {
    governorateRepository.existsBy.mockResolvedValue(true);

    areaRepository.find.mockResolvedValue([
      makeArea("1", 7),
      makeArea("2", null),
    ]);

    expect(await service.findByGovernorate(1)).toEqual([
      { id: "1", name: "Area 1", isCovered: true },
      { id: "2", name: "Area 2", isCovered: false },
    ]);
  });

  it("rejects an unknown governorate", async () => {
    governorateRepository.existsBy.mockResolvedValue(false);

    await expect(service.findByGovernorate(999)).rejects.toMatchObject({
      code: "GOVERNORATE_NOT_FOUND",
    });

    expect(areaRepository.find).not.toHaveBeenCalled();
  });

  // Delivery zone assignment

  it("updates only areas whose zone assignment changes", async () => {
    zoneRepository.existsBy.mockResolvedValue(true);

    areaRepository.find
      .mockResolvedValueOnce([makeArea("1", null), makeArea("2", 7)])
      .mockResolvedValueOnce([makeArea("1", 7), makeArea("2", 7)]);

    const result = await service.assignDeliveryZone(
      {
        areaIds: ["1", "2"],
        deliveryZoneId: 7,
      },
      context,
    );

    expect(transaction).toHaveBeenCalledTimes(1);

    expect(areaRepository.find).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        lock: { mode: "pessimistic_write" },
        order: { id: "ASC" },
      }),
    );

    expect(areaRepository.update).toHaveBeenCalledTimes(1);

    expect(areaRepository.update).toHaveBeenCalledWith(
      { id: In(["1"]) },
      { deliveryZoneId: 7 },
    );

    expect(result).toHaveLength(2);
    expect(result.every((area) => area.isCovered)).toBe(true);
    expect(append).toHaveBeenCalledExactlyOnceWith(manager, {
      principal: { type: "USER", actorId: context.actorId },
      request: context.request,
      eventCategory: "BUSINESS",
      eventVersion: 1,
      action: "AREA_DELIVERY_ZONE_ASSIGNMENT_CHANGED",
      entityType: "area",
      entityId: "1",
      beforeValue: { deliveryZoneId: null },
      afterValue: { deliveryZoneId: 7 },
    });
  });

  it("rejects an unknown delivery zone before updating", async () => {
    zoneRepository.existsBy.mockResolvedValue(false);

    await expect(
      service.assignDeliveryZone(
        {
          areaIds: ["1"],
          deliveryZoneId: 999,
        },
        context,
      ),
    ).rejects.toMatchObject({
      code: "DELIVERY_ZONE_NOT_FOUND",
    });

    expect(areaRepository.find).not.toHaveBeenCalled();
    expect(areaRepository.update).not.toHaveBeenCalled();
    expect(append).not.toHaveBeenCalled();
  });

  it("rejects the entire assignment if an area is missing", async () => {
    zoneRepository.existsBy.mockResolvedValue(true);

    areaRepository.find.mockResolvedValue([makeArea("1", null)]);

    await expect(
      service.assignDeliveryZone(
        {
          areaIds: ["1", "999"],
          deliveryZoneId: 7,
        },
        context,
      ),
    ).rejects.toMatchObject({
      code: "AREAS_NOT_FOUND",
      details: [{ areaIds: ["999"] }],
    });

    expect(areaRepository.update).not.toHaveBeenCalled();
    expect(append).not.toHaveBeenCalled();
  });

  it("does not update an unchanged assignment", async () => {
    zoneRepository.existsBy.mockResolvedValue(true);

    areaRepository.find.mockResolvedValue([makeArea("1", 7)]);

    await service.assignDeliveryZone(
      {
        areaIds: ["1"],
        deliveryZoneId: 7,
      },
      context,
    );

    expect(areaRepository.update).not.toHaveBeenCalled();
    expect(append).not.toHaveBeenCalled();
  });

  it("removes a zone assignment without deleting the area", async () => {
    areaRepository.find
      .mockResolvedValueOnce([makeArea("1", 7)])
      .mockResolvedValueOnce([makeArea("1", null)]);

    const result = await service.assignDeliveryZone(
      {
        areaIds: ["1"],
        deliveryZoneId: null,
      },
      context,
    );

    expect(zoneRepository.existsBy).not.toHaveBeenCalled();

    expect(areaRepository.update).toHaveBeenCalledWith(
      { id: In(["1"]) },
      { deliveryZoneId: null },
    );

    expect(result[0]).toMatchObject({
      id: "1",
      deliveryZoneId: null,
      isCovered: false,
    });
    expect(append).toHaveBeenCalledExactlyOnceWith(manager, {
      principal: { type: "USER", actorId: context.actorId },
      request: context.request,
      eventCategory: "BUSINESS",
      eventVersion: 1,
      action: "AREA_DELIVERY_ZONE_ASSIGNMENT_CHANGED",
      entityType: "area",
      entityId: "1",
      beforeValue: { deliveryZoneId: 7 },
      afterValue: { deliveryZoneId: null },
    });
  });

  // Location resolution

  it("resolves a covered location", async () => {
    geographicValidator.findAreaIdsForPoint.mockReturnValue(["1"]);

    areaRepository.find.mockResolvedValue([makeArea("1", 7)]);

    const result = await service.resolveLocation({
      latitude: 33.5138,
      longitude: 36.2765,
    });

    expect(geographicValidator.findAreaIdsForPoint).toHaveBeenCalledWith(
      33.5138,
      36.2765,
    );

    expect(result).toMatchObject({
      areaId: "1",
      governorateId: 1,
      isCovered: true,
    });
  });

  it("resolves an uncovered location", async () => {
    geographicValidator.findAreaIdsForPoint.mockReturnValue(["1"]);

    areaRepository.find.mockResolvedValue([makeArea("1", null)]);

    const result = await service.resolveLocation({
      latitude: 33.5138,
      longitude: 36.2765,
    });

    expect(result).toMatchObject({
      areaId: "1",
      governorateId: 1,
      isCovered: false,
    });
  });

  it("rejects a location outside known areas", async () => {
    geographicValidator.findAreaIdsForPoint.mockReturnValue([]);

    await expect(
      service.resolveLocation({
        latitude: 0,
        longitude: 0,
      }),
    ).rejects.toMatchObject({
      code: "LOCATION_OUTSIDE_KNOWN_AREAS",
    });

    expect(areaRepository.find).not.toHaveBeenCalled();
  });

  it("rejects an ambiguous location", async () => {
    geographicValidator.findAreaIdsForPoint.mockReturnValue(["1", "2"]);

    areaRepository.find.mockResolvedValue([makeArea("1", 7), makeArea("2", 7)]);

    await expect(
      service.resolveLocation({
        latitude: 33.5138,
        longitude: 36.2765,
      }),
    ).rejects.toMatchObject({
      code: "LOCATION_AMBIGUOUS",
      details: [
        expect.objectContaining({ areaId: "1" }),
        expect.objectContaining({ areaId: "2" }),
      ],
    });
  });

  it("rejects inconsistent location data", async () => {
    geographicValidator.findAreaIdsForPoint.mockReturnValue(["999"]);

    areaRepository.find.mockResolvedValue([]);

    await expect(
      service.resolveLocation({
        latitude: 33.5138,
        longitude: 36.2765,
      }),
    ).rejects.toMatchObject({
      code: "LOCATION_DATA_INCONSISTENT",
    });
  });

  // Coverage validation for Pricing and Orders

  it("returns a covered location for order creation", async () => {
    areaRepository.findOne.mockResolvedValue(makeArea("1", 7));

    const result = await service.requireCoveredLocation("1", 33.5138, 36.2765);

    expect(result).toEqual({
      areaId: "1",
      governorateId: 1,
      deliveryZoneId: 7,
      isCovered: true,
    });

    expect(geographicValidator.assertPointInArea).toHaveBeenCalledWith(
      "1",
      33.5138,
      36.2765,
    );
  });

  it("rejects an uncovered location for order creation", async () => {
    areaRepository.findOne.mockResolvedValue(makeArea("1", null));

    await expect(
      service.requireCoveredLocation("1", 33.5138, 36.2765),
    ).rejects.toMatchObject({
      code: "LOCATION_NOT_COVERED",
    });
  });

  it("rejects a disabled delivery zone", async () => {
    const area = makeArea("1", 7);

    area.deliveryZone!.isServiceable = false;

    areaRepository.findOne.mockResolvedValue(area);

    await expect(
      service.requireCoveredLocation("1", 33.5138, 36.2765),
    ).rejects.toMatchObject({
      code: "LOCATION_NOT_COVERED",
    });
  });

  it("still allows validation of uncovered saved addresses", async () => {
    areaRepository.findOne.mockResolvedValue(makeArea("1", null));

    const result = await service.validateLocation("1", 33.5138, 36.2765);

    expect(result.isCovered).toBe(false);
  });

  it("rejects an unknown area before checking coverage", async () => {
    areaRepository.findOne.mockResolvedValue(null);

    await expect(
      service.requireCoveredLocation("999", 33.5138, 36.2765),
    ).rejects.toMatchObject({
      code: "AREA_NOT_FOUND",
    });

    expect(geographicValidator.assertPointInArea).not.toHaveBeenCalled();
  });

  it("does not allow routing from an invalid location", async () => {
    areaRepository.findOne.mockResolvedValue(makeArea("1", 7));

    const error = new Error("Location outside selected area");

    geographicValidator.assertPointInArea.mockImplementation(() => {
      throw error;
    });

    await expect(service.requireCoveredLocation("1", 0, 0)).rejects.toBe(error);
  });

  it("checks the exact grant in the transaction before domain lookup", async () => {
    requireCurrentAdmin.mockRejectedValue(new ForbiddenException());
    await expect(
      service.assignDeliveryZone(
        { areaIds: ["1"], deliveryZoneId: 1 },
        context,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(requireCurrentAdmin).toHaveBeenCalledExactlyOnceWith(
      manager,
      context.authentication,
      "areas.update",
    );
    expect(zoneRepository.existsBy).not.toHaveBeenCalled();
    expect(append).not.toHaveBeenCalled();
  });

  it("reads coverage by area ID without mutating geography", async () => {
    areaRepository.findOne.mockResolvedValueOnce(makeArea("1", 1));
    await expect(service.findCoverageByAreaId("1")).resolves.toBe(true);
    expect(areaRepository.findOne).toHaveBeenCalledWith({
      where: { id: "1" },
      relations: { governorate: true, deliveryZone: true },
    });
    areaRepository.findOne.mockResolvedValueOnce(makeArea("2", null));
    await expect(service.findCoverageByAreaId("2")).resolves.toBe(false);
    areaRepository.findOne.mockResolvedValueOnce(null);
    await expect(service.findCoverageByAreaId("3")).resolves.toBeNull();
    expect(areaRepository.update).not.toHaveBeenCalled();
  });
});
