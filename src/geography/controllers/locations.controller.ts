import { Body, Controller, HttpCode, HttpStatus, Post } from "@nestjs/common";

import {
  ApiTags,
  ApiOkResponse,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiUnprocessableEntityResponse,
  ApiServiceUnavailableResponse,
} from "@nestjs/swagger";

import { AreasService } from "../services/areas.service.js";
import { ResolveLocationDto } from "../dto/resolve-location.dto.js";
import { ResolvedLocationView } from "../dto/resolved-location-view.dto.js";

@ApiTags("Locations")
@Controller("locations")
export class LocationsController {
  constructor(private readonly areasService: AreasService) {}

  // TODO: Align access policy with Auth/RBAC integration.
  @Post("resolve")
  @HttpCode(HttpStatus.OK)
  @ApiOkResponse({ type: ResolvedLocationView })
  @ApiBadRequestResponse()
  @ApiConflictResponse({
    description: "LOCATION_AMBIGUOUS",
  })
  @ApiUnprocessableEntityResponse({
    description: "LOCATION_OUTSIDE_KNOWN_AREAS",
  })
  @ApiServiceUnavailableResponse({
    description: "Location data is inconsistent",
  })
  resolve(@Body() dto: ResolveLocationDto): Promise<ResolvedLocationView> {
    return this.areasService.resolveLocation(dto);
  }
}
