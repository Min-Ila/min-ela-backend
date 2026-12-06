import { randomBytes } from 'node:crypto';
import { ManagementClient, ManagementError } from 'auth0';
import {
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { z } from 'zod';

const providerUser = z.object({
  user_id: z.string(),
  email: z.email().nullish(),
  blocked: z.boolean().optional(),
  identities: z
    .array(
      z.object({
        user_id: z.string(),
        provider: z.literal('auth0'),
        connection: z.string(),
        isSocial: z.literal(false).optional(),
      }),
    )
    .length(1),
  app_metadata: z.object({
    min_ila_staff_onboarding: z.uuid(),
  }),
});

export interface StaffProviderIdentity {
  subject: string;
  clientId: string;
  connection: string;
}

export interface StaffManagementSettings {
  domain: string;
  managementClientId: string;
  managementClientSecret: string;
  staffClientId: string;
  staffConnection: string;
}

type StaffManagementPort = Pick<
  ManagementClient,
  'tickets' | 'users' | 'userGrants'
>;
export class StaffProviderBlocked extends UnauthorizedException {
  constructor() {
    super('Staff identity could not be confirmed');
  }
}

const mark = 'min_ila_staff_onboarding';
export const staffPasswordTicketLimitSeconds = 300;

export class StaffAuth0Management {
  private readonly client: StaffManagementPort;
  private readonly issuer: URL;

  constructor(
    private readonly settings: StaffManagementSettings,
    client?: StaffManagementPort,
  ) {
    if (
      !/^[A-Za-z0-9]+(?:[.-][A-Za-z0-9]+)+$/.test(settings.domain) ||
      !/^[\w-]{1,255}$/.test(settings.staffClientId) ||
      !/^[\w-]{1,255}$/.test(settings.staffConnection) ||
      !settings.managementClientId ||
      !settings.managementClientSecret ||
      settings.managementClientId === settings.staffClientId
    )
      throw new Error('Invalid Staff management settings');
    this.issuer = new URL(`https://${settings.domain}/`);
    this.client =
      client ??
      new ManagementClient({
        domain: settings.domain,
        clientId: settings.managementClientId,
        clientSecret: settings.managementClientSecret,
        timeoutInSeconds: 8,
        maxRetries: 0,
      });
  }

  acceptsStaffBinding(binding: StaffProviderIdentity) {
    return (
      /^auth0\|staff-[a-f0-9-]{36}$/.test(binding.subject) &&
      binding.clientId === this.settings.staffClientId &&
      binding.connection === this.settings.staffConnection
    );
  }

  async provision(onboardingId: string, email: string) {
    const subject = this.subject(onboardingId);
    if (!z.email().max(254).safeParse(email).success) throw this.unavailable();
    try {
      let existing = await this.lookup(subject);
      if (!existing) {
        await this.client.users.create({
          connection: this.settings.staffConnection,
          user_id: subject.slice('auth0|'.length),
          email,
          password: randomBytes(48).toString('base64url'),
          email_verified: false,
          verify_email: false,
          blocked: false,
          app_metadata: { [mark]: onboardingId },
        });
        existing = await this.lookup(subject);
      }
      if (!existing || existing.email !== email || existing.blocked === true)
        throw this.unavailable();
      return this.binding(subject);
    } catch {
      throw this.unavailable();
    }
  }

  async passwordTicket(
    binding: StaffProviderIdentity,
    expiresAt: Date,
    now?: Date,
  ) {
    if (
      !this.acceptsStaffBinding(binding) ||
      !(expiresAt > (now ?? new Date()))
    )
      throw this.unavailable();
    try {
      await this.readEligible(binding);
      const ttl = Math.min(
        staffPasswordTicketLimitSeconds,
        Math.floor(
          (expiresAt.getTime() - (now ?? new Date()).getTime()) / 1000,
        ) - 10,
      );
      if (!Number.isInteger(ttl) || ttl < 1) throw this.unavailable();
      const result = await this.client.tickets.changePassword({
        user_id: binding.subject,
        client_id: binding.clientId,
        ttl_sec: ttl,
        mark_email_as_verified: false,
        includeEmailInRedirect: false,
      });
      const url = new URL(result.ticket);
      if (
        url.origin !== this.issuer.origin ||
        url.username ||
        url.password ||
        url.hash ||
        url.pathname !== '/lo/reset' ||
        !url.searchParams.get('ticket') ||
        Array.from(url.searchParams.keys()).length !== 1
      )
        throw this.unavailable();
      return url.href;
    } catch {
      throw this.unavailable();
    }
  }

  async readEligible(binding: StaffProviderIdentity) {
    try {
      const user = this.acceptsStaffBinding(binding)
        ? await this.lookup(binding.subject)
        : null;
      if (user?.blocked === true) throw new StaffProviderBlocked();
      if (!user) throw this.unavailable();
    } catch (error) {
      if (error instanceof StaffProviderBlocked) throw error;
      throw new UnauthorizedException('Staff identity could not be confirmed');
    }
  }

  async cancel(onboardingId: string) {
    const subject = this.subject(onboardingId);
    const existing = await this.lookup(subject);
    if (!existing) return;
    await this.setBlocked(subject, true);
    await this.revokeGrants(subject);
  }

  async setBlocked(subject: string, blocked: boolean) {
    try {
      const before = await this.lookup(subject);
      if (!before) throw this.unavailable();
      if ((before.blocked === true) !== blocked)
        await this.client.users.update(subject, { blocked });
      const after = await this.lookup(subject);
      if (!after || (after.blocked === true) !== blocked)
        throw this.unavailable();
    } catch {
      throw this.unavailable();
    }
  }

  async revokeGrants(subject: string) {
    const options = {
      user_id: subject,
      client_id: this.settings.staffClientId,
      page: 0,
      per_page: 50,
    };
    try {
      const user = await this.lookup(subject);
      if (!user || user.blocked !== true) throw this.unavailable();
      const { data } = await this.client.userGrants.list(options);
      if (
        data.length >= options.per_page ||
        data.some(
          (grant) =>
            !grant.id ||
            grant.user_id !== subject ||
            grant.clientID !== options.client_id,
        )
      )
        throw this.unavailable();
      for (const grant of data) await this.client.userGrants.delete(grant.id!);
      if ((await this.client.userGrants.list(options)).data.length !== 0)
        throw this.unavailable();
    } catch {
      throw this.unavailable();
    }
  }

  async revokeAccountAccess(subject: string) {
    await this.revokeGrants(subject);
    try {
      await this.client.users.sessions.delete(subject);
      await this.client.users.refreshToken.delete(subject);
      const [sessions, tokens, user] = await Promise.all([
        this.client.users.sessions.list(subject, { take: 1 }),
        this.client.users.refreshToken.list(subject, { take: 1 }),
        this.lookup(subject),
      ]);
      if (!user?.blocked || sessions.data.length || tokens.data.length)
        throw this.unavailable();
    } catch {
      throw this.unavailable();
    }
  }

  private async lookup(subject: string) {
    const id = subject.slice('auth0|staff-'.length);
    if (!subject.startsWith('auth0|staff-') || this.subject(id) !== subject)
      throw this.unavailable();
    try {
      const data = providerUser.parse(
        await this.client.users.get(subject, {
          fields: 'user_id,email,blocked,identities,app_metadata',
          include_fields: true,
        }),
      );
      const [identity] = data.identities;
      if (
        data.user_id !== subject ||
        identity.user_id !== subject.slice(6) ||
        identity.connection !== this.settings.staffConnection ||
        data.app_metadata[mark] !== id
      )
        throw this.unavailable();
      return data;
    } catch (error) {
      if (error instanceof ManagementError && error.statusCode === 404)
        return null;
      throw this.unavailable();
    }
  }

  private subject(onboardingId: string) {
    if (!z.uuid().safeParse(onboardingId).success) throw this.unavailable();
    return `auth0|staff-${onboardingId.toLowerCase()}`;
  }

  private binding(subject: string): StaffProviderIdentity {
    return {
      subject,
      clientId: this.settings.staffClientId,
      connection: this.settings.staffConnection,
    };
  }

  private unavailable() {
    return new ServiceUnavailableException(
      'Staff provider outcome is unconfirmed',
    );
  }
}
