import { HttpStatus } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BusinessException } from "../../common/exceptions/business.exception.js";
import { RoutingService } from "./routing.service.js";

describe("RoutingService", () => {
  let service: RoutingService;

  const fetchMock = vi.fn<typeof fetch>();

  const pickup = {
    latitude: 33.5138,
    longitude: 36.2765,
  };

  const delivery = {
    latitude: 33.5212,
    longitude: 36.2901,
  };

  function jsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: {
        "Content-Type": "application/json",
      },
    });
  }

  async function expectBusinessError(
    promise: Promise<unknown>,
    status: HttpStatus,
  ) {
    const error = await promise.catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(BusinessException);

    expect((error as BusinessException).getStatus()).toBe(status);
  }

  beforeEach(() => {
    fetchMock.mockReset();

    vi.stubGlobal("fetch", fetchMock);

    const configService = new ConfigService({
      OSRM_BASE_URL: "http://127.0.0.1:5000",
    });

    service = new RoutingService(configService);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns road distance and duration", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        code: "Ok",
        routes: [
          {
            distance: 12500,
            duration: 1500,
          },
        ],
      }),
    );

    const result = await service.getRoute(pickup, delivery);

    expect(result).toEqual({
      distanceMeters: 12500,
      durationSeconds: 1500,
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, options] = fetchMock.mock.calls[0]!;

    expect(url instanceof URL ? url.href : url).toContain(
      "36.2765,33.5138;36.2901,33.5212",
    );

    expect(options?.signal).toBeInstanceOf(AbortSignal);
  });

  it("rejects invalid coordinates", async () => {
    await expectBusinessError(
      service.getRoute({ latitude: 100, longitude: 36 }, delivery),
      HttpStatus.BAD_REQUEST,
    );

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(["NoRoute", "NoSegment"])(
    "rejects routing failure: %s",
    async (code) => {
      fetchMock.mockResolvedValueOnce(jsonResponse({ code }, 400));

      await expectBusinessError(
        service.getRoute(pickup, delivery),
        HttpStatus.UNPROCESSABLE_ENTITY,
      );

      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
  );

  it("retries after a temporary server failure", async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({}, 503))
      .mockResolvedValueOnce(
        jsonResponse({
          code: "Ok",
          routes: [
            {
              distance: 5000,
              duration: 600,
            },
          ],
        }),
      );

    const result = await service.getRoute(pickup, delivery);

    expect(result).toEqual({
      distanceMeters: 5000,
      durationSeconds: 600,
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("fails when OSRM remains unavailable", async () => {
    fetchMock.mockRejectedValue(new Error("Connection refused"));

    await expectBusinessError(
      service.getRoute(pickup, delivery),
      HttpStatus.SERVICE_UNAVAILABLE,
    );

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("handles timeout errors", async () => {
    fetchMock.mockRejectedValue(
      new DOMException("Request timed out", "TimeoutError"),
    );

    await expectBusinessError(
      service.getRoute(pickup, delivery),
      HttpStatus.SERVICE_UNAVAILABLE,
    );

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("rejects invalid distance returned by OSRM", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        code: "Ok",
        routes: [
          {
            distance: -100,
            duration: 600,
          },
        ],
      }),
    );

    await expectBusinessError(
      service.getRoute(pickup, delivery),
      HttpStatus.SERVICE_UNAVAILABLE,
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("rejects a response without routes", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        code: "Ok",
        routes: [],
      }),
    );

    await expectBusinessError(
      service.getRoute(pickup, delivery),
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  });
});
