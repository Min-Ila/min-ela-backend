import { ApiProperty } from '@nestjs/swagger';
import type { Area } from '../entities/area.entity.js';

export class AreaView {
  @ApiProperty({ example: '1' })
  id!: string;

  @ApiProperty({ example: 'المزة القديمة' })
  name!: string;

  @ApiProperty({ example: false })
  isCovered!: boolean;

  static from(area: Area, isCovered: boolean): AreaView {
    return {
      id: area.id,
      name: area.name,
      isCovered,
    };
  }
}
