import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

import {
  CATALOG_IMAGE_MIME_TYPES,
  CatalogImagePurpose,
} from '../constants/catalog-image-policy.js';
import { FileStatus } from '../enums/file-status.enum.js';

export enum FileProcessing {
  PENDING = 'PENDING',
  RETRY_SCHEDULED = 'RETRY_SCHEDULED',
  REVIEW_REQUIRED = 'REVIEW_REQUIRED',
  COMPLETE = 'COMPLETE',
}

export class FileViewDto {
  @ApiProperty({ format: 'uuid' })
  id: string;

  @ApiProperty({ enum: FileStatus })
  status: FileStatus;

  @ApiProperty({ enum: CATALOG_IMAGE_MIME_TYPES })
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

  @ApiPropertyOptional({ enum: FileProcessing })
  processing?: FileProcessing;
}
