import { ApiProperty } from '@nestjs/swagger';

import { PermissionResponseDto } from './permission-response.dto.js';

export class PaginatedPermissionsResponseDto {
  @ApiProperty({
    type: [PermissionResponseDto],
    description: 'Permissions returned on the current page',
  })
  items!: PermissionResponseDto[];

  @ApiProperty({
    type: Number,
    example: 45,
    description: 'Total number of matching permissions',
  })
  total!: number;

  @ApiProperty({
    type: Number,
    example: 1,
    description: 'Current page number',
  })
  page!: number;

  @ApiProperty({
    type: Number,
    example: 20,
    description: 'Maximum number of items per page',
  })
  limit!: number;

  @ApiProperty({
    type: Number,
    example: 3,
    description: 'Total number of available pages',
  })
  totalPages!: number;
}
