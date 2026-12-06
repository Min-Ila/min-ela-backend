import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ValidateIf, IsString, Matches, MaxLength } from 'class-validator';

import { ProfileNames } from '../../users/dto/account.dto.js';

export class RegistrationStatusDto {
  @ApiPropertyOptional({
    maxLength: 40,
    example: '0900000001',
    description: 'Syrian mobile number',
  })
  @ValidateIf((_object: object, value: unknown) => value !== undefined)
  @IsString()
  @MaxLength(40)
  phone?: string;
}

export class RegistrationPhoneDto {
  @ApiProperty({
    maxLength: 40,
    example: '0900000001',
    description: 'Syrian mobile number',
  })
  @IsString()
  @MaxLength(40)
  phone!: string;
}

export class VerifyRegistrationPhoneDto extends RegistrationPhoneDto {
  @ApiProperty({ pattern: '^[0-9]{6}$', maxLength: 6, example: '012345' })
  @IsString()
  @Matches(/^[0-9]{6}$/)
  @MaxLength(6)
  code!: string;
}

export class ProvisionCustomerDto extends ProfileNames {
  @ApiProperty({
    maxLength: 40,
    example: '0900000001',
    description: 'Previously verified Syrian mobile number',
  })
  @IsString()
  @MaxLength(40)
  phone!: string;
}

export class RegistrationStatusView {
  @ApiProperty({
    enum: [
      'EMAIL_VERIFICATION_REQUIRED',
      'PHONE_VERIFICATION_REQUIRED',
      'READY_TO_PROVISION',
      'COMPLETED',
    ],
  })
  status!: string;
}
