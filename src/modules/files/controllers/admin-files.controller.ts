import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseFilePipe,
  ParseUUIDPipe,
  Post,
  Req,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiExtraModels,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  getSchemaPath,
} from '@nestjs/swagger';

import { JwtAuthGuard } from '../../../auth/jwt-auth.guard.js';
import { PermissionRegistry } from '../../../permissions/permission-registry.js';
import { MAX_CATALOG_IMAGE_BYTES } from '../constants/catalog-image-policy.js';
import { DeleteCatalogImageDto } from '../dto/delete-catalog-image.dto.js';
import { FileViewDto } from '../dto/file-view.dto.js';
import { UploadCatalogImageDto } from '../dto/upload-catalog-image.dto.js';
import { UploadIntentDto } from '../dto/upload-intent.dto.js';
import { FilesService } from '../services/files.service.js';
import { AdminFilesGuard, RequireFilePermission } from './admin-files.guard.js';
import type { AdminFilesRequest } from './admin-files.guard.js';

@ApiTags('Admin - Files')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Authentication required' })
@ApiForbiddenResponse({
  description: 'Verified MFA and file permission required',
})
@ApiServiceUnavailableResponse({
  description: 'Required file integration is unavailable',
})
@ApiExtraModels(UploadCatalogImageDto)
@UseGuards(JwtAuthGuard, AdminFilesGuard)
@Controller({ path: 'admin/files', version: '1' })
export class AdminFilesController {
  constructor(private readonly files: FilesService) {}

  @Post('uploads')
  @RequireFilePermission(PermissionRegistry.FILES_UPLOAD.code)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      allOf: [
        { $ref: getSchemaPath(UploadCatalogImageDto) },
        {
          type: 'object',
          required: ['file'],
          properties: { file: { type: 'string', format: 'binary' } },
        },
      ],
    },
  })
  @ApiCreatedResponse({ type: UploadIntentDto })
  @UseInterceptors(
    FileInterceptor('file', {
      limits: {
        files: 1,
        fileSize: MAX_CATALOG_IMAGE_BYTES,
        fields: 4,
        fieldNameSize: 64,
        fieldSize: 256,
      },
    }),
  )
  upload(
    @UploadedFile(new ParseFilePipe()) file: { buffer: Buffer },
    @Body() input: UploadCatalogImageDto,
    @Req() request: AdminFilesRequest,
  ): Promise<UploadIntentDto> {
    return this.files.uploadCatalogImage(
      file.buffer,
      input,
      request.fileActor.userId,
    );
  }

  @Post(':fileId/finalize')
  @HttpCode(HttpStatus.OK)
  @RequireFilePermission(PermissionRegistry.FILES_FINALIZE.code)
  @ApiOkResponse({ type: FileViewDto })
  finalize(
    @Param('fileId', ParseUUIDPipe) fileId: string,
  ): Promise<FileViewDto> {
    return this.files.finalizeCatalogImage(fileId);
  }

  @Get(':fileId')
  @RequireFilePermission(PermissionRegistry.FILES_READ.code)
  @ApiOkResponse({ type: FileViewDto })
  getFile(
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @Req() request: AdminFilesRequest,
  ): Promise<FileViewDto> {
    return this.files.getAdminFileView(fileId, request.fileActor);
  }

  @Delete(':fileId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequireFilePermission(PermissionRegistry.FILES_DELETE.code)
  @ApiNoContentResponse({ description: 'File logically deleted' })
  delete(
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @Body() input: DeleteCatalogImageDto,
    @Req() request: AdminFilesRequest,
  ): Promise<void> {
    return this.files.deleteCatalogImage(
      fileId,
      input.reason,
      request.fileActor,
    );
  }
}
