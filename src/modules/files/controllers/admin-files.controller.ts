import { RequireAdminRelease } from '../../../admin/admin-release.js';
import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseFilePipe,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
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
import type { Response } from 'express';

import { AuditCorrelation } from '../../../audit/audit-event.js';
import type { AuthRequest } from '../../../auth/auth-request.interface.js';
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
@ApiUnauthorizedResponse({ description: 'Authentication required' })
@ApiForbiddenResponse({
  description: 'Verified MFA and file permission required',
})
@ApiServiceUnavailableResponse({
  description: 'Required file integration is unavailable',
})
@ApiExtraModels(UploadCatalogImageDto)
@RequireAdminRelease('R6')
@Controller({ path: 'admin/files', version: '1' })
export class AdminFilesController {
  constructor(private readonly files: FilesService) {}

  @Post('uploads')
  @UseGuards(AdminFilesGuard)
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
    @Req() request: AuthRequest,
    @Res({ passthrough: true }) response: Response,
    @Headers('idempotency-key') key?: string,
  ): Promise<UploadIntentDto> {
    return this.files.uploadCatalogImage(
      file.buffer,
      input,
      {
        authentication: request.authentication,
        request: AuditCorrelation.fromResponse(response),
      },
      key,
    );
  }

  @Post(':fileId/finalize')
  @UseGuards(AdminFilesGuard)
  @Header('Cache-Control', 'no-store')
  @HttpCode(HttpStatus.OK)
  @RequireFilePermission(PermissionRegistry.FILES_FINALIZE.code)
  @ApiOkResponse({ type: FileViewDto })
  finalize(
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @Req() request: AuthRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<FileViewDto> {
    return this.files.finalizeCatalogImage(fileId, {
      revalidate: request.revalidateStaffWrite,
      authentication: request.authentication,
      request: AuditCorrelation.fromResponse(response),
    });
  }

  @Get(':fileId')
  @UseGuards(AdminFilesGuard)
  @Header('Cache-Control', 'no-store')
  @RequireFilePermission(PermissionRegistry.FILES_READ.code)
  @ApiOkResponse({ type: FileViewDto })
  getFile(
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @Req() request: AuthRequest & AdminFilesRequest,
  ): Promise<FileViewDto> {
    return this.files.getStaffFileView(
      fileId,
      request.fileActor,
      request.revalidateStaffWrite,
    );
  }

  @Delete(':fileId')
  @UseGuards(AdminFilesGuard)
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequireFilePermission(PermissionRegistry.FILES_DELETE.code)
  @ApiNoContentResponse({ description: 'File logically deleted' })
  delete(
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @Body() input: DeleteCatalogImageDto,
    @Req() request: AuthRequest,
    @Res({ passthrough: true }) response: Response,
  ): Promise<void> {
    return this.files.deleteCatalogImage(fileId, input.reason, {
      authentication: request.authentication,
      request: AuditCorrelation.fromResponse(response),
    });
  }
}
