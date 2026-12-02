import { ApiProperty } from '@nestjs/swagger';

export class DraftReadinessIssueDto {
  @ApiProperty({ example: 'PACKAGE_NOT_ELIGIBLE' })
  code!: string;

  @ApiProperty({ example: 'packageId' })
  field!: string;

  @ApiProperty({ example: 'Choose an eligible package or request an assessment.' })
  message!: string;
}

/** Computed response, not a new status or a persisted database field. */
export class DraftReadinessResponseDto {
  @ApiProperty({ example: false })
  readyForNextAction!: boolean;

  @ApiProperty({ type: [String], example: ['windows.moving'] })
  missingFields!: string[];

  @ApiProperty({ type: [DraftReadinessIssueDto] })
  issues!: DraftReadinessIssueDto[];
}
