import { beforeEach, describe, expect, it, vi } from "vitest";
import { QueryFailedError, Repository } from "typeorm";

import { DeliveryZone } from "../entities/delivery-zone.entity.js";
import { DeliveryZonesService } from "./delivery-zones.service.js";

describe("DeliveryZonesService", () => {
  let service: DeliveryZonesService;

  const repository = {
    find: vi.fn(),
    findOne: vi.fn(),
    create: vi.fn(),
    save: vi.fn(),
  };

  function makeZone(isServiceable = false): DeliveryZone {
    return Object.assign(new DeliveryZone(), {
      id: 1,
      name: "Damascus Zone",
      isServiceable,
      createdAt: new Date("2026-01-01"),
      updatedAt: new Date("2026-01-01"),
    });
  }

  beforeEach(() => {
    vi.resetAllMocks();

    repository.create.mockImplementation((data) =>
      Object.assign(new DeliveryZone(), data),
    );

    service = new DeliveryZonesService(
      repository as unknown as Repository<DeliveryZone>,
    );
  });

  it("returns all delivery zones", async () => {
    repository.find.mockResolvedValue([
      makeZone(false),
      Object.assign(makeZone(true), {
        id: 2,
        name: "Second Zone",
      }),
    ]);

    expect(await service.findAll()).toMatchObject([
      { id: 1, isServiceable: false },
      { id: 2, isServiceable: true },
    ]);

    expect(repository.find).toHaveBeenCalledWith({
      order: { id: "ASC" },
    });
  });

  it("creates a zone with service disabled by default", async () => {
    repository.save.mockResolvedValue(makeZone(false));

    const result = await service.create({
      name: "Damascus Zone",
    });

    expect(repository.create).toHaveBeenCalledWith({
      name: "Damascus Zone",
      isServiceable: false,
    });

    expect(repository.save).toHaveBeenCalledTimes(1);

    expect(result.isServiceable).toBe(false);
  });

  it("rejects a duplicate zone name", async () => {
    const driverError = Object.assign(new Error("Duplicate key"), {
      code: "23505",
      constraint: "UQ_03aaaa541dc091f178fcc2124d7",
    });

    repository.save.mockRejectedValue(
      new QueryFailedError("INSERT", [], driverError),
    );

    await expect(
      service.create({ name: "Damascus Zone" }),
    ).rejects.toMatchObject({
      code: "DELIVERY_ZONE_NAME_ALREADY_EXISTS",
    });
  });

  it("propagates unexpected database errors", async () => {
    const error = new Error("Database unavailable");

    repository.save.mockRejectedValue(error);

    await expect(service.create({ name: "Damascus Zone" })).rejects.toBe(error);
  });

  it("changes zone status explicitly", async () => {
    repository.findOne.mockResolvedValue(makeZone(false));

    repository.save.mockImplementation(async (entity) => entity);

    const result = await service.changeStatus(1, {
      isServiceable: true,
    });

    expect(repository.save).toHaveBeenCalledTimes(1);

    expect(repository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 1,
        isServiceable: true,
      }),
    );

    expect(result.isServiceable).toBe(true);
  });

  it("does not save when status is unchanged", async () => {
    repository.findOne.mockResolvedValue(makeZone(true));

    const result = await service.changeStatus(1, {
      isServiceable: true,
    });

    expect(result.isServiceable).toBe(true);

    expect(repository.save).not.toHaveBeenCalled();
  });

  it("rejects an unknown delivery zone", async () => {
    repository.findOne.mockResolvedValue(null);

    await expect(
      service.changeStatus(999, {
        isServiceable: false,
      }),
    ).rejects.toMatchObject({
      code: "DELIVERY_ZONE_NOT_FOUND",
    });

    expect(repository.save).not.toHaveBeenCalled();
  });
});
