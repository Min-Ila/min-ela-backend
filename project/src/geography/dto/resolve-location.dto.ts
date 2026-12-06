import { PickType } from '@nestjs/swagger';

import { CreateAddressDto } from './create-address.dto.js';

export class ResolveLocationDto extends PickType(CreateAddressDto, [
  'latitude',
  'longitude',
] as const) {}
