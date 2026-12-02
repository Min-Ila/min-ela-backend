import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Repository } from "typeorm";

import { Governorate } from "../entities/governorate.entity.js";
import { GovernoratesService } from "./governorates.service.js";

describe("GovernoratesService", () => {
  let service: GovernoratesService;

  const repository = {
    find: vi.fn(),
    findOne: vi.fn(),
    save: vi.fn(),
  };

  function makeGovernorate(isActive = false): Governorate {
    return Object.assign(new Governorate(), {
      id: 1,
      name: "دمشق",
      code: "SY-DI",
      isActive,
      updatedAt: new Date("2026-01-01"),
    });
  }

  beforeEach(() => {
    vi.resetAllMocks();

    service = new GovernoratesService(
      repository as unknown as Repository<Governorate>,
    );
  });

  it("returns all governorates to customers", async () => {
    repository.find.mockResolvedValue([
      makeGovernorate(true),
      Object.assign(makeGovernorate(false), {
        id: 2,
        name: "ريف دمشق",
        code: "SY-RD",
      }),
    ]);

    expect(await service.findAll()).toEqual([
      { id: 1, name: "دمشق", code: "SY-DI" },
      { id: 2, name: "ريف دمشق", code: "SY-RD" },
    ]);

    expect(repository.find).toHaveBeenCalledWith({
      order: { id: "ASC" },
    });
  });

  it("returns activation status to admins", async () => {
    repository.find.mockResolvedValue([makeGovernorate(false)]);

    expect(await service.findAllForAdmin()).toMatchObject([
      { id: 1, isActive: false },
    ]);
  });

  it("changes status explicitly", async () => {
    const governorate = makeGovernorate(false);

    repository.findOne.mockResolvedValue(governorate);

    repository.save.mockImplementation(async (entity) => entity);

    const result = await service.changeStatus(1, {
      isActive: true,
    });

    expect(repository.save).toHaveBeenCalledTimes(1);

    expect(repository.save).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 1,
        isActive: true,
      }),
    );

    expect(result.isActive).toBe(true);
  });

  it("does not save when status is unchanged", async () => {
    repository.findOne.mockResolvedValue(makeGovernorate(true));

    const result = await service.changeStatus(1, {
      isActive: true,
    });

    expect(result.isActive).toBe(true);
    expect(repository.save).not.toHaveBeenCalled();
  });

  it("rejects an unknown governorate", async () => {
    repository.findOne.mockResolvedValue(null);

    await expect(
      service.changeStatus(999, { isActive: false }),
    ).rejects.toMatchObject({
      code: "GOVERNORATE_NOT_FOUND",
    });

    expect(repository.save).not.toHaveBeenCalled();
  });
});
