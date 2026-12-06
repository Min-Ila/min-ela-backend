import { ApiProperty } from '@nestjs/swagger';
import { RoleCode } from '../role-code.enum.js';

export class RoleResponseDto {
  @ApiProperty({
    type: Number,
    example: 1,
    description: 'Unique role identifier',
  })
  id!: number;

  @ApiProperty({
    enum: RoleCode,
    enumName: 'RoleCode',
    example: RoleCode.ADMIN,
    description: 'Unique role code',
  })
  code!: RoleCode;

  @ApiProperty({
    type: String,
    example: 'مدير النظام',
    description: 'Role display name',
  })
  name!: string;
}
