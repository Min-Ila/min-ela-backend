import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { ConfigService } from '@nestjs/config';

import {
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  SignJWT,
  errors,
  type JWTPayload,
} from 'jose';

import { BusinessException } from '../common/exceptions/business.exception.js';
import { JwtVerificationService } from './jwt-verification.service.js';

// ==========================================
// Mock Remote JWKS Only
// ==========================================

const mocks = vi.hoisted(() => ({
  createRemoteJWKSet: vi.fn(),
}));

vi.mock('jose', async (importOriginal) => {
  const actual = await importOriginal<typeof import('jose')>();

  return {
    ...actual,
    createRemoteJWKSet: mocks.createRemoteJWKSet,
  };
});

describe('JwtVerificationService', () => {
  let service: JwtVerificationService;

  let keys: Awaited<ReturnType<typeof generateKeyPair>>;

  let untrustedKeys: Awaited<ReturnType<typeof generateKeyPair>>;

  let localJwks: ReturnType<typeof createLocalJWKSet>;

  let now: number;

  const domain = 'test-tenant.us.auth0.com';

  const issuer = `https://${domain}/`;

  const audience = 'https://api.min-ela.com';

  const clientId = 'test-spa-client-id';

  const subject = 'auth0|123456789';

  const keyId = 'test-rsa-key';

  const validConfig = {
    AUTH0_DOMAIN: domain,
    AUTH0_AUDIENCE: audience,
    AUTH0_ALLOWED_CLIENT_IDS: clientId,
  };

  // ==========================================
  // Generate Real RSA Keys
  // ==========================================

  beforeAll(async () => {
    keys = await generateKeyPair('RS256');

    untrustedKeys = await generateKeyPair('RS256');

    const publicJwk = await exportJWK(keys.publicKey);

    localJwks = createLocalJWKSet({
      keys: [
        {
          ...publicJwk,
          kid: keyId,
          alg: 'RS256',
          use: 'sig',
        },
      ],
    });
  }, 15000);

  beforeEach(() => {
    now = Math.floor(Date.now() / 1000);

    mocks.createRemoteJWKSet.mockReset();

    mocks.createRemoteJWKSet.mockReturnValue(localJwks);

    service = new JwtVerificationService(new ConfigService(validConfig));
  });

  // ==========================================
  // Test Helpers
  // ==========================================

  function validClaims(): JWTPayload {
    return {
      iss: issuer,
      aud: audience,
      sub: subject,
      azp: clientId,
      iat: now,
      exp: now + 900,
      scope: 'openid profile email',
    };
  }

  async function signToken(
    claims: JWTPayload = validClaims(),
    privateKey = keys.privateKey,
    kid = keyId,
  ): Promise<string> {
    return new SignJWT(claims)
      .setProtectedHeader({
        alg: 'RS256',
        typ: 'JWT',
        kid,
      })
      .sign(privateKey);
  }

  async function expectUnauthorized(token: string): Promise<void> {
    await expect(service.verifyAccessToken(token)).rejects.toMatchObject({
      status: 401,
    });
  }

  // ==========================================
  // Initialization
  // ==========================================

  describe('initialization', () => {
    it('should be defined', () => {
      expect(service).toBeDefined();
    });

    it('should configure the trusted JWKS endpoint', () => {
      expect(mocks.createRemoteJWKSet).toHaveBeenCalledWith(
        new URL(`${issuer}.well-known/jwks.json`),
        {
          timeoutDuration: 30000,
          cooldownDuration: 30000,
          cacheMaxAge: 600000,
        },
      );
    });

    it('should reject an empty client allowlist', () => {
      expect(
        () =>
          new JwtVerificationService(
            new ConfigService({
              ...validConfig,
              AUTH0_ALLOWED_CLIENT_IDS: ' , , ',
            }),
          ),
      ).toThrow('At least one Auth0 client ID must be configured');
    });
  });

  // ==========================================
  // Valid Tokens
  // ==========================================

  describe('valid access tokens', () => {
    it('should verify a valid RS256 access token', async () => {
      const token = await signToken();

      const result = await service.verifyAccessToken(token);

      expect(result).toEqual({
        auth0Id: subject,
        clientId,
        issuedAt: now,
        expiresAt: now + 900,
      });
    });

    it.each(['auth0|123456789', 'google-oauth2|123456789', 'apple|123456789'])(
      'should accept identity: %s',
      async (identity) => {
        const token = await signToken({
          ...validClaims(),
          sub: identity,
        });

        const result = await service.verifyAccessToken(token);

        expect(result.auth0Id).toBe(identity);
      },
    );

    it('should accept multiple audiences containing the API audience', async () => {
      const token = await signToken({
        ...validClaims(),
        aud: [audience, `${issuer}userinfo`],
      });

      const result = await service.verifyAccessToken(token);

      expect(result.auth0Id).toBe(subject);
    });

    it('should support multiple allowed client IDs', async () => {
      service = new JwtVerificationService(
        new ConfigService({
          ...validConfig,
          AUTH0_ALLOWED_CLIENT_IDS: `${clientId}, staff-client-id`,
        }),
      );

      const token = await signToken({
        ...validClaims(),
        azp: 'staff-client-id',
      });

      const result = await service.verifyAccessToken(token);

      expect(result.clientId).toBe('staff-client-id');
    });
  });

  // ==========================================
  // Signature and Algorithm
  // ==========================================

  describe('signature validation', () => {
    it('should reject a token signed with an untrusted key', async () => {
      const token = await signToken(validClaims(), untrustedKeys.privateKey);

      await expectUnauthorized(token);
    });

    it('should reject an unknown signing key ID', async () => {
      const token = await signToken(
        validClaims(),
        keys.privateKey,
        'unknown-key',
      );

      await expectUnauthorized(token);
    });

    it('should reject a modified JWT payload', async () => {
      const token = await signToken();

      const [header, , signature] = token.split('.');

      const modifiedPayload = Buffer.from(
        JSON.stringify({
          ...validClaims(),
          sub: 'auth0|another-user',
        }),
      ).toString('base64url');

      const modifiedToken = `${header}.${modifiedPayload}.${signature}`;

      await expectUnauthorized(modifiedToken);
    });

    it('should reject HS256 tokens', async () => {
      const secret = new Uint8Array(32);

      const token = await new SignJWT(validClaims())
        .setProtectedHeader({
          alg: 'HS256',
          typ: 'JWT',
        })
        .sign(secret);

      await expectUnauthorized(token);
    });
  });

  // ==========================================
  // Issuer and Audience
  // ==========================================

  describe('issuer and audience validation', () => {
    it('should reject an invalid issuer', async () => {
      const token = await signToken({
        ...validClaims(),
        iss: 'https://untrusted.auth0.com/',
      });

      await expectUnauthorized(token);
    });

    it('should reject an invalid audience', async () => {
      const token = await signToken({
        ...validClaims(),
        aud: 'https://another-api.example.com',
      });

      await expectUnauthorized(token);
    });

    it('should reject a token intended for the Management API', async () => {
      const token = await signToken({
        ...validClaims(),
        aud: `${issuer}api/v2/`,
      });

      await expectUnauthorized(token);
    });

    it('should reject an ID token audience', async () => {
      const token = await signToken({
        ...validClaims(),
        aud: clientId,
      });

      await expectUnauthorized(token);
    });
  });

  // ==========================================
  // Token Expiration
  // ==========================================

  describe('timestamp validation', () => {
    it('should reject an expired token', async () => {
      const token = await signToken({
        ...validClaims(),
        iat: now - 1000,
        exp: now - 100,
      });

      await expectUnauthorized(token);
    });

    it('should reject a token older than the maximum token age', async () => {
      const token = await signToken({
        ...validClaims(),
        iat: now - 1000,
        exp: now + 900,
      });

      await expectUnauthorized(token);
    });

    it('should reject a future issued-at timestamp', async () => {
      const token = await signToken({
        ...validClaims(),
        iat: now + 120,
        exp: now + 900,
      });

      await expectUnauthorized(token);
    });

    it('should reject a token that is not active yet', async () => {
      const token = await signToken({
        ...validClaims(),
        nbf: now + 120,
      });

      await expectUnauthorized(token);
    });

    it('should reject expiration before issued-at', async () => {
      const token = await signToken({
        ...validClaims(),
        iat: now + 2,
        exp: now + 1,
      });

      await expectUnauthorized(token);
    });
  });

  // ==========================================
  // Required Claims
  // ==========================================

  describe('required claims', () => {
    it.each(['sub', 'iss', 'aud', 'exp', 'iat', 'azp'])(
      'should reject a token missing claim: %s',
      async (claim) => {
        const claims = validClaims();

        delete claims[claim];

        const token = await signToken(claims);

        await expectUnauthorized(token);
      },
    );
  });

  // ==========================================
  // Subject Validation
  // ==========================================

  describe('subject validation', () => {
    it.each(['', ' ', ' auth0|123456789', 'auth0|123456789 ', 'a'.repeat(256)])(
      'should reject an invalid subject: %s',
      async (invalidSubject) => {
        const token = await signToken({
          ...validClaims(),
          sub: invalidSubject,
        });

        await expectUnauthorized(token);
      },
    );
  });

  // ==========================================
  // Authorized Client
  // ==========================================

  describe('authorized application validation', () => {
    it('should reject an unauthorized client ID', async () => {
      const token = await signToken({
        ...validClaims(),
        azp: 'unauthorized-client-id',
      });

      await expectUnauthorized(token);
    });

    it('should reject a non-string client ID', async () => {
      const token = await signToken({
        ...validClaims(),
        azp: 123,
      });

      await expectUnauthorized(token);
    });
  });

  // ==========================================
  // Machine-to-Machine Tokens
  // ==========================================

  describe('machine-to-machine tokens', () => {
    it('should reject client credentials grant tokens', async () => {
      const token = await signToken({
        ...validClaims(),
        gty: 'client-credentials',
      });

      await expectUnauthorized(token);
    });

    it('should reject machine identity subjects', async () => {
      const token = await signToken({
        ...validClaims(),
        sub: 'backend-client-id@clients',
      });

      await expectUnauthorized(token);
    });
  });

  // ==========================================
  // Invalid Input
  // ==========================================

  describe('invalid token input', () => {
    it.each([
      '',
      ' ',
      'invalid-token',
      'header.payload',
      'header.payload.signature.extra',
      'header.payload.signature',
      ' header.payload.signature',
      'header.payload.signature ',
      'a'.repeat(16385),
    ])('should reject malformed token input', async (token) => {
      await expectUnauthorized(token);
    });
  });

  // ==========================================
  // JWKS Failures
  // ==========================================

  describe('JWKS service failures', () => {
    it('should handle JWKS network failures', async () => {
      mocks.createRemoteJWKSet.mockReturnValue(async () => {
        throw new Error('JWKS network connection failed');
      });

      service = new JwtVerificationService(new ConfigService(validConfig));

      const token = await signToken();

      await expect(service.verifyAccessToken(token)).rejects.toMatchObject({
        status: 503,
      });
    });

    it('should handle JWKS request timeout', async () => {
      mocks.createRemoteJWKSet.mockReturnValue(async () => {
        throw new errors.JWKSTimeout();
      });

      service = new JwtVerificationService(new ConfigService(validConfig));

      const token = await signToken();

      await expect(service.verifyAccessToken(token)).rejects.toMatchObject({
        status: 503,
      });
    });

    it('should throw BusinessException for invalid tokens', async () => {
      await expect(service.verifyAccessToken('invalid')).rejects.toBeInstanceOf(
        BusinessException,
      );
    });
  });
});
