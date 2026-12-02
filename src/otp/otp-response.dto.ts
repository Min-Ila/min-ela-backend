import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class OtpSendView {
  @ApiProperty({ enum: ['sent', 'already_verified'] })
  status!: string;

  @ApiPropertyOptional({
    format: 'date-time',
    description: 'Challenge expiration, present when sent',
  })
  expiresAt?: string;

  @ApiPropertyOptional({
    example: 60,
    description: 'Minimum resend interval, present when sent',
  })
  resendAfterSeconds?: number;
}

export class OtpVerifiedView {
  @ApiProperty({ enum: ['verified'] })
  status!: 'verified';
}
