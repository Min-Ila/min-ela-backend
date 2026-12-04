import { ApiProperty } from '@nestjs/swagger';
import { IsInt, Max, Min } from 'class-validator';

/** CUS-016: optimistic version of the customer's current order. */
export class QuoteRequestDto {
  @ApiProperty({ example: 5, minimum: 1, maximum: 2147483647 })
  @IsInt()
  @Min(1)
  @Max(2147483647)
  expectedVersion!: number;
}
