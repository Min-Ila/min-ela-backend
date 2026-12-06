import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  NotContains,
} from 'class-validator';

/** CUS-020: reject only the currently active quote at the current order version. */
export class QuoteRejectDto {
  @ApiProperty({ example: 6, minimum: 1, maximum: 2147483647 })
  @IsInt()
  @Min(1)
  @Max(2147483647)
  expectedVersion!: number;

  @ApiPropertyOptional({
    example: 'The proposed amount is outside my budget.',
    minLength: 1,
    maxLength: 500,
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  @NotContains('\u0000')
  @Matches(/^[^\p{Cs}]+$/u)
  reason?: string;
}
