import type { StaffAuth0Management } from '../auth0/staff-auth0-management.js';
import type {
  StaffAuth0Oidc,
  StaffOidcSettings,
} from '../auth0/staff-auth0-oidc.js';

export const STAFF_INTERACTIVE_PROVIDER = Symbol('STAFF_INTERACTIVE_PROVIDER');
export interface StaffInteractiveProvider {
  settings: Pick<StaffOidcSettings, 'clientId' | 'connection' | 'callbackUri'>;
  oidc: Pick<StaffAuth0Oidc, 'authorizationUrl' | 'complete'>;
  management: Pick<StaffAuth0Management, 'readEligible' | 'passwordTicket'>;
}
