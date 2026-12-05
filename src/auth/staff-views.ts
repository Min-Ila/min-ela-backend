import { z } from 'zod';
import { RoleCode } from '../roles/role-code.enum.js';

const timestamp = z.iso.datetime();
const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const identifier = z.uuid();
export const navigationView = z.strictObject({ url: z.url() });
export const challengeView = z.strictObject({
  challengeId: identifier,
  expiresAt: timestamp,
});
export const enrollmentView = challengeView.extend({ setupUri: z.url() });
export const flowView = z.strictObject({
  step: z.enum([
    'START',
    'PROVIDER_PENDING',
    'SET_PASSWORD',
    'SIGN_IN',
    'VERIFY_EMAIL',
    'VERIFY_PHONE',
    'ENROLL_TOTP',
    'VERIFY_TOTP',
    'ACTIVATE',
    'RECOVERY_ENROLLMENT',
    'RECOVERY_REQUIRED',
    'ACTIVATED',
  ]),
  expiresAt: timestamp,
  csrfToken: token,
});
export const sessionView = z.strictObject({
  sessionId: identifier,
  userId: identifier,
  role: z.enum([
    RoleCode.ADMIN,
    RoleCode.OPERATIONS,
    RoleCode.INVENTORY,
    RoleCode.FIELD_TEAM_LEADER,
  ]),
  idleExpiresAt: timestamp,
  absoluteExpiresAt: timestamp,
  mfaExpiresAt: timestamp,
  csrfToken: token,
});
export const activationView = z.strictObject({
  userId: identifier,
  employeeNumber: z.string().regex(/^[1-9][0-9]{0,18}$/),
});
export const otpSendView = z.strictObject({
  resendAfterSeconds: z.int().min(1),
});
export const emailProofView = z.discriminatedUnion('state', [
  otpSendView.extend({ state: z.literal('SENT') }),
  z.strictObject({ state: z.literal('VERIFIED') }),
]);
