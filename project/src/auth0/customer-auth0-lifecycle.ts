import { ServiceUnavailableException } from '@nestjs/common';
import { ManagementClient } from 'auth0';
import { z } from 'zod';
import type { CustomerLifecycleProvider } from '../auth/provider-operations/provider-operations.module.js';

export interface CustomerLifecycleSettings {
  domain: string;
  clientId: string;
  clientSecret: string;
  allowedConnections: readonly string[];
  allowedClients: readonly string[];
}

const providerIdentity = z.object({
  user_id: z.string().max(255),
  blocked: z.boolean().optional(),
  identities: z
    .array(
      z.object({
        provider: z.string().min(1),
        user_id: z.string().min(1),
        connection: z.string().min(1),
      }),
    )
    .min(1),
});
const unavailable = () =>
  new ServiceUnavailableException('Customer provider outcome is unconfirmed');

export class CustomerAuth0Lifecycle implements CustomerLifecycleProvider {
  private readonly client: Pick<ManagementClient, 'users' | 'userGrants'>;

  constructor(
    private readonly settings: CustomerLifecycleSettings,
    client?: Pick<ManagementClient, 'users' | 'userGrants'>,
  ) {
    this.client =
      client ??
      new ManagementClient({
        domain: settings.domain,
        clientId: settings.clientId,
        clientSecret: settings.clientSecret,
        timeoutInSeconds: 8,
        maxRetries: 0,
      });
  }

  async blockExactCustomer(subject: string) {
    try {
      if (!(await this.readExact(subject)).blocked)
        await this.client.users.update(subject, { blocked: true });
      if (!(await this.readExact(subject)).blocked) throw unavailable();
    } catch {
      throw unavailable();
    }
  }

  async revokeExactCustomerGrants(subject: string) {
    try {
      if (!(await this.readExact(subject)).blocked) throw unavailable();
      const options = { user_id: subject, page: 0, per_page: 50 };
      const { data } = await this.client.userGrants.list(options);
      if (
        data.length >= options.per_page ||
        data.some(
          (grant) =>
            !grant.id ||
            grant.user_id !== subject ||
            !grant.clientID ||
            !this.settings.allowedClients.includes(grant.clientID),
        )
      )
        throw unavailable();
      for (const grant of data) await this.client.userGrants.delete(grant.id!);
      await this.client.users.sessions.delete(subject);
      await this.client.users.refreshToken.delete(subject);
      const [grants, sessions, tokens, current] = await Promise.all([
        this.client.userGrants.list(options),
        this.client.users.sessions.list(subject, { take: 1 }),
        this.client.users.refreshToken.list(subject, { take: 1 }),
        this.readExact(subject),
      ]);
      if (
        !current.blocked ||
        grants.data.length ||
        sessions.data.length ||
        tokens.data.length
      )
        throw unavailable();
    } catch {
      throw unavailable();
    }
  }

  private async readExact(subject: string) {
    if (
      subject.startsWith('auth0|staff-') ||
      !/^[a-z0-9_-]+\|[^\s|]{1,220}$/.test(subject)
    )
      throw unavailable();
    const user = providerIdentity.parse(
      await this.client.users.get(subject, {
        fields: 'user_id,blocked,identities',
        include_fields: true,
      }),
    );
    if (
      user.user_id !== subject ||
      !user.identities.some(
        (identity) => `${identity.provider}|${identity.user_id}` === subject,
      ) ||
      !user.identities.every((identity) =>
        this.settings.allowedConnections.includes(identity.connection),
      )
    )
      throw unavailable();
    return user;
  }
}
