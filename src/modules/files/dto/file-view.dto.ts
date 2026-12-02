import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import { CatalogImagePurpose } from '../constants/catalog-image-policy.js';
import { FileStatus } from '../enums/file-status.enum.js';
import type { FileView } from '../services/files.service.js';

export class FileViewDto implements FileView {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: FileStatus })
  status: FileStatus;

  @ApiProperty()
  mimeType: string;

  @ApiProperty({ type: 'integer' })
  sizeBytes: number;

  @ApiProperty({ enum: CatalogImagePurpose })
  purpose: string;

  @ApiPropertyOptional({
    format: 'uri',
    description: 'Authorized link valid for 15 minutes',
  })
  viewUrl?: string;
}
