import { ApiProperty } from "@nestjs/swagger";

import type { Area } from "../entities/area.entity.js";

export class ResolvedLocationView {
  @ApiProperty({ example: "2" })
  areaId!: string;

  @ApiProperty({ example: "برزة البلد" })
  areaName!: string;

  @ApiProperty({ example: 1 })
  governorateId!: number;

  @ApiProperty({ example: "دمشق" })
  governorateName!: string;

  @ApiProperty({ example: false })
  isCovered!: boolean;

  static from(area: Area, isCovered: boolean): ResolvedLocationView {
    return {
      areaId: area.id,
      areaName: area.name,
      governorateId: area.governorateId,
      governorateName: area.governorate.name,
      isCovered,
    };
  }
}
