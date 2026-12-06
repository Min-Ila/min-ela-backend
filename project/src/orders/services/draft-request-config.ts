import { z } from 'zod';
import { demoExecutionSchema } from './demo-order-execution.js';
import { boxCalculatorSnapshotSchema } from '../box-calculator/box-calculator-estimator.js';
import { isStorageDate } from '../validators/draft-storage.js';

const timestamp = z
  .string()
  .refine(
    (value) =>
      /T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
      Number.isFinite(Date.parse(value)),
  );
const window = z
  .strictObject({ startAt: timestamp, endAt: timestamp })
  .refine((value) => Date.parse(value.endAt) > Date.parse(value.startAt));
const contact = z.strictObject({
  contactName: z.string().max(200).regex(/\S/).nullable().optional(),
  contactPhone: z
    .string()
    .regex(/^\+[1-9][0-9]{1,14}$/)
    .nullable()
    .optional(),
});
const schema = z
  .strictObject({
    schema_version: z.union([z.literal(1), z.literal(2)]),
    inspectionRequested: z.boolean().optional(),
    boxCalculator: boxCalculatorSnapshotSchema.optional(),
    demoExecution: demoExecutionSchema.optional(),
    // Server-owned record, never writable by a draft DTO.
    demoAssessment: z
      .discriminatedUnion('status', [
        z.strictObject({
          status: z.literal('REQUESTED'),
          source: z.literal('DEVELOPMENT_SIMULATED'),
          requestVersion: z.int().positive().max(2147483647),
          preferredWindow: window.optional(),
        }),
        z.strictObject({
          status: z.literal('APPROVED'),
          source: z.literal('DEVELOPMENT_SIMULATED'),
          requestVersion: z.int().positive().max(2147483647),
          preferredWindow: window.optional(),
          approvedTripCount: z.int().positive().max(2147483647),
        }),
      ])
      .optional(),
    extraComponentCodes: z
      .array(
        z
          .string()
          .max(50)
          .regex(/^[A-Z][A-Z0-9]*(_[A-Z0-9]+)*$/),
      )
      .refine(
        (codes) =>
          new Set(codes).size === codes.length &&
          !codes.includes('TEMPORARY_STORAGE'),
      )
      .optional(),
    temporaryStorage: z
      .strictObject({
        requested: z.literal(true),
        // Version 1 retains its exact original time window.
        period: window.optional(),
        storageStartDate: z.string().refine(isStorageDate).optional(),
        storageEndDate: z.string().refine(isStorageDate).optional(),
      })
      .optional(),
    pendingWindows: z
      .strictObject({
        boxDelivery: window.optional(),
        moving: window.optional(),
        boxReturn: window.optional(),
      })
      .optional(),
    pendingContacts: z
      .strictObject({
        boxDelivery: contact.optional(),
        pickup: contact.optional(),
        dropoff: contact.optional(),
        boxReturnPickup: contact.optional(),
      })
      .optional(),
  })
  .refine((config) => {
    const storage = config.temporaryStorage;
    if (!storage) return true;
    return config.schema_version === 1
      ? storage.storageStartDate === undefined &&
          storage.storageEndDate === undefined
      : storage.period === undefined;
  });

export type DraftRequestConfig = z.infer<typeof schema>;

/** Only the server writes JSONB. Unknown versions/keys cannot be overwritten. */
export function readDraftConfig(
  value: Record<string, unknown>,
): DraftRequestConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Invalid order draft configuration');
  }
  if (Object.keys(value).length === 0) return { schema_version: 1 };
  const result = schema.safeParse(value);
  if (!result.success)
    throw new Error('Unsupported or invalid order draft configuration');
  return result.data;
}

export function normalizeWindow(value: { startAt: string; endAt: string }) {
  return {
    startAt: new Date(value.startAt).toISOString(),
    endAt: new Date(value.endAt).toISOString(),
  };
}
