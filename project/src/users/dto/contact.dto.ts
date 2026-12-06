import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';

import { OtpSendView } from '../../otp/otp-response.dto.js';

function lowercase({ value }: { value: unknown }) {
  return typeof value === 'string' ? value.toLowerCase() : value;
}

export class PhoneChangeStartDto {
  @ApiProperty({
    maxLength: 40,
    example: '0900000002',
    description: 'Intended new Syrian mobile number',
  })
  @IsString()
  @MaxLength(40)
  newPhone!: string;

  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Existing operation ID for a resend',
  })
  @ValidateIf((_object: object, value: unknown) => value !== undefined)
  @Transform(lowercase)
  @IsUUID('4')
  operationId?: string;
}

export class PhoneOperationDto {
  @ApiProperty({
    format: 'uuid',
    description: 'Server-issued contact operation ID',
  })
  @Transform(lowercase)
  @IsUUID('4')
  operationId!: string;
}

export class VerifyContactPhoneDto extends PhoneOperationDto {
  @ApiProperty({ pattern: '^[0-9]{6}$', maxLength: 6, example: '012345' })
  @IsString()
  @Matches(/^[0-9]{6}$/)
  @MaxLength(6)
  code!: string;
}

export class ContactSyncDto extends PartialType(VerifyContactPhoneDto, {
  skipNullProperties: false,
}) {}

export class EmailSyncStartDto extends PartialType(PhoneOperationDto, {
  skipNullProperties: false,
}) {}

export class PhoneChangeStartedView extends OtpSendView {
  @ApiProperty({ format: 'uuid' })
  operationId!: string;
}

export class EmailSyncView {
  @ApiProperty({ enum: ['updated', 'unchanged'] })
  status!: 'updated' | 'unchanged';
}

export class PhoneChangedView {
  @ApiProperty({ enum: ['updated'] })
  status!: 'updated';
}
