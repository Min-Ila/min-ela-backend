import { HttpStatus, Injectable, Logger } from '@nestjs/common';

import { ConfigService } from '@nestjs/config';

import { BusinessException } from '../../common/exceptions/business.exception.js';

interface Coordinates {
  latitude: number;
  longitude: number;
}

export interface RouteResult {
  distanceMeters: number;
  durationSeconds: number;
}

interface OsrmResponse {
  code?: string;
  routes?: {
    distance?: number;
    duration?: number;
  }[];
}

@Injectable()
export class RoutingService {
  private readonly logger = new Logger(RoutingService.name);

  private readonly timeoutMs = 5_000;
  private readonly maxAttempts = 2;

  constructor(private readonly configService: ConfigService) {}

  async getRoute(
    pickup: Coordinates,
    delivery: Coordinates,
  ): Promise<RouteResult> {
    this.assertCoordinates(pickup);
    this.assertCoordinates(delivery);

    const baseUrl = this.configService
      .getOrThrow<string>('OSRM_BASE_URL')
      .replace(/\/+$/, '');

    const coordinates =
      `${pickup.longitude},${pickup.latitude};` +
      `${delivery.longitude},${delivery.latitude}`;

    const url = new URL(
      `${baseUrl}/route/v1/driving/${coordinates}` +
        '?overview=false&steps=false&alternatives=false&radiuses=200;200',
    );

    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      const startedAt = Date.now();

      let response: Response | undefined;
      let payload: OsrmResponse | null;

      try {
        response = await fetch(url, {
          signal: AbortSignal.timeout(this.timeoutMs),
          redirect: 'error',
        });

        if (response.status === 429 || response.status >= 500) {
          await response.body?.cancel();

          throw new Error(`OSRM HTTP ${response.status}`);
        }

        payload = (await response.json()) as OsrmResponse | null;
      } catch (error) {
        this.logger.warn(
          `OSRM attempt ${attempt}/${this.maxAttempts} failed ` +
            `after ${Date.now() - startedAt}ms: ` +
            (error instanceof Error ? error.message : 'Unknown error'),
        );

        const permanentHttpError =
          response !== undefined &&
          response.status >= 400 &&
          response.status < 500 &&
          response.status !== 429;

        if (attempt < this.maxAttempts && !permanentHttpError) {
          await new Promise<void>((resolve) => setTimeout(resolve, 250));

          continue;
        }

        throw this.routingUnavailable();
      }

      if (payload?.code === 'NoRoute' || payload?.code === 'NoSegment') {
        this.logger.warn(`OSRM route rejected: ${payload.code}`);

        throw new BusinessException(
          'ROUTE_NOT_FOUND',
          'No routable road connection was found',
          HttpStatus.UNPROCESSABLE_ENTITY,
        );
      }

      const route = Array.isArray(payload?.routes)
        ? payload.routes[0]
        : undefined;

      if (
        !response.ok ||
        payload?.code !== 'Ok' ||
        typeof route?.distance !== 'number' ||
        !Number.isFinite(route.distance) ||
        route.distance < 0 ||
        typeof route?.duration !== 'number' ||
        !Number.isFinite(route.duration) ||
        route.duration < 0
      ) {
        this.logger.error(
          `Invalid OSRM response: HTTP ${response.status}, ` +
            `code=${payload?.code ?? 'unknown'}`,
        );

        throw this.routingUnavailable();
      }

      this.logger.log(`OSRM route resolved in ${Date.now() - startedAt}ms`);

      return {
        distanceMeters: route.distance,
        durationSeconds: route.duration,
      };
    }

    throw this.routingUnavailable();
  }

  private assertCoordinates(point: Coordinates): void {
    if (
      !Number.isFinite(point.latitude) ||
      !Number.isFinite(point.longitude) ||
      point.latitude < -90 ||
      point.latitude > 90 ||
      point.longitude < -180 ||
      point.longitude > 180
    ) {
      throw new BusinessException(
        'INVALID_COORDINATES',
        'Invalid routing coordinates',
        HttpStatus.BAD_REQUEST,
      );
    }
  }

  private routingUnavailable(): BusinessException {
    return new BusinessException(
      'ROUTING_UNAVAILABLE',
      'Road routing service is temporarily unavailable',
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }
}
