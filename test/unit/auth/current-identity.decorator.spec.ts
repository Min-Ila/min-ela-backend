import { describe, expect, it } from 'vitest';

import { HttpStatus, type ExecutionContext } from '@nestjs/common';

import { BusinessException } from '../../../project/src/common/exceptions/business.exception.js';

import {
  CurrentIdentity,
  extractCurrentIdentity,
} from '../../../project/src/auth/current-identity.decorator.js';

import type { JwtIdentity } from '../../../project/src/auth/jwt-identity.interface.js';
import type { AuthRequest } from '../../../project/src/auth/auth-request.interface.js';

describe('CurrentIdentity Decorator', () => {
  const validIdentity: JwtIdentity = {
    auth0Id: 'google-oauth2|123456789',
    clientId: 'test-spa-client-id',
    issuedAt: 1800000000,
    expiresAt: 1800000900,
    tokenBinding: 'a'.repeat(64),
  };

  function createContext(identity?: JwtIdentity): ExecutionContext {
    const request = {
      headers: {},
      identity,
    } as AuthRequest;

    return {
      switchToHttp: () => ({
        getRequest: () => request,
      }),
    } as unknown as ExecutionContext;
  }

  it('should define the decorator', () => {
    expect(CurrentIdentity).toBeDefined();
    expect(typeof CurrentIdentity).toBe('function');
  });

  it('should return the verified identity', () => {
    const context = createContext(validIdentity);

    const result = extractCurrentIdentity(undefined, context);

    expect(result).toEqual(validIdentity);
  });

  it('should return the same identity reference', () => {
    const context = createContext(validIdentity);

    const result = extractCurrentIdentity(undefined, context);

    expect(result).toBe(validIdentity);
  });

  it('should throw BusinessException when identity is missing', () => {
    const context = createContext();

    expect(() => extractCurrentIdentity(undefined, context)).toThrow(
      BusinessException,
    );
  });

  it('should return 401 when identity is missing', () => {
    const context = createContext();

    try {
      extractCurrentIdentity(undefined, context);
    } catch (error) {
      expect(error).toBeInstanceOf(BusinessException);

      expect((error as BusinessException).getStatus()).toBe(
        HttpStatus.UNAUTHORIZED,
      );

      expect((error as BusinessException).message).toBe(
        'Authentication is required',
      );

      return;
    }

    throw new Error('Expected authentication exception');
  });

  it('should keep identities isolated between requests', () => {
    const firstIdentity: JwtIdentity = {
      ...validIdentity,
      auth0Id: 'auth0|first-user',
    };

    const secondIdentity: JwtIdentity = {
      ...validIdentity,
      auth0Id: 'auth0|second-user',
    };

    const first = extractCurrentIdentity(
      undefined,
      createContext(firstIdentity),
    );

    const second = extractCurrentIdentity(
      undefined,
      createContext(secondIdentity),
    );

    expect(first).toBe(firstIdentity);
    expect(second).toBe(secondIdentity);
    expect(first).not.toBe(second);
  });
});
