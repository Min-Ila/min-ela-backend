import { z } from 'zod';
import type { DraftAddressSnapshotResponseDto } from '../dto/draft-details-response.dto.js';
import type { OrderGeographyPort } from './order-geography.port.js';

/** An allowlist, not the persisted address_snapshot schema. Unknown fields
 * from the adapter are stripped, and invalid field types fail closed.
 */
const addressViewSchema = z.object({
  label: z.string().min(1).max(50),
  addressLine: z.string().min(1).max(500),
  areaId: z.string().regex(/^[1-9][0-9]*$/),
  areaName: z.string().optional(),
  governorateName: z.string().optional(),
  building: z.string().max(100).nullable(),
  floorNo: z.number().int().min(-32768).max(32767),
  elevatorType: z.string().min(1),
  propertyType: z.string().min(1),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  accessNotes: z.string().nullable(),
});

export function projectSavedOrderAddress(
  geography: OrderGeographyPort,
  snapshot: Record<string, unknown>,
): DraftAddressSnapshotResponseDto {
  return addressViewSchema.parse(
    geography.projectDraftAddressSnapshot(snapshot),
  );
}
