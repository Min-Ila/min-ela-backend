import { ApiProperty } from '@nestjs/swagger';
import type { Governorate } from '../entities/governorate.entity.js';

export class GovernorateView {
  @ApiProperty({ example: 1 })
  id!: number;

  @ApiProperty({ example: 'دمشق' })
  name!: string;

  @ApiProperty({ example: 'SY-DI' })
  code!: string;

  static from(governorate: Governorate): GovernorateView {
    return {
      id: governorate.id,
      name: governorate.name,
      code: governorate.code,
    };
  }
}
