import { describe, expect, it } from "vitest";

import { CoverageService } from "./coverage.service.js";
import { Governorate } from "../entities/governorate.entity.js";
import { DeliveryZone } from "../entities/delivery-zone.entity.js";

describe("CoverageService", () => {
  const service = new CoverageService();

  it.each([
    { active: true, serviceable: true, expected: true },
    { active: true, serviceable: false, expected: false },
    { active: false, serviceable: true, expected: false },
    { active: false, serviceable: false, expected: false },
    { active: true, serviceable: null, expected: false },
    { active: false, serviceable: null, expected: false },
  ])(
    "governorate=$active, zone=$serviceable => $expected",
    ({ active, serviceable, expected }) => {
      const governorate = new Governorate();
      governorate.isActive = active;

      let deliveryZone: DeliveryZone | null = null;

      if (serviceable !== null) {
        deliveryZone = new DeliveryZone();
        deliveryZone.isServiceable = serviceable;
      }

      expect(
        service.isCovered({
          governorate,
          deliveryZone,
        }),
      ).toBe(expected);
    },
  );
});
