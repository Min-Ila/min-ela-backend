import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, Max, Min } from 'class-validator';

import { OrderStatus } from '../enums/order-status.enum.js';

function parsePositiveInteger(value: unknown): unknown {
  return typeof value === 'string' && value.length > 0 && !/\D/.test(value)
    ? Number(value)
    : value;
}

/** Customer-owned list; ownership is not accepted as a query parameter. */
export class OrderQueryDto {
  @ApiPropertyOptional({ type: Number, default: 1, minimum: 1 })
  @Transform(({ value }: { value: unknown }) => parsePositiveInteger(value))
  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  page: number = 1;

  @ApiPropertyOptional({ type: Number, default: 20, minimum: 1, maximum: 100 })
  @Transform(({ value }: { value: unknown }) => parsePositiveInteger(value))
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 20;

  @ApiPropertyOptional({ enum: OrderStatus, enumName: 'OrderStatus' })
  @IsOptional()
  @IsEnum(OrderStatus)
  status?: OrderStatus;

  @ApiPropertyOptional({ type: Number, minimum: 1, maximum: 2147483647 })
  @Transform(({ value }: { value: unknown }) => parsePositiveInteger(value))
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(2147483647)
  serviceId?: number;
}
