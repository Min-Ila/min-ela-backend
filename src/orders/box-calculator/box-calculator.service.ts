import { HttpStatus, Injectable } from '@nestjs/common';
import { BusinessException } from '../../common/exceptions/business.exception.js';
import { DemoCustomerFlowPolicy } from '../../demo/demo-customer-flow.policy.js';
import { CatalogReader } from '../../modules/catalog/catalog-reader.js';
import { ServiceSlug } from '../../modules/catalog/constants/service-components-by-slug.js';
import type {
  BoxCalculatorEstimateDto,
  BoxCalculatorInputDto,
} from './box-calculator.dto.js';
import { calculateBoxEstimate } from './box-calculator-estimator.js';

@Injectable()
export class BoxCalculatorService {
  constructor(
    private readonly demo: DemoCustomerFlowPolicy,
    private readonly catalog: CatalogReader,
  ) {}

  async estimate(
    input: BoxCalculatorInputDto,
  ): Promise<BoxCalculatorEstimateDto> {
    this.demo.assertEnabled();
    if (
      !Number.isInteger(input.serviceId) ||
      input.serviceId < 1 ||
      input.serviceId > 2147483647
    ) {
      throw new BusinessException(
        'INVALID_SERVICE_ID',
        'Invalid service ID.',
        HttpStatus.BAD_REQUEST,
      );
    }
    const { serviceId, ...property } = input;
    const estimate = calculateBoxEstimate(property);
    const service = await this.catalog.findServiceById(serviceId);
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
    if (
      service.slug !== ServiceSlug.BOX_RENTAL &&
      service.slug !== ServiceSlug.BOX_RENTAL_MOVING
    ) {
      throw new BusinessException(
        'BOX_CALCULATOR_NOT_APPLICABLE',
        'This calculator is available for the two box rental services.',
        HttpStatus.UNPROCESSABLE_ENTITY,
      );
    }
    return estimate;
  }
}
