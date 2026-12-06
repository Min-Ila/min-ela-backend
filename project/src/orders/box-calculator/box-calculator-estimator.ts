import { HttpStatus } from '@nestjs/common';
import { z } from 'zod';
import { BusinessException } from '../../common/exceptions/business.exception.js';

export const BOX_CALCULATOR_DENSITIES = ['low', 'medium', 'high'] as const;
export type BoxCalculatorDensity = (typeof BOX_CALCULATOR_DENSITIES)[number];
export const BOX_CALCULATOR_PROPERTY_TYPES = ['HOME', 'OFFICE'] as const;
export type BoxCalculatorPropertyType =
  (typeof BOX_CALCULATOR_PROPERTY_TYPES)[number];

/**
 * Provisional demonstration coefficients. Operations must approve dimensions,
 * usable capacity and coefficients before production estimator release.
 * Do not reuse these as safe vehicle capacity or as inventory availability.
 */
export const BOX_CALCULATOR_SPEC = Object.freeze({
  formulaVersion: 'box-count-v2' as const,
  boxLengthCm: 60,
  boxWidthCm: 40,
  boxHeightCm: 40,
  usableCapacityPercent: 80,
  litresPerRoom: Object.freeze({ HOME: 350, OFFICE: 250 }),
  densityPercent: Object.freeze({ low: 75, medium: 100, high: 150 }),
  maxRooms: 200,
});
const spec = BOX_CALCULATOR_SPEC;

export const boxCalculatorInputSchema = z.strictObject({
  propertyType: z.enum(BOX_CALCULATOR_PROPERTY_TYPES),
  roomsCount: z.int().min(1).max(spec.maxRooms),
  density: z.enum(BOX_CALCULATOR_DENSITIES),
});

export type BoxCalculatorDraftInput = z.infer<typeof boxCalculatorInputSchema>;

// Retain the briefly available v1 format for previously saved snapshots only.
// New calculator requests (including draft writes) must use the v2 input above.
const legacySnapshotSchema = z
  .strictObject({
    areaM2: z
      .number()
      .min(0.01)
      .max(10_000)
      .refine(
        (value) => Math.abs(value * 100 - Math.round(value * 100)) < 0.0000001,
      )
      .optional(),
    roomsCount: z.int().min(1).max(200).optional(),
    density: z.enum(BOX_CALCULATOR_DENSITIES),
    formulaVersion: z.literal('box-count-v1'),
    estimatedQuantity: z.int().positive().max(2147483647),
    selectedQuantity: z.int().positive().max(2147483647),
  })
  .refine(
    (input) => input.areaM2 !== undefined || input.roomsCount !== undefined,
  );

const currentSnapshotSchema = z.strictObject({
  ...boxCalculatorInputSchema.shape,
  formulaVersion: z.literal('box-count-v2'),
  estimatedQuantity: z.int().positive().max(2147483647),
  selectedQuantity: z.int().positive().max(2147483647),
});

/** Persist historical inputs and selected quantity; never recalculate on GET. */
export const boxCalculatorSnapshotSchema = z.union([
  currentSnapshotSchema,
  legacySnapshotSchema,
]);

export type BoxCalculatorSnapshot = z.infer<typeof boxCalculatorSnapshotSchema>;

export function calculateBoxEstimate(value: BoxCalculatorDraftInput) {
  const result = boxCalculatorInputSchema.safeParse(value);
  if (!result.success) {
    throw new BusinessException(
      'BOX_CALCULATOR_INPUT_INVALID',
      'Provide HOME or OFFICE, a valid room count, and one density.',
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }
  const input = result.data;
  // Use integer hundredths of a litre and integer density percentages.
  const roomVolume =
    input.roomsCount * spec.litresPerRoom[input.propertyType] * 100;
  const usableVolume =
    (spec.boxLengthCm *
      spec.boxWidthCm *
      spec.boxHeightCm *
      spec.usableCapacityPercent) /
    1000;
  const estimatedQuantity = Math.max(
    1,
    Math.ceil(
      (roomVolume * spec.densityPercent[input.density]) / (usableVolume * 100),
    ),
  );
  return { estimatedQuantity, formulaVersion: spec.formulaVersion };
}

export function makeBoxCalculatorSnapshot(
  inputs: BoxCalculatorDraftInput,
  selectedQuantity: number,
): BoxCalculatorSnapshot {
  const estimate = calculateBoxEstimate(inputs);
  const snapshot = currentSnapshotSchema.safeParse({
    propertyType: inputs.propertyType,
    roomsCount: inputs.roomsCount,
    density: inputs.density,
    ...estimate,
    selectedQuantity,
  });
  if (!snapshot.success) {
    throw new BusinessException(
      'BOX_CALCULATOR_SELECTION_INVALID',
      'Choose a valid box quantity.',
      HttpStatus.UNPROCESSABLE_ENTITY,
    );
  }
  return snapshot.data;
}
