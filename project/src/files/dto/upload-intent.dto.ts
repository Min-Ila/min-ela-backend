import { ApiProperty } from '@nestjs/swagger';

export class UploadIntentDto {
  @ApiProperty({ format: 'uuid' })
  fileId: string;
}
