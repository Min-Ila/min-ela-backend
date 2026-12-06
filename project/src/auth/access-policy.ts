import { Reflector } from '@nestjs/core';
import type { PermissionCode } from '../permissions/permission-registry.js';
import { PermissionScope } from '../roles/permission-scope.enum.js';

type ResourceScope = Exclude<PermissionScope, PermissionScope.TEAM>;

export enum AuthenticationIntent {
  PUBLIC = 'public',
  CUSTOMER_IDENTITY_ONLY = 'customer-identity-only',
  CUSTOMER_PROTECTED = 'customer-protected',
  STAFF_ONBOARDING_RESTRICTED = 'staff-onboarding-restricted',
  STAFF_MFA_RESTRICTED = 'staff-mfa-restricted',
  STAFF_RECOVERY_RESTRICTED = 'staff-recovery-restricted',
  STAFF_PROTECTED = 'staff-protected',
  SESSION_REVOCATION_RESTRICTED = 'session-revocation-restricted',
  CUSTOMER_OR_STAFF_PROTECTED = 'customer-or-staff-protected',
  LEGACY_ACCOUNT_BEARER = 'legacy-account-bearer',
}

export type RestrictedAuthenticationIntent =
  | AuthenticationIntent.STAFF_ONBOARDING_RESTRICTED
  | AuthenticationIntent.STAFF_MFA_RESTRICTED
  | AuthenticationIntent.STAFF_RECOVERY_RESTRICTED
  | AuthenticationIntent.SESSION_REVOCATION_RESTRICTED;

export type ProtectedAuthenticationIntent =
  | AuthenticationIntent.CUSTOMER_PROTECTED
  | AuthenticationIntent.STAFF_PROTECTED
  | AuthenticationIntent.CUSTOMER_OR_STAFF_PROTECTED
  | AuthenticationIntent.LEGACY_ACCOUNT_BEARER;

type Policy =
  | { kind: 'public'; intent: AuthenticationIntent.PUBLIC }
  | { kind: 'identity'; intent: AuthenticationIntent.CUSTOMER_IDENTITY_ONLY }
  | { kind: 'restricted'; intent: RestrictedAuthenticationIntent }
  | { kind: 'account'; intent: ProtectedAuthenticationIntent }
  | {
      kind: 'permission';
      intent: ProtectedAuthenticationIntent;
      code: PermissionCode;
      scopes: readonly ResourceScope[];
      challengeWhenMissing?: true;
      staffSessionWhenReleased?: true;
    };

export const AccessPolicy = Reflector.createDecorator<Policy>();
export const Public = () =>
  AccessPolicy({ kind: 'public', intent: AuthenticationIntent.PUBLIC });
export const IdentityOnly = () =>
  AccessPolicy({
    kind: 'identity',
    intent: AuthenticationIntent.CUSTOMER_IDENTITY_ONLY,
  });
export const ActiveAccount = (
  intent: ProtectedAuthenticationIntent = AuthenticationIntent.LEGACY_ACCOUNT_BEARER,
) => AccessPolicy({ kind: 'account', intent });
export const StaffRestricted = (intent: RestrictedAuthenticationIntent) =>
  AccessPolicy({ kind: 'restricted', intent });
export const RequirePermission = (
  code: PermissionCode,
  scopes: readonly ResourceScope[],
  intent: ProtectedAuthenticationIntent = AuthenticationIntent.LEGACY_ACCOUNT_BEARER,
  options?: { challengeWhenMissing?: true; staffSessionWhenReleased?: true },
) => AccessPolicy({ kind: 'permission', intent, code, scopes, ...options });
