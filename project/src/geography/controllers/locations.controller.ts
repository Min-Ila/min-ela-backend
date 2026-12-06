import {
  Body,
  Controller,
  Header,
  HttpCode,
  HttpStatus,
  Post,
} from '@nestjs/common';

import {
  ApiTags,
  ApiOperation,
  ApiOkResponse,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiPayloadTooLargeResponse,
  ApiTooManyRequestsResponse,
  ApiUnprocessableEntityResponse,
  ApiServiceUnavailableResponse,
} from '@nestjs/swagger';
import { Public } from '../../auth/access-policy.js';
import { RateLimit } from '../../auth/http-rate-limiter.js';

import { AreasService } from '../services/areas.service.js';
import { ResolveLocationDto } from '../dto/resolve-location.dto.js';
import { ResolvedLocationView } from '../dto/resolved-location-view.dto.js';

@ApiTags('Locations')
@Controller('locations')
export class LocationsController {
  constructor(private readonly areasService: AreasService) {}

  @Post('resolve')
  @Public()
  @RateLimit('location-resolve')
  @HttpCode(HttpStatus.OK)
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary:
      'Resolve a map pin against public area boundaries without saving an address',
  })
  @ApiOkResponse({ type: ResolvedLocationView })
  @ApiBadRequestResponse()
  @ApiConflictResponse({
    description: 'LOCATION_AMBIGUOUS',
  })
  @ApiPayloadTooLargeResponse({ description: 'PAYLOAD_TOO_LARGE' })
  @ApiUnprocessableEntityResponse({
    description: 'LOCATION_OUTSIDE_KNOWN_AREAS',
  })
  @ApiServiceUnavailableResponse({
    description: 'LOCATION_DATA_INCONSISTENT or RATE_LIMIT_SERVICE_UNAVAILABLE',
  })
  @ApiTooManyRequestsResponse({
    description: 'RATE_LIMITED',
    headers: {
      'Retry-After': {
        description: 'Seconds remaining in the rate-limit window',
        schema: { type: 'integer' },
      },
    },
  })
  resolve(@Body() dto: ResolveLocationDto): Promise<ResolvedLocationView> {
    return this.areasService.resolveLocation(dto);
  }
}
