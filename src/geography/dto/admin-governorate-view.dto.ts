import { ApiProperty } from "@nestjs/swagger";

import type { Governorate } from "../entities/governorate.entity.js";

export class AdminGovernorateView {
  @ApiProperty({ example: 1 })
  id!: number;

  @ApiProperty({ example: "دمشق" })
  name!: string;

  @ApiProperty({ example: "SY-DI" })
  code!: string;

  @ApiProperty({ example: false })
  isActive!: boolean;

  @ApiProperty()
  updatedAt!: Date;

  static from(governorate: Governorate): AdminGovernorateView {
    return {
      id: governorate.id,
      name: governorate.name,
      code: governorate.code,
      isActive: governorate.isActive,
      updatedAt: governorate.updatedAt,
    };
  }
}
