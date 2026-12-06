import { HttpStatus, type PipeTransform } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional, PickType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
  NotContains,
  ValidateIf,
} from 'class-validator';
import { z } from 'zod';

import { customerDisclosurePurposes } from '../../audit/audit-event.js';
import { BusinessException } from '../../common/exceptions/business.exception.js';
import { normalizePhoneNumber } from '../../common/utils/phone-number.js';
import { AddressView } from '../../geography/dto/address-view.dto.js';
import { UserStatus } from '../../users/user-status.enum.js';

function toDecimalInteger({ value }: { value: unknown }) {
  return typeof value === 'string' && value.length > 0 && !/\D/.test(value)
    ? Number(value)
    : value;
}

export class DirectoryQuery {
  @ApiPropertyOptional({ type: Number, default: 1, minimum: 1, maximum: 1000 })
  @Transform(toDecimalInteger)
  @IsInt()
  @Min(1)
  @Max(1000)
  page = 1;

  @ApiPropertyOptional({ type: Number, default: 20, minimum: 1, maximum: 100 })
  @Transform(toDecimalInteger)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;

  @ApiPropertyOptional({ type: String, format: 'uuid' })
  @ValidateIf((_query, value: unknown) => value !== undefined)
  @IsUUID('loose')
  id?: string;

  @ApiPropertyOptional({
    type: String,
    minLength: 2,
    maxLength: 100,
    description: 'Trimmed, case-insensitive literal match on Customer names',
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @ValidateIf((_query, value: unknown) => value !== undefined)
  @IsString()
  @Length(2, 100)
  @NotContains('\u0000', { message: 'name must not contain a null character' })
  name?: string;

  @ApiPropertyOptional({ type: String, minLength: 2, maxLength: 100 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @ValidateIf((_query, value: unknown) => value !== undefined)
  @IsString()
  @Length(2, 100)
  @NotContains('\u0000')
  firstName?: string;

  @ApiPropertyOptional({ type: String, minLength: 2, maxLength: 100 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @ValidateIf((_query, value: unknown) => value !== undefined)
  @IsString()
  @Length(2, 100)
  @NotContains('\u0000')
  lastName?: string;

  @ApiPropertyOptional({ enum: UserStatus })
  @ValidateIf((_query, value: unknown) => value !== undefined)
  @IsEnum(UserStatus)
  status?: UserStatus;
}

export class CustomerUserIdParams {
  @ApiProperty({ type: String, format: 'uuid' })
  @IsUUID('loose')
  userId!: string;
}

export enum WorkState {
  NONE = 'NONE',
  QUEUED = 'QUEUED',
  RUNNING = 'RUNNING',
  CONFIRMED = 'CONFIRMED',
  RETRY_SCHEDULED = 'RETRY_SCHEDULED',
  FAILED = 'FAILED',
  REVIEW_REQUIRED = 'REVIEW_REQUIRED',
}

export class CustomerView {
  @ApiProperty({ type: String, format: 'uuid' })
  id!: string;

  @ApiProperty({ maxLength: 100 })
  firstName!: string;

  @ApiProperty({ maxLength: 100 })
  lastName!: string;

  @ApiProperty({ enum: UserStatus })
  status!: UserStatus;

  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ enum: WorkState })
  providerOperation!: WorkState;
}

export class CustomerViewPage {
  @ApiProperty({ type: [CustomerView], maxItems: 100 })
  items!: CustomerView[];

  @ApiProperty({ type: 'integer', minimum: 0 })
  total!: number;

  @ApiProperty({ type: 'integer', minimum: 1, maximum: 1000 })
  page!: number;

  @ApiProperty({ type: 'integer', minimum: 1, maximum: 100 })
  limit!: number;

  @ApiProperty({ type: 'integer', minimum: 0 })
  totalPages!: number;
}

const purpose = z.enum(customerDisclosurePurposes);
export const disclosureEmail = z.email().max(254);
export const disclosurePhone = z
  .string()
  .min(1)
  .max(40)
  .transform((value, context) => {
    try {
      return normalizePhoneNumber(value);
    } catch (error) {
      if (!(error instanceof BusinessException)) throw error;
      context.addIssue({ code: 'custom', message: 'Invalid phone number' });
      return z.NEVER;
    }
  });

export const contactSearchSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('EMAIL'),
    value: z.string().max(254).trim().toLowerCase().pipe(disclosureEmail),
    purpose,
  }),
  z.strictObject({
    kind: z.literal('PHONE'),
    value: disclosurePhone,
    purpose,
  }),
]);

export const purposeSchema = z.strictObject({ purpose });
export const addressReadSchema = purposeSchema.extend({
  page: z.int().min(1).max(1000).default(1),
  limit: z.int().min(1).max(100).default(20),
});
export const disclosureUserIdSchema = z.uuid();
export const contactSearchQuerySchema = z.strictObject({});

export type ContactSearchInput = z.infer<typeof contactSearchSchema>;
export type PurposeInput = z.infer<typeof purposeSchema>;
export type AddressReadInput = z.input<typeof addressReadSchema>;
export type AddressReadRequest = z.output<typeof addressReadSchema>;

export function disclosureInput<T>(
  schema: z.ZodType<T>,
): PipeTransform<unknown, T> {
  return {
    transform(value) {
      const parsed = schema.safeParse(value);
      if (!parsed.success) {
        // Unknown keys as well as values may contain submitted private data.
        throw new BusinessException(
          'VALIDATION_ERROR',
          'Validation failed',
          HttpStatus.BAD_REQUEST,
        );
      }
      return parsed.data;
    },
  };
}

export class MaskedCustomerMatch extends PickType(CustomerView, [
  'id',
  'firstName',
  'lastName',
  'status',
]) {
  @ApiProperty()
  maskedContact!: string;
}

export class ContactSearchView {
  @ApiProperty({ type: [MaskedCustomerMatch], maxItems: 1 })
  items!: MaskedCustomerMatch[];
}

export class ContactRevealView extends PickType(CustomerView, ['id']) {
  @ApiProperty({ format: 'email', maxLength: 254 })
  email!: string;

  @ApiProperty()
  phone!: string;
}

export class AdminAddressView extends PickType(AddressView, [
  'id',
  'label',
  'addressLine',
  'building',
  'floorNo',
  'elevatorType',
  'propertyType',
  'latitude',
  'longitude',
  'areaId',
  'areaName',
  'governorateId',
  'governorateName',
  'isCovered',
]) {
  @ApiProperty({ type: String, format: 'date-time' })
  createdAt!: string;

  @ApiProperty({ type: String, format: 'date-time' })
  updatedAt!: string;
}

export class AdminAddressViewPage extends PickType(CustomerViewPage, [
  'total',
  'page',
  'limit',
  'totalPages',
]) {
  @ApiProperty({ type: [AdminAddressView], maxItems: 100 })
  items!: AdminAddressView[];
}
