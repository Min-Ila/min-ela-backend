import { ApiProperty } from '@nestjs/swagger';

export enum DraftValidationSeverity {
  BLOCKING = 'BLOCKING',
  WARNING = 'WARNING',
  INFO = 'INFO',
}

export enum DraftValidationCategory {
  INPUT = 'INPUT',
  CONFLICT = 'CONFLICT',
  NOTICE = 'NOTICE',
  UNCLASSIFIED = 'UNCLASSIFIED',
}

export enum DraftValidationSection {
  SERVICE = 'SERVICE',
  ADDRESSES = 'ADDRESSES',
  DETAILS = 'DETAILS',
  WINDOWS = 'WINDOWS',
  CONTACTS = 'CONTACTS',
  EXTRAS = 'EXTRAS',
  OTHER = 'OTHER',
}

export enum DraftPendingCheck {
  CATALOG_RECHECK = 'CATALOG_RECHECK',
  GEOGRAPHY_COVERAGE = 'GEOGRAPHY_COVERAGE',
  OPERATIONAL_AVAILABILITY = 'OPERATIONAL_AVAILABILITY',
  WORKFLOW_PREREQUISITES = 'WORKFLOW_PREREQUISITES',
}

export class DraftReadinessIssueDto {
  @ApiProperty({ example: 'PACKAGE_NOT_ELIGIBLE' })
  code!: string;

  @ApiProperty({ example: 'packageId' })
  field!: string;

  @ApiProperty({
    example: 'Choose an eligible package or request an assessment.',
  })
  message!: string;
}

/** Normalized validation result; existing raw issues retain their old shape. */
export class DraftValidationIssueDto extends DraftReadinessIssueDto {
  @ApiProperty({ enum: DraftValidationSeverity })
  severity!: DraftValidationSeverity;

  @ApiProperty({ enum: DraftValidationCategory })
  category!: DraftValidationCategory;

  @ApiProperty({ enum: DraftValidationSection })
  section!: DraftValidationSection;
}

export class DraftSubmissionValidationReportDto {
  @ApiProperty({
    description:
      'True only when currently evaluated checks have no blockers. Not permission to submit.',
  })
  localChecksPassed!: boolean;

  @ApiProperty({ enum: DraftValidationSection, isArray: true })
  blockingSections!: DraftValidationSection[];

  @ApiProperty({ type: [DraftValidationIssueDto] })
  issues!: DraftValidationIssueDto[];

  @ApiProperty({
    enum: DraftPendingCheck,
    isArray: true,
    description:
      'Final checks remain pending; no submission outcome is implied.',
  })
  pendingChecks!: DraftPendingCheck[];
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
