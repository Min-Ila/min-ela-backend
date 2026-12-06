import { ApiProperty } from '@nestjs/swagger';

import { DraftLocalRequirementsResponseDto } from './draft-details-response.dto.js';
import { DraftStorageResponseDto } from './draft-storage.dto.js';
import { OrderSummaryResponseDto } from './order-summary-response.dto.js';

export class UpdateDraftResponseDto {
  @ApiProperty({
    description: 'False for a no-op; the order version remains unchanged.',
  })
  changed!: boolean;

  @ApiProperty({ type: OrderSummaryResponseDto })
  order!: OrderSummaryResponseDto;

  @ApiProperty({ type: DraftLocalRequirementsResponseDto })
  requirements!: DraftLocalRequirementsResponseDto;

  @ApiProperty({ type: DraftStorageResponseDto })
  temporaryStorage!: DraftStorageResponseDto;
}
