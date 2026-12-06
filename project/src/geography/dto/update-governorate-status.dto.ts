import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';

export class UpdateGovernorateStatusDto {
  @ApiProperty({
    description: 'Enable or disable service coverage for the governorate',
  })
  @IsBoolean()
  isActive!: boolean;
}
