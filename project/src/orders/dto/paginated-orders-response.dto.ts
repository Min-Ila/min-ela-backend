import { ApiProperty } from '@nestjs/swagger';
import { OrderSummaryResponseDto } from './order-summary-response.dto.js';

export class PaginatedOrdersResponseDto {
  @ApiProperty({ type: [OrderSummaryResponseDto] })
  items!: OrderSummaryResponseDto[];

  @ApiProperty({ example: 4 })
  total!: number;

  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  limit!: number;

  @ApiProperty({ example: 1 })
  totalPages!: number;
}
