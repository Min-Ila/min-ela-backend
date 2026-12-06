import { ApiProperty } from '@nestjs/swagger';

import { RoleResponseDto } from './role-response.dto.js';
import { PermissionGrantResponseDto } from './permission-grant-response.dto.js';

export class RolePermissionsResponseDto {
  @ApiProperty({
    type: RoleResponseDto,
    description: 'Role information',
  })
  role!: RoleResponseDto;

  @ApiProperty({
    type: [PermissionGrantResponseDto],
    description: 'Permissions granted to the role',
  })
  permissions!: PermissionGrantResponseDto[];
}
