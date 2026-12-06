import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsNotEmpty, IsString, Matches, MaxLength } from 'class-validator';

export class RenameDeliveryZoneDto {
  @ApiProperty({ maxLength: 100 })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  // Match the storage limit as well as the create DTO's validator.js length rule.
  // oxlint-disable-next-line eslint/no-control-regex -- Zone names reject NUL and surrogates.
  @Matches(/^[^\u0000\p{Cs}]{1,100}$/u, {
    message: 'name must contain up to 100 valid Unicode characters',
  })
  name!: string;
}
