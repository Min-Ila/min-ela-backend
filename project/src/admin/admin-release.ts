import { Reflector } from '@nestjs/core';

export const releaseSlices = [
  'R0',
  'R1',
  'R2',
  'R3',
  'R4',
  'R5',
  'R6',
  'R7',
  'R8',
  'R9',
  'R10',
] as const;
export type AdminRelease = Readonly<
  Record<(typeof releaseSlices)[number], boolean>
>;

export const productionAdminRelease: AdminRelease = Object.freeze({
  R0: false,
  R1: false,
  R2: false,
  R3: false,
  R4: false,
  R5: false,
  R6: false,
  R7: false,
  R8: false,
  R9: false,
  R10: false,
});

export const productionRecoveryRehearsed: boolean = false;

export type AdminReleaseSlice = (typeof releaseSlices)[number];
export const ADMIN_RELEASE_POLICY = Symbol('ADMIN_RELEASE_POLICY');
export const RequireAdminRelease =
  Reflector.createDecorator<AdminReleaseSlice>();
export const ADMIN_RECOVERY_RELEASE = Symbol('ADMIN_RECOVERY_RELEASE');
export const STAFF_OPERATIONAL_ASSIGNMENTS = Symbol(
  'STAFF_OPERATIONAL_ASSIGNMENTS',
);
