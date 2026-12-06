import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsInt, Max, Min } from 'class-validator';

function parsePositiveInteger(value: unknown): unknown {
  return typeof value === 'string' && value.length > 0 && !/\\D/.test(value)
    ? Number(value)
    : value;
}

/** CUS-017 pagination; response remains the contract's QuoteView[] array. */
export class QuoteHistoryQueryDto {
  @ApiPropertyOptional({ type: Number, default: 1, minimum: 1 })
  @Transform(({ value }: { value: unknown }) => parsePositiveInteger(value))
  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  page: number = 1;

  @ApiPropertyOptional({ type: Number, default: 20, minimum: 1, maximum: 100 })
  @Transform(({ value }: { value: unknown }) => parsePositiveInteger(value))
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 20;
}
