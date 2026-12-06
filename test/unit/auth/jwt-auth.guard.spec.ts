import { beforeEach, describe, expect, it, vi } from 'vitest';

import { HttpStatus, type ExecutionContext } from '@nestjs/common';

import { BusinessException } from '../../../project/src/common/exceptions/business.exception.js';

import { JwtAuthGuard } from '../../../project/src/auth/jwt-auth.guard.js';

import type { JwtVerificationService } from '../../../project/src/auth/jwt-verification.service.js';

import type { JwtIdentity } from '../../../project/src/auth/jwt-identity.interface.js';

import type { AuthRequest } from '../../../project/src/auth/auth-request.interface.js';

describe('JwtAuthGuard', () => {
  let guard: JwtAuthGuard;

  const verifyAccessToken =
    vi.fn<JwtVerificationService['verifyAccessToken']>();

  const validToken = 'valid-access-token';

  const validIdentity: JwtIdentity = {
    auth0Id: 'google-oauth2|123456789',
    clientId: 'test-spa-client-id',
    issuedAt: 1800000000,
    expiresAt: 1800000900,
    tokenBinding: 'a'.repeat(64),
  };

  beforeEach(() => {
    verifyAccessToken.mockReset();

    verifyAccessToken.mockResolvedValue(validIdentity);

    guard = new JwtAuthGuard({
      verifyAccessToken,
    } as unknown as JwtVerificationService);
  });

  // ==========================================
  // Test Helpers
  // ==========================================

  function createContext(authorization?: string): {
    context: ExecutionContext;
    request: AuthRequest;
  } {
    const request = {
      headers: {
        authorization,
      },
    } as AuthRequest;

    const context = {
      switchToHttp: () => ({
        getRequest: () => request,
      }),
    } as unknown as ExecutionContext;

    return {
      context,
      request,
    };
  }

  // ==========================================
  // Initialization
  // ==========================================

  it('should be defined', () => {
    expect(guard).toBeDefined();
  });

  // ==========================================
  // Valid Authorization Headers
  // ==========================================

  describe('valid authorization headers', () => {
    it.each([
      `Bearer ${validToken}`,
      `bearer ${validToken}`,
      `BEARER ${validToken}`,
      `Bearer   ${validToken}`,
    ])('should accept authorization header: %s', async (authorization) => {
      const { context, request } = createContext(authorization);

      const result = await guard.canActivate(context);

      expect(result).toBe(true);

      expect(verifyAccessToken).toHaveBeenCalledTimes(1);

      expect(verifyAccessToken).toHaveBeenCalledWith(validToken);

      expect(request.identity).toEqual(validIdentity);
    });
  });

  // ==========================================
  // Missing Authorization Headers
  // ==========================================

  describe('missing authorization headers', () => {
    it.each([undefined, ''])(
      'should reject missing authorization: %s',
      async (authorization) => {
        const { context, request } = createContext(authorization);

        await expect(guard.canActivate(context)).rejects.toMatchObject({
          status: HttpStatus.UNAUTHORIZED,
          message: 'Access token is required',
        });

        expect(verifyAccessToken).not.toHaveBeenCalled();

        expect(request.identity).toBeUndefined();
      },
    );
  });

  // ==========================================
  // Invalid Authorization Headers
  // ==========================================

  describe('invalid authorization headers', () => {
    it.each([
      ' ',
      'Bearer',
      'Bearer ',
      'Bearer    ',
      'Basic access-token',
      'Digest access-token',
      'access-token',
      'Bearer token1 token2',
      'Bearer token1,token2',
      'Bearer token1, Bearer token2',
      ' Bearer access-token',
      'Bearer access-token ',
      'Bearer\taccess-token',
    ])('should reject malformed header: %s', async (authorization) => {
      const { context, request } = createContext(authorization);

      await expect(guard.canActivate(context)).rejects.toMatchObject({
        status: HttpStatus.UNAUTHORIZED,
        message: 'Invalid authorization header',
      });

      expect(verifyAccessToken).not.toHaveBeenCalled();

      expect(request.identity).toBeUndefined();
    });
  });

  // ==========================================
  // JWT Verification Failures
  // ==========================================

  describe('JWT verification failures', () => {
    it.each([
      {
        code: 'INVALID_ACCESS_TOKEN',
        message: 'Invalid access token',
        status: HttpStatus.UNAUTHORIZED,
      },
      {
        code: 'ACCESS_TOKEN_EXPIRED',
        message: 'Access token has expired',
        status: HttpStatus.UNAUTHORIZED,
      },
      {
        code: 'AUTHENTICATION_SERVICE_UNAVAILABLE',
        message: 'Authentication service is temporarily unavailable',
        status: HttpStatus.SERVICE_UNAVAILABLE,
      },
    ])(
      'should propagate verification error: $code',
      async ({ code, message, status }) => {
        const exception = new BusinessException(code, message, status);

        verifyAccessToken.mockRejectedValueOnce(exception);

        const { context, request } = createContext(`Bearer ${validToken}`);

        await expect(guard.canActivate(context)).rejects.toBe(exception);

        expect(verifyAccessToken).toHaveBeenCalledWith(validToken);

        expect(request.identity).toBeUndefined();
      },
    );
  });

  // ==========================================
  // Identity Assignment
  // ==========================================

  describe('identity assignment', () => {
    it('should attach the verified identity to the request', async () => {
      const { context, request } = createContext(`Bearer ${validToken}`);

      expect(request.identity).toBeUndefined();

      await guard.canActivate(context);

      expect(request.identity).toBe(validIdentity);
    });

    it('should keep identities isolated between requests', async () => {
      const firstIdentity: JwtIdentity = {
        ...validIdentity,
        auth0Id: 'auth0|first-user',
      };

      const secondIdentity: JwtIdentity = {
        ...validIdentity,
        auth0Id: 'auth0|second-user',
      };

      verifyAccessToken
        .mockResolvedValueOnce(firstIdentity)
        .mockResolvedValueOnce(secondIdentity);

      const first = createContext('Bearer first-token');

      const second = createContext('Bearer second-token');

      await guard.canActivate(first.context);
      await guard.canActivate(second.context);

      expect(first.request.identity).toEqual(firstIdentity);

      expect(second.request.identity).toEqual(secondIdentity);
    });
  });
});
