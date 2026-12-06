import { ApiPropertyOptional } from '@nestjs/swagger';

import { Transform } from 'class-transformer';

import {
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class PermissionQueryDto {
  @ApiPropertyOptional({
    type: Number,
    default: 1,
    minimum: 1,
    description: 'Page number',
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && value.length > 0 && !/\D/.test(value)
      ? Number(value)
      : value,
  )
  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  page: number = 1;

  @ApiPropertyOptional({
    type: Number,
    default: 20,
    minimum: 1,
    maximum: 100,
    description: 'Number of permissions per page',
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && value.length > 0 && !/\D/.test(value)
      ? Number(value)
      : value,
  )
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 20;

  @ApiPropertyOptional({
    type: String,
    maxLength: 100,
    example: 'orders',
    description: 'Search permissions by code or name',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}
