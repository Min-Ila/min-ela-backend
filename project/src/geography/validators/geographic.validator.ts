import { HttpStatus, Injectable, Logger, OnModuleInit } from '@nestjs/common';

import { readFile } from 'node:fs/promises';
import { booleanPointInPolygon } from '@turf/boolean-point-in-polygon';

import type {
  Feature,
  FeatureCollection,
  Polygon,
  MultiPolygon,
} from 'geojson';

import { BusinessException } from '../../common/exceptions/business.exception.js';

interface AreaBoundaryProperties {
  areaId: string;
  sourceId: string;
}

type AreaBoundary = Feature<Polygon | MultiPolygon, AreaBoundaryProperties>;

@Injectable()
export class GeographicValidator implements OnModuleInit {
  private readonly logger = new Logger(GeographicValidator.name);

  private boundaries = new Map<string, AreaBoundary>();

  async onModuleInit(): Promise<void> {
    const file = new URL('../data/areas.geojson', import.meta.url);

    const content = await readFile(file, 'utf8');

    const collection = JSON.parse(content) as FeatureCollection<
      Polygon | MultiPolygon,
      AreaBoundaryProperties
    >;

    if (
      collection.type !== 'FeatureCollection' ||
      !Array.isArray(collection.features) ||
      collection.features.length === 0
    ) {
      throw new Error('Invalid area boundaries GeoJSON file');
    }

    const boundaries = new Map<string, AreaBoundary>();

    for (const feature of collection.features) {
      const areaId = feature.properties?.areaId;

      if (
        typeof areaId !== 'string' ||
        !/^[1-9]\d*$/.test(areaId) ||
        feature.id !== areaId
      ) {
        throw new Error('Invalid area ID in GeoJSON');
      }

      if (
        !feature.geometry ||
        !['Polygon', 'MultiPolygon'].includes(feature.geometry.type) ||
        !Array.isArray(feature.geometry.coordinates) ||
        feature.geometry.coordinates.length === 0
      ) {
        throw new Error(`Invalid geometry for area ${areaId}`);
      }

      if (boundaries.has(areaId)) {
        throw new Error(`Duplicate boundary for area ${areaId}`);
      }

      boundaries.set(areaId, feature);
    }

    this.boundaries = boundaries;

    this.logger.log(`Loaded ${this.boundaries.size} area boundaries`);
  }

  assertPointInArea(areaId: string, latitude: number, longitude: number): void {
    if (
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      latitude < -90 ||
      latitude > 90 ||
      longitude < -180 ||
      longitude > 180
    ) {
      throw new BusinessException(
        'INVALID_COORDINATES',
        'Invalid latitude or longitude',
        HttpStatus.BAD_REQUEST,
      );
    }

    const boundary = this.boundaries.get(areaId);

    if (!boundary) {
      this.logger.error(`Missing boundary for area ${areaId}`);

      throw new BusinessException(
        'AREA_BOUNDARY_UNAVAILABLE',
        'Area boundary is unavailable',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    const isInside = booleanPointInPolygon([longitude, latitude], boundary, {
      ignoreBoundary: false,
    });

    if (!isInside) {
      throw new BusinessException(
        'LOCATION_OUTSIDE_AREA',
        'The coordinates are outside the selected area',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
  }
  findAreaIdsForPoint(latitude: number, longitude: number): string[] {
    if (
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      latitude < -90 ||
      latitude > 90 ||
      longitude < -180 ||
      longitude > 180
    ) {
      throw new BusinessException(
        'INVALID_COORDINATES',
        'Invalid coordinates',
        HttpStatus.BAD_REQUEST,
      );
    }

    const matchedIds: string[] = [];

    for (const [areaId, boundary] of this.boundaries) {
      if (
        booleanPointInPolygon([longitude, latitude], boundary, {
          ignoreBoundary: false,
        })
      ) {
        matchedIds.push(areaId);
      }
    }

    return matchedIds;
  }
}
