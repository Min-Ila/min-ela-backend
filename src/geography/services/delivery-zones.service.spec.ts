import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  QueryFailedError,
  type DataSource,
  type EntityManager,
  type Repository,
} from "typeorm";

import { AuditService } from "../../audit/audit.service.js";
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
  const manager = {
    getRepository: () => repository,
  } as unknown as EntityManager;
  const dataSource = {
    transaction: async (work: (manager: EntityManager) => Promise<unknown>) =>
      work(manager),
  } as DataSource;
  const audit = new AuditService();
  const append = vi.spyOn(audit, "append");
  const context = { actorId: "local-admin", requestId: "request-1" };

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
    append.mockResolvedValue(undefined);

    repository.create.mockImplementation((data) =>
      Object.assign(new DeliveryZone(), data),
    );

    service = new DeliveryZonesService(
      repository as unknown as Repository<DeliveryZone>,
      dataSource,
      audit,
    );
  });

  it("finds a delivery zone using a minimal projection", async () => {
    repository.findOne.mockResolvedValue(makeZone(true));

    await expect(service.findById(1)).resolves.toEqual({
      id: 1,
      isServiceable: true,
    });

    expect(repository.findOne).toHaveBeenCalledExactlyOnceWith({
      where: { id: 1 },
      select: { id: true, isServiceable: true },
    });
  });

  it("returns null when a delivery zone does not exist", async () => {
    repository.findOne.mockResolvedValue(null);

    await expect(service.findById(999)).resolves.toBeNull();

    expect(repository.findOne).toHaveBeenCalledWith({
      where: { id: 999 },
      select: { id: true, isServiceable: true },
    });
  });

  it("uses the supplied transaction manager for the lookup", async () => {
    const transactionRepository = {
      findOne: vi.fn().mockResolvedValue(makeZone(false)),
    };
    const transactionManager = {
      getRepository: vi.fn().mockReturnValue(transactionRepository),
    } as unknown as EntityManager;

    await expect(service.findById(1, transactionManager)).resolves.toEqual({
      id: 1,
      isServiceable: false,
    });

    expect(transactionManager.getRepository).toHaveBeenCalledExactlyOnceWith(
      DeliveryZone,
    );
    expect(transactionRepository.findOne).toHaveBeenCalledExactlyOnceWith({
      where: { id: 1 },
      select: { id: true, isServiceable: true },
    });
    expect(repository.findOne).not.toHaveBeenCalled();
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

    const result = await service.create({ name: "Damascus Zone" }, context);

    expect(repository.create).toHaveBeenCalledWith({
      name: "Damascus Zone",
      isServiceable: false,
    });

    expect(repository.save).toHaveBeenCalledTimes(1);

    expect(result.isServiceable).toBe(false);
    expect(append).toHaveBeenCalledExactlyOnceWith(manager, {
      ...context,
      action: "DELIVERY_ZONE_CREATED",
      entityType: "delivery_zone",
      entityId: "1",
      afterValue: { name: "Damascus Zone", isServiceable: false },
    });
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
      service.create({ name: "Damascus Zone" }, context),
    ).rejects.toMatchObject({
      code: "DELIVERY_ZONE_NAME_ALREADY_EXISTS",
    });
    expect(append).not.toHaveBeenCalled();
  });

  it("propagates unexpected database errors", async () => {
    const error = new Error("Database unavailable");

    repository.save.mockRejectedValue(error);

    await expect(
      service.create({ name: "Damascus Zone" }, context),
    ).rejects.toBe(error);
    expect(append).not.toHaveBeenCalled();
  });

  it("changes zone status explicitly", async () => {
    repository.findOne.mockResolvedValue(makeZone(false));

    repository.save.mockImplementation(async (entity) => entity);

    const result = await service.changeStatus(
      1,
      { isServiceable: true },
      context,
    );

    expect(repository.findOne).toHaveBeenCalledWith({
      where: { id: 1 },
      lock: { mode: "pessimistic_write" },
    });

    expect(repository.save).toHaveBeenCalledTimes(1);

    expect(repository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 1,
        isServiceable: true,
      }),
    );

    expect(result.isServiceable).toBe(true);
    expect(append).toHaveBeenCalledExactlyOnceWith(manager, {
      ...context,
      action: "DELIVERY_ZONE_STATUS_CHANGED",
      entityType: "delivery_zone",
      entityId: "1",
      beforeValue: { isServiceable: false },
      afterValue: { isServiceable: true },
    });
  });

  it("does not save when status is unchanged", async () => {
    repository.findOne.mockResolvedValue(makeZone(true));

    const result = await service.changeStatus(
      1,
      { isServiceable: true },
      context,
    );

    expect(result.isServiceable).toBe(true);

    expect(repository.save).not.toHaveBeenCalled();
    expect(append).not.toHaveBeenCalled();
  });

  it("rejects an unknown delivery zone", async () => {
    repository.findOne.mockResolvedValue(null);

    await expect(
      service.changeStatus(999, { isServiceable: false }, context),
    ).rejects.toMatchObject({
      code: "DELIVERY_ZONE_NOT_FOUND",
    });

    expect(repository.save).not.toHaveBeenCalled();
    expect(append).not.toHaveBeenCalled();
  });
});
