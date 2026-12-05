import { HttpStatus, Injectable } from '@nestjs/common';
import { BusinessException } from '../../common/exceptions/business.exception.js';
import { DemoCustomerFlowPolicy } from '../../demo/demo-customer-flow.policy.js';
import { AreasService } from '../../geography/services/areas.service.js';
import { CatalogReader } from '../catalog/catalog-reader.js';
import type {
  AvailabilityWindowView,
  AvailabilityWindowsQueryDto,
} from './availability-windows.dto.js';
import {
  assertDemoAvailabilityPhase,
  demoWindowsForDate,
} from './demo-availability-windows.js';

@Injectable()
export class AvailabilityService {
  constructor(
    private readonly demo: DemoCustomerFlowPolicy,
    private readonly catalog: CatalogReader,
    private readonly areas: AreasService,
  ) {}

  async listWindows(
    query: AvailabilityWindowsQueryDto,
  ): Promise<AvailabilityWindowView[]> {
    this.demo.assertEnabled();
    // Prevent a value outside the PostgreSQL bigint range from reaching the DB.
    if (
      !/^[1-9]\d{0,18}$/.test(query.areaId) ||
      BigInt(query.areaId) > 9223372036854775807n
    ) {
      throw new BusinessException(
        'INVALID_AREA_ID',
        'Invalid area ID.',
        HttpStatus.BAD_REQUEST,
      );
    }
    const service = await this.catalog.findServiceById(query.serviceId);
    if (!service)
      throw new BusinessException(
        'SERVICE_NOT_FOUND',
        'Service not found.',
        HttpStatus.NOT_FOUND,
      );
    if (!service.isActive)
      throw new BusinessException(
        'SERVICE_INACTIVE',
        'Service is inactive.',
        HttpStatus.CONFLICT,
      );
    assertDemoAvailabilityPhase(service.slug, query.phase);
    const covered = await this.areas.findCoverageByAreaId(query.areaId);
    if (covered === null)
      throw new BusinessException(
        'AREA_NOT_FOUND',
        'Area not found.',
        HttpStatus.NOT_FOUND,
      );
    if (!covered)
      throw new BusinessException(
        'AREA_NOT_COVERED',
        'The selected area is not covered.',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    // Read-only. A candidate window does not confirm or reserve any resource.
    return demoWindowsForDate(query.date, new Date());
  }
}
