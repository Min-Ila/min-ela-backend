import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsInt, Max, Min } from 'class-validator';

/** Candidate query contract; the delete route/permission is not enabled yet. */
export class DeleteDraftOrderQueryDto {
  @ApiProperty({ type: Number, example: 2, minimum: 1, maximum: 2147483647 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && value.length > 0 && !/\D/.test(value)
      ? Number(value)
      : value,
  )
  @IsInt()
  @Min(1)
  @Max(2147483647)
  expectedVersion!: number;
}
