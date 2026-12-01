import { HttpStatus } from "@nestjs/common";
import { beforeAll, describe, expect, it } from "vitest";

import { BusinessException } from "../../common/exceptions/business.exception.js";
import { GeographicValidator } from "./geographic.validator.js";

describe("GeographicValidator", () => {
  const validator = new GeographicValidator();

  beforeAll(async () => {
    await validator.onModuleInit();
  });

  function expectStatus(action: () => void, status: HttpStatus) {
    let thrown: unknown;

    try {
      action();
    } catch (error) {
      thrown = error;
    }

    expect(thrown).toBeInstanceOf(BusinessException);

    expect((thrown as BusinessException).getStatus()).toBe(status);
  }

  it("accepts a point inside area 1", () => {
    expect(() =>
      validator.assertPointInArea("1", 33.566883, 36.322161),
    ).not.toThrow();
  });

  it("accepts a point inside area 2", () => {
    expect(() =>
      validator.assertPointInArea("2", 33.557784, 36.319867),
    ).not.toThrow();
  });

  it("rejects a point outside the selected area", () => {
    expectStatus(
      () => validator.assertPointInArea("1", 33.557784, 36.319867),
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  });

  it("rejects invalid coordinates", () => {
    expect(() => validator.assertPointInArea("1", 100, 36)).toThrow(
      BusinessException,
    );
  });

  it("rejects an area without geographic boundaries", () => {
    expectStatus(
      () =>
        validator.assertPointInArea(
          "9223372036854775807",
          33.566883,
          36.322161,
        ),
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  });
});
