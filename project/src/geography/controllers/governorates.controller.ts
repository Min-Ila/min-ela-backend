import { Controller, Get } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Public } from '../../auth/access-policy.js';

import { GovernorateView } from '../dto/governorate-view.dto.js';
import { GovernoratesService } from '../services/governorates.service.js';

@ApiTags('Governorates')
@Controller('governorates')
export class GovernoratesController {
  constructor(private readonly governoratesService: GovernoratesService) {}

  @Get()
  @Public()
  @ApiOkResponse({ type: GovernorateView, isArray: true })
  findAll(): Promise<GovernorateView[]> {
    return this.governoratesService.findAll();
  }
}
