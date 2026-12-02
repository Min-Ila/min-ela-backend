import { ApiProperty } from '@nestjs/swagger';

import { OrderSummaryResponseDto } from './order-summary-response.dto.js';

export class StartDraftResponseDto {
  @ApiProperty({
    description:
      'True for a new draft; false when an existing draft is returned.',
  })
  created!: boolean;

  @ApiProperty({ type: OrderSummaryResponseDto })
  order!: OrderSummaryResponseDto;
}
