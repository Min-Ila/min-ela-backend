import { HttpStatus, Injectable, Logger } from '@nestjs/common';

import { ConfigService } from '@nestjs/config';
import { ManagementClient, ManagementError } from 'auth0';
import { z } from 'zod';

import { BusinessException } from '../common/exceptions/business.exception.js';
import type { Auth0User } from './auth0-user.interface.js';

const auth0UserSchema = z.object({
  user_id: z.string().min(1),
  email: z.string().nullish(),
  email_verified: z.boolean().optional(),
  idp_tenant_domain: z.string().nullish(),
  given_name: z.string().nullish(),
  family_name: z.string().nullish(),
  name: z.string().nullish(),
  picture: z.string().nullish(),
  blocked: z.boolean().optional(),
  identities: z
    .array(
      z.object({
        provider: z.string().regex(/^[a-z0-9_-]+$/),
        user_id: z.string().min(1).max(255),
        connection: z.string().regex(/^\S+$/),
      }),
    )
    .optional(),
});

@Injectable()
export class Auth0Service {
  private readonly logger = new Logger(Auth0Service.name);

  private readonly managementClient: ManagementClient;

  constructor(private readonly configService: ConfigService) {
    const domain = this.configService.getOrThrow<string>('AUTH0_DOMAIN');

    const clientId = this.configService.getOrThrow<string>(
      'AUTH0_MANAGEMENT_CLIENT_ID',
    );

    const clientSecret = this.configService.getOrThrow<string>(
      'AUTH0_MANAGEMENT_CLIENT_SECRET',
    );

    const audience = this.configService.getOrThrow<string>(
      'AUTH0_MANAGEMENT_AUDIENCE',
    );

    const expectedAudience = `https://${domain}/api/v2/`;

    if (audience !== expectedAudience) {
      throw new Error('AUTH0_MANAGEMENT_AUDIENCE does not match AUTH0_DOMAIN');
    }

    this.managementClient = new ManagementClient({
      domain,
      clientId,
      clientSecret,
    });
  }

  // ==========================================
  // Find Auth0 User by ID
  // ==========================================

  async findUserById(auth0Id: string): Promise<Auth0User | null> {
    if (
      typeof auth0Id !== 'string' ||
      auth0Id.length === 0 ||
      auth0Id.length > 255 ||
      auth0Id !== auth0Id.trim()
    ) {
      return null;
    }

    let response: unknown;

    try {
      response = await this.managementClient.users.get(
        auth0Id,
        {
          fields:
            'user_id,email,email_verified,idp_tenant_domain,given_name,family_name,name,picture,blocked,identities',
          include_fields: true,
        },
        {
          timeoutInSeconds: 30,
          maxRetries: 1,
        },
      );
    } catch (error: unknown) {
      if (error instanceof ManagementError && error.statusCode === 404) {
        return null;
      }

      const status =
        error instanceof ManagementError ? error.statusCode : 'unknown';

      this.logger.error(`Auth0 user lookup failed. Status: ${status}`);

      throw new BusinessException(
        'AUTH0_SERVICE_UNAVAILABLE',
        'Identity provider is temporarily unavailable',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    const parsed = auth0UserSchema.safeParse(response);

    if (!parsed.success || parsed.data.user_id !== auth0Id) {
      this.logger.error('Invalid user response received from Auth0');

      throw new BusinessException(
        'AUTH0_INVALID_RESPONSE',
        'Invalid identity provider response',
        HttpStatus.BAD_GATEWAY,
      );
    }

    const user = parsed.data;

    return {
      auth0Id: user.user_id,
      email: user.email ?? null,
      emailVerified: user.email_verified === true,
      ...(user.idp_tenant_domain && {
        googleHostedDomain: user.idp_tenant_domain,
      }),
      firstName: user.given_name ?? null,
      lastName: user.family_name ?? null,
      name: user.name ?? null,
      picture: user.picture ?? null,
      // Auth0 can omit this flag on users without an administrative block.
      blocked: user.blocked === true,
      ...(user.identities && {
        identities: user.identities.map(
          ({ provider, connection, user_id }) => ({
            provider,
            connection,
            userId: user_id,
          }),
        ),
      }),
    };
  }

  // ==========================================
  // Get Auth0 User or Throw
  // ==========================================

  async getUserByIdOrThrow(auth0Id: string): Promise<Auth0User> {
    const user = await this.findUserById(auth0Id);

    if (!user) {
      throw new BusinessException(
        'AUTH0_USER_NOT_FOUND',
        'Identity provider user was not found',
        HttpStatus.NOT_FOUND,
      );
    }

    return user;
  }
}
