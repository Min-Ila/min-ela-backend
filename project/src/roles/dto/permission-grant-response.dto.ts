import { ApiProperty } from '@nestjs/swagger';

import { PermissionScope } from '../permission-scope.enum.js';

export class PermissionGrantResponseDto {
  @ApiProperty({
    type: Number,
    example: 10,
    description: 'Unique permission identifier',
  })
  permissionId!: number;

  @ApiProperty({
    type: String,
    example: 'orders.read',
    description: 'Unique permission code',
  })
  code!: string;

  @ApiProperty({
    type: String,
    example: 'عرض الطلبات',
    description: 'Permission display name',
  })
  name!: string;

  @ApiProperty({
    enum: PermissionScope,
    enumName: 'PermissionScope',
    example: PermissionScope.OWN,
    description: 'Granted resource access scope',
  })
  scope!: PermissionScope;
}
