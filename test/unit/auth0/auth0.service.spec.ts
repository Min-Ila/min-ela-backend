import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ConfigService } from '@nestjs/config';
import { ManagementError } from 'auth0';

import { BusinessException } from '../../../project/src/common/exceptions/business.exception.js';
import { Auth0Service } from '../../../project/src/auth0/auth0.service.js';

// ==========================================
// Auth0 SDK Mock
// ==========================================

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  createClient: vi.fn(),
}));

vi.mock('auth0', async (importOriginal) => {
  const actual = await importOriginal<typeof import('auth0')>();

  return {
    ...actual,

    ManagementClient: class {
      constructor(options: unknown) {
        mocks.createClient(options);
      }

      users = {
        get: mocks.getUser,
      };
    },
  };
});

describe('Auth0Service', () => {
  let service: Auth0Service;

  const domain = 'test-tenant.us.auth0.com';

  const auth0Id = 'auth0|123456789';

  const validConfig = {
    AUTH0_DOMAIN: domain,

    AUTH0_MANAGEMENT_CLIENT_ID: 'test-client-id',

    AUTH0_MANAGEMENT_CLIENT_SECRET: 'test-client-secret',

    AUTH0_MANAGEMENT_AUDIENCE: `https://${domain}/api/v2/`,
  };

  const mockAuth0User = {
    user_id: auth0Id,
    email: 'customer@example.com',
    email_verified: true,
    given_name: 'Ahmad',
    family_name: 'Ali',
    name: 'Ahmad Ali',
    picture: 'https://example.com/avatar.png',
    blocked: false,
  };

  beforeEach(() => {
    mocks.getUser.mockReset();
    mocks.createClient.mockClear();

    const configService = new ConfigService(validConfig);

    service = new Auth0Service(configService);
  });

  // ==========================================
  // Initialization
  // ==========================================

  describe('initialization', () => {
    it('should be defined', () => {
      expect(service).toBeDefined();
    });

    it('should initialize ManagementClient correctly', () => {
      expect(mocks.createClient).toHaveBeenCalledWith({
        domain,
        clientId: 'test-client-id',
        clientSecret: 'test-client-secret',
      });

      expect(mocks.createClient).toHaveBeenCalledTimes(1);
    });

    it('should reject a mismatched management audience', () => {
      const configService = new ConfigService({
        ...validConfig,

        AUTH0_MANAGEMENT_AUDIENCE: 'https://wrong-tenant.auth0.com/api/v2/',
      });

      expect(() => new Auth0Service(configService)).toThrow(
        'AUTH0_MANAGEMENT_AUDIENCE does not match AUTH0_DOMAIN',
      );
    });
  });

  // ==========================================
  // Find User
  // ==========================================

  describe('findUserById', () => {
    it('should retrieve and map Auth0 user data', async () => {
      mocks.getUser.mockResolvedValue(mockAuth0User);

      const result = await service.findUserById(auth0Id);

      expect(result).toEqual({
        auth0Id,
        email: 'customer@example.com',
        emailVerified: true,
        firstName: 'Ahmad',
        lastName: 'Ali',
        name: 'Ahmad Ali',
        picture: 'https://example.com/avatar.png',
        blocked: false,
      });

      expect(mocks.getUser).toHaveBeenCalledWith(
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
    });

    it.each(['auth0|123456789', 'google-oauth2|123456789', 'apple|123456789'])(
      'should support identity provider: %s',
      async (identity) => {
        mocks.getUser.mockResolvedValue({
          ...mockAuth0User,
          user_id: identity,
        });

        const result = await service.findUserById(identity);

        expect(result?.auth0Id).toBe(identity);
      },
    );

    it('should return an unverified email correctly', async () => {
      mocks.getUser.mockResolvedValue({
        ...mockAuth0User,
        email_verified: false,
      });

      const result = await service.findUserById(auth0Id);

      expect(result?.emailVerified).toBe(false);
    });

    it('maps provider identity fields and strips upstream credentials and metadata', async () => {
      mocks.getUser.mockResolvedValue({
        ...mockAuth0User,
        identities: [
          {
            user_id: '123456789',
            connection: 'customer-fixture',
            provider: 'auth0',
            access_token: 'discarded',
            profileData: { email: 'ignored' },
          },
        ],
        app_metadata: { isCustomer: false },
        idp_tenant_domain: 'workspace.example',
      });
      const user = await service.findUserById(auth0Id);
      expect(user?.identities).toEqual([
        {
          userId: '123456789',
          provider: 'auth0',
          connection: 'customer-fixture',
        },
      ]);
      expect(user).not.toHaveProperty('app_metadata');
      expect(user?.googleHostedDomain).toBe('workspace.example');
    });

    it('fails closed when returned identities lack trusted connection data', async () => {
      mocks.getUser.mockResolvedValue({
        ...mockAuth0User,
        identities: [{ user_id: '123456789', provider: 'auth0' }],
      });
      await expect(service.findUserById(auth0Id)).rejects.toMatchObject({
        code: 'AUTH0_INVALID_RESPONSE',
      });
    });

    it('should return blocked users correctly', async () => {
      mocks.getUser.mockResolvedValue({
        ...mockAuth0User,
        blocked: true,
      });

      const result = await service.findUserById(auth0Id);

      expect(result?.blocked).toBe(true);
    });

    it('should handle missing optional profile fields', async () => {
      mocks.getUser.mockResolvedValue({
        user_id: auth0Id,
      });

      const result = await service.findUserById(auth0Id);

      expect(result).toEqual({
        auth0Id,
        email: null,
        emailVerified: false,
        firstName: null,
        lastName: null,
        name: null,
        picture: null,
        blocked: false,
      });
    });

    it('should handle null profile fields', async () => {
      mocks.getUser.mockResolvedValue({
        user_id: auth0Id,
        email: null,
        given_name: null,
        family_name: null,
        name: null,
        picture: null,
      });

      const result = await service.findUserById(auth0Id);

      expect(result?.email).toBeNull();
      expect(result?.firstName).toBeNull();
      expect(result?.lastName).toBeNull();
    });
  });

  // ==========================================
  // Invalid Input
  // ==========================================

  describe('input validation', () => {
    it.each(['', ' ', ' auth0|123456789', 'auth0|123456789 ', 'a'.repeat(256)])(
      'should reject invalid identity: %s',
      async (identity) => {
        const result = await service.findUserById(identity);

        expect(result).toBeNull();

        expect(mocks.getUser).not.toHaveBeenCalled();
      },
    );
  });

  // ==========================================
  // Management API Errors
  // ==========================================

  describe('Management API errors', () => {
    it('should return null when Auth0 user is not found', async () => {
      mocks.getUser.mockRejectedValue(
        new ManagementError({
          statusCode: 404,
          message: 'User not found',
        }),
      );

      const result = await service.findUserById(auth0Id);

      expect(result).toBeNull();
    });

    it.each([400, 401, 403, 429, 500, 503])(
      'should handle Auth0 HTTP error %s',
      async (statusCode) => {
        mocks.getUser.mockRejectedValue(
          new ManagementError({
            statusCode,
            message: 'Auth0 request failed',
          }),
        );

        await expect(service.findUserById(auth0Id)).rejects.toMatchObject({
          status: 503,
        });
      },
    );

    it('should handle network failures', async () => {
      mocks.getUser.mockRejectedValue(new Error('Network connection failed'));

      await expect(service.findUserById(auth0Id)).rejects.toMatchObject({
        status: 503,
      });
    });

    it('should handle request timeouts', async () => {
      mocks.getUser.mockRejectedValue(new Error('Request timed out'));

      await expect(service.findUserById(auth0Id)).rejects.toMatchObject({
        status: 503,
      });
    });

    it('should not treat service failures as missing users', async () => {
      mocks.getUser.mockRejectedValue(
        new ManagementError({
          statusCode: 500,
          message: 'Internal server error',
        }),
      );

      await expect(service.findUserById(auth0Id)).rejects.toBeInstanceOf(
        BusinessException,
      );
    });
  });

  // ==========================================
  // Invalid Auth0 Response
  // ==========================================

  describe('response validation', () => {
    it.each([
      null,
      {},
      { user_id: '' },
      { user_id: 123 },
      {
        user_id: auth0Id,
        email_verified: 'true',
      },
      {
        user_id: auth0Id,
        email: 123,
      },
      {
        user_id: auth0Id,
        blocked: 'false',
      },
    ])('should reject malformed response: %j', async (response) => {
      mocks.getUser.mockResolvedValue(response);

      await expect(service.findUserById(auth0Id)).rejects.toMatchObject({
        status: 502,
      });
    });

    it('should reject a mismatched identity', async () => {
      mocks.getUser.mockResolvedValue({
        ...mockAuth0User,
        user_id: 'auth0|different-user',
      });

      await expect(service.findUserById(auth0Id)).rejects.toMatchObject({
        status: 502,
      });
    });
  });

  // ==========================================
  // Get User or Throw
  // ==========================================

  describe('getUserByIdOrThrow', () => {
    it('should return an existing Auth0 user', async () => {
      mocks.getUser.mockResolvedValue(mockAuth0User);

      const result = await service.getUserByIdOrThrow(auth0Id);

      expect(result.auth0Id).toBe(auth0Id);
      expect(result.emailVerified).toBe(true);
    });

    it('should throw when user does not exist', async () => {
      mocks.getUser.mockRejectedValue(
        new ManagementError({
          statusCode: 404,
          message: 'User not found',
        }),
      );

      await expect(service.getUserByIdOrThrow(auth0Id)).rejects.toMatchObject({
        status: 404,
      });
    });

    it('should throw for invalid identity', async () => {
      await expect(service.getUserByIdOrThrow('')).rejects.toBeInstanceOf(
        BusinessException,
      );

      expect(mocks.getUser).not.toHaveBeenCalled();
    });

    it('should propagate provider failures', async () => {
      mocks.getUser.mockRejectedValue(new Error('Network error'));

      await expect(service.getUserByIdOrThrow(auth0Id)).rejects.toMatchObject({
        status: 503,
      });
    });
  });
});
