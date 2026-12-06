import { ApiProperty } from '@nestjs/swagger';

export class PermissionResponseDto {
  @ApiProperty({
    type: Number,
    example: 10,
    description: 'Unique permission identifier',
  })
  id!: number;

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
}
