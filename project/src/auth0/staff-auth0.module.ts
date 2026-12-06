import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { createRemoteJWKSet } from 'jose';
import type { Environment } from '../config/env.validation.js';
import {
  StaffAuth0Management,
  type StaffManagementSettings,
} from './staff-auth0-management.js';
import { StaffAuth0Oidc, type StaffOidcSettings } from './staff-auth0-oidc.js';
import {
  STAFF_INTERACTIVE_PROVIDER,
  type StaffInteractiveProvider,
} from '../auth/staff-interactive-provider.js';

export const STAFF_MANAGEMENT_SETTINGS = Symbol('STAFF_MANAGEMENT_SETTINGS');
export const STAFF_OIDC_SETTINGS = Symbol('STAFF_OIDC_SETTINGS');
export const STAFF_AUTH0_MANAGEMENT = Symbol('STAFF_AUTH0_MANAGEMENT');

@Module({
  imports: [ConfigModule],
  providers: [
    {
      provide: STAFF_AUTH0_MANAGEMENT,
      inject: [
        ConfigService,
        { token: STAFF_MANAGEMENT_SETTINGS, optional: true },
      ],
      useFactory(
        config: ConfigService<Environment, true>,
        settings?: StaffManagementSettings,
      ) {
        if (!settings) return null;
        if (
          settings.domain !== config.get('AUTH0_DOMAIN', { infer: true }) ||
          settings.managementClientId ===
            config.get('AUTH0_MANAGEMENT_CLIENT_ID', { infer: true }) ||
          !config
            .get('AUTH0_STAFF_CLIENT_IDS', { infer: true })
            .includes(settings.staffClientId) ||
          !config
            .get('AUTH0_STAFF_CONNECTIONS', { infer: true })
            .includes(settings.staffConnection)
        )
          throw new Error('Invalid Staff provider isolation settings');
        return { client: new StaffAuth0Management(settings), settings };
      },
    },
    {
      provide: STAFF_INTERACTIVE_PROVIDER,
      inject: [
        STAFF_AUTH0_MANAGEMENT,
        ConfigService,
        { token: STAFF_OIDC_SETTINGS, optional: true },
      ],
      useFactory(
        management: {
          client: StaffAuth0Management;
          settings: StaffManagementSettings;
        } | null,
        config: ConfigService<Environment, true>,
        settings?: StaffOidcSettings,
      ): StaffInteractiveProvider | null {
        if (!settings || !management) return null;
        if (
          settings.issuer !== `https://${management.settings.domain}/` ||
          settings.clientId !== management.settings.staffClientId ||
          settings.connection !== management.settings.staffConnection ||
          settings.claimNamespace !==
            config.get('AUTH0_ACCESS_CLAIM_NAMESPACE', { infer: true })
        )
          throw new Error('Invalid Staff interactive isolation settings');
        return {
          management: management.client,
          settings,
          oidc: new StaffAuth0Oidc(
            settings,
            createRemoteJWKSet(
              new URL('/.well-known/jwks.json', settings.issuer),
              {
                timeoutDuration: 5_000,
                cooldownDuration: 30_000,
              },
            ),
          ),
        };
      },
    },
  ],
  exports: [STAFF_AUTH0_MANAGEMENT, STAFF_INTERACTIVE_PROVIDER],
})
export class StaffAuth0Module {}
