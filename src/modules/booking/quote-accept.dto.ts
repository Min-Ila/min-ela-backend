import { ApiProperty } from '@nestjs/swagger';
import { Equals, IsString, Matches } from 'class-validator';
import { DraftVersionDto } from '../../orders/dto/draft-version.dto.js';

export class QuoteAcceptDto extends DraftVersionDto {
  @ApiProperty({
    pattern: '^[0-9a-fA-F]{64}$',
    description: 'requestHash from the selected quote',
  })
  @IsString()
  @Matches(/^[0-9a-fA-F]{64}$/)
  requestHash!: string;

  @ApiProperty({ type: Boolean, enum: [true] })
  @Equals(true)
  consent!: true;
}
