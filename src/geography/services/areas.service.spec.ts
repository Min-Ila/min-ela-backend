import { beforeEach, describe, expect, it, vi } from "vitest";
import { DataSource, EntityManager, In, Repository } from "typeorm";

import { Area } from "../entities/area.entity.js";
import { Governorate } from "../entities/governorate.entity.js";
import { DeliveryZone } from "../entities/delivery-zone.entity.js";
import type { GeographicValidator } from "../validators/geographic.validator.js";

import { AreasService } from "./areas.service.js";
import { CoverageService } from "./coverage.service.js";

describe("AreasService", () => {
  let service: AreasService;

  const areaRepository = {
    find: vi.fn(),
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
  };

  const manager = {
    getRepository: (entity: unknown) =>
      entity === Area ? areaRepository : zoneRepository,
  } as unknown as EntityManager;

  const transaction = vi.fn(
    async (work: (manager: EntityManager) => Promise<unknown>) => work(manager),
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

    transaction.mockImplementation(async (work) => work(manager));

    service = new AreasService(
      areaRepository as unknown as Repository<Area>,
      governorateRepository as unknown as Repository<Governorate>,
      { transaction } as unknown as DataSource,
      new CoverageService(),
      geographicValidator as unknown as GeographicValidator,
    );
  });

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

  it("updates only areas whose zone assignment changes", async () => {
    zoneRepository.existsBy.mockResolvedValue(true);

    areaRepository.find
      .mockResolvedValueOnce([makeArea("1", null), makeArea("2", 7)])
      .mockResolvedValueOnce([makeArea("1", 7), makeArea("2", 7)]);

    const result = await service.assignDeliveryZone({
      areaIds: ["1", "2"],
      deliveryZoneId: 7,
    });

    expect(transaction).toHaveBeenCalledTimes(1);

    expect(areaRepository.find).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        lock: { mode: "pessimistic_write" },
      }),
    );

    expect(areaRepository.update).toHaveBeenCalledTimes(1);

    expect(areaRepository.update).toHaveBeenCalledWith(
      { id: In(["1"]) },
      { deliveryZoneId: 7 },
    );

    expect(result).toHaveLength(2);
    expect(result.every((area) => area.isCovered)).toBe(true);
  });

  it("rejects an unknown delivery zone before updating", async () => {
    zoneRepository.existsBy.mockResolvedValue(false);

    await expect(
      service.assignDeliveryZone({
        areaIds: ["1"],
        deliveryZoneId: 999,
      }),
    ).rejects.toMatchObject({
      code: "DELIVERY_ZONE_NOT_FOUND",
    });

    expect(areaRepository.find).not.toHaveBeenCalled();
    expect(areaRepository.update).not.toHaveBeenCalled();
  });

  it("rejects the entire assignment if an area is missing", async () => {
    zoneRepository.existsBy.mockResolvedValue(true);

    areaRepository.find.mockResolvedValue([makeArea("1", null)]);

    await expect(
      service.assignDeliveryZone({
        areaIds: ["1", "999"],
        deliveryZoneId: 7,
      }),
    ).rejects.toMatchObject({
      code: "AREAS_NOT_FOUND",
      details: [{ areaIds: ["999"] }],
    });

    expect(areaRepository.update).not.toHaveBeenCalled();
  });

  it("does not update an unchanged assignment", async () => {
    zoneRepository.existsBy.mockResolvedValue(true);

    areaRepository.find.mockResolvedValue([makeArea("1", 7)]);

    await service.assignDeliveryZone({
      areaIds: ["1"],
      deliveryZoneId: 7,
    });

    expect(areaRepository.update).not.toHaveBeenCalled();
  });

  it("removes a zone assignment without deleting the area", async () => {
    areaRepository.find
      .mockResolvedValueOnce([makeArea("1", 7)])
      .mockResolvedValueOnce([makeArea("1", null)]);

    const result = await service.assignDeliveryZone({
      areaIds: ["1"],
      deliveryZoneId: null,
    });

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
  });
});
