import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsNumber, IsOptional, Max, Min } from 'class-validator';

/** Partial update; property type/floor/elevator come from the origin snapshot. */
export class DraftPropertyDetailsDto {
  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    example: 85.5,
    minimum: 0.01,
    maximum: 99999999.99,
  })
  @IsOptional()
  @IsNumber({ allowNaN: false, allowInfinity: false, maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(99999999.99)
  areaM2?: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    example: 3,
    minimum: 0,
    maximum: 2147483647,
  })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(2147483647)
  roomsCount?: number | null;
}
