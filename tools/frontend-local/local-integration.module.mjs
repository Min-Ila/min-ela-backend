import { Module, ServiceUnavailableException } from '@nestjs/common';
import { Test } from '@nestjs/testing';

import {
  AdminModule,
  AdminReleaseHttpModule,
} from '../../dist/admin/admin.module.js';
import { releaseSlices } from '../../dist/admin/admin-release.js';
import { AdminAuditModule } from '../../dist/audit/admin-audit.module.js';
import { AuditModule } from '../../dist/audit/audit.module.js';
import { STAFF_BROWSER_SETTINGS } from '../../dist/auth/staff-browser-flows.js';
import { STAFF_INTERACTIVE_PROVIDER } from '../../dist/auth/staff-interactive-provider.js';
import {
  ProviderOperationsModule,
  STAFF_PROVIDER_DISPATCH,
} from '../../dist/auth/provider-operations/provider-operations.module.js';
import { STAFF_MFA_KEYS } from '../../dist/auth/staff-security/staff-factor-envelopes.js';
import { STAFF_AUTH0_MANAGEMENT } from '../../dist/auth0/staff-auth0.module.js';
import { STAFF_SMTP } from '../../dist/email/email.module.js';
import { PRICING_HTTP_ADMISSION } from '../../dist/modules/pricing/pricing-admin.guard.js';
import { SMS_PROVIDER } from '../../dist/sms/sms.constants.js';
import {
  BOOTSTRAP_APPROVAL_AUTHORITY,
  BootstrapService,
} from '../../dist/staff-onboarding/bootstrap.service.js';
import { STAFF_BOOTSTRAP_VERIFIER } from '../../dist/staff-onboarding/staff-onboarding-ceremony.js';

export function compileLocalIntegration(AppModule, browser, fixture) {
  class LocalAdminModule {}
  Module({
    imports: [
      AdminAuditModule,
      AdminReleaseHttpModule.compose(
        Object.fromEntries(
          releaseSlices.map((slice) => [
            slice,
            slice === 'R0' || (Boolean(fixture) && slice !== 'R10'),
          ]),
        ),
      ),
    ],
  })(LocalAdminModule);
  class LocalBrowserBindings {}
  const bindings = [{ provide: STAFF_BROWSER_SETTINGS, useValue: browser }];
  if (fixture)
    bindings.push(
      { provide: STAFF_MFA_KEYS, useValue: fixture.mfaKeys },
      { provide: BOOTSTRAP_APPROVAL_AUTHORITY, useValue: fixture.authority },
      { provide: STAFF_BOOTSTRAP_VERIFIER, useValue: fixture.verifier },
      { provide: STAFF_PROVIDER_DISPATCH, useValue: true },
    );
  const builder = Test.createTestingModule({
    imports: [
      {
        module: LocalBrowserBindings,
        global: true,
        providers: bindings,
        exports: bindings.map(({ provide }) => provide),
      },
      AppModule,
      ...(fixture ? [ProviderOperationsModule, AuditModule] : []),
    ],
    providers: fixture ? [BootstrapService] : [],
  })
    .overrideModule(AdminModule)
    .useModule(LocalAdminModule)
    .overrideProvider(SMS_PROVIDER)
    .useValue(
      fixture?.sms ?? {
        sendOtp() {
          throw new ServiceUnavailableException(
            'SMS is disabled in this local runtime',
          );
        },
      },
    );
  if (fixture)
    builder
      .overrideProvider(STAFF_AUTH0_MANAGEMENT)
      .useValue({ client: fixture.management })
      .overrideProvider(STAFF_INTERACTIVE_PROVIDER)
      .useValue(fixture.interactive)
      .overrideProvider(STAFF_SMTP)
      .useValue(fixture.smtp)
      .overrideProvider(PRICING_HTTP_ADMISSION)
      .useValue(true);
  return builder.compile();
}
