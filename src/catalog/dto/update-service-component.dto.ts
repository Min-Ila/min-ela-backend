import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, type TransformFnParams } from 'class-transformer';
import { IsString, Length, ValidateIf } from 'class-validator';

function trimString({ value }: TransformFnParams): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

export class UpdateServiceComponentDto {
  @ApiPropertyOptional({ minLength: 1, maxLength: 150 })
  @Transform(trimString)
  // Validate this field when the patch is empty so an empty body fails validation.
  @ValidateIf(
    (patch: UpdateServiceComponentDto, value: unknown) =>
      value !== undefined ||
      (patch.nameEn === undefined && patch.description === undefined),
  )
  @IsString({
    message: ({ value }) =>
      value === undefined
        ? 'Provide at least one of nameAr, nameEn, or description'
        : 'nameAr must be a string',
  })
  @Length(1, 150)
  nameAr?: string;

  @ApiPropertyOptional({ minLength: 1, maxLength: 150 })
  @Transform(trimString)
  @ValidateIf((_patch, value: unknown) => value !== undefined)
  @IsString()
  @Length(1, 150)
  nameEn?: string;

  @ApiPropertyOptional({ minLength: 1, maxLength: 2000 })
  @Transform(trimString)
  @ValidateIf((_patch, value: unknown) => value !== undefined)
  @IsString()
  @Length(1, 2000)
  description?: string;
}
