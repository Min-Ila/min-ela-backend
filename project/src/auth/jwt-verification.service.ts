import { HttpStatus, Injectable, Logger } from '@nestjs/common';
import { createHash } from 'node:crypto';

import { ConfigService } from '@nestjs/config';

import { createRemoteJWKSet, jwtVerify, errors, type JWTPayload } from 'jose';
import { z } from 'zod';

import { BusinessException } from '../common/exceptions/business.exception.js';
import { auth0ConnectionName } from '../config/env.validation.js';
import type { JwtIdentity } from './jwt-identity.interface.js';

const authenticationClaim = z.object({
  method: z.literal('pwd'),
  authenticatedAt: z.number().int().positive(),
  connection: auth0ConnectionName,
});

@Injectable()
export class JwtVerificationService {
  private readonly logger = new Logger(JwtVerificationService.name);

  private readonly issuer: string;

  private readonly audience: string;

  private readonly allowedClientIds: Set<string>;
  private readonly connectionClaim?: string;
  private readonly recentAuthClaim?: string;

  private readonly jwks: ReturnType<typeof createRemoteJWKSet>;

  constructor(private readonly configService: ConfigService) {
    const domain = this.configService.getOrThrow<string>('AUTH0_DOMAIN');

    this.issuer = `https://${domain}/`;

    this.audience = this.configService.getOrThrow<string>('AUTH0_AUDIENCE');
    const namespace = this.configService.get<string>(
      'AUTH0_ACCESS_CLAIM_NAMESPACE',
    );
    this.connectionClaim = namespace ? `${namespace}/connection` : undefined;
    this.recentAuthClaim =
      namespace &&
      this.configService.get<boolean>('AUTH0_RECENT_AUTHENTICATION_ENABLED')
        ? `${namespace}/recent-authentication`
        : undefined;

    const clientIds = this.configService.getOrThrow<string>(
      'AUTH0_ALLOWED_CLIENT_IDS',
    );

    this.allowedClientIds = new Set(
      clientIds
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean),
    );

    if (this.allowedClientIds.size === 0) {
      throw new Error('At least one Auth0 client ID must be configured');
    }

    this.jwks = createRemoteJWKSet(
      new URL('.well-known/jwks.json', this.issuer),
      {
        timeoutDuration: 30000,
        cooldownDuration: 30000,
        cacheMaxAge: 600000,
      },
    );
  }

  // ==========================================
  // Verify User Access Token
  // ==========================================

  async verifyAccessToken(token: string): Promise<JwtIdentity> {
    if (
      typeof token !== 'string' ||
      token.length === 0 ||
      token.length > 16384 ||
      token !== token.trim() ||
      token.split('.').length !== 3
    ) {
      throw this.invalidToken();
    }

    let payload: JWTPayload;

    try {
      const result = await jwtVerify(token, this.jwks, {
        issuer: this.issuer,

        audience: this.audience,

        algorithms: ['RS256'],

        requiredClaims: ['sub', 'iss', 'aud', 'exp', 'iat', 'azp'],

        clockTolerance: 5,

        maxTokenAge: 900,
      });

      payload = result.payload;
    } catch (error: unknown) {
      this.handleVerificationError(error);
    }

    // Validate the subject

    if (
      typeof payload.sub !== 'string' ||
      payload.sub.length === 0 ||
      payload.sub.length > 255 ||
      payload.sub !== payload.sub.trim()
    ) {
      throw this.invalidToken();
    }

    // Reject Machine-to-Machine tokens

    if (
      payload.gty === 'client-credentials' ||
      payload.sub.endsWith('@clients')
    ) {
      throw this.invalidToken();
    }

    // Validate the authorized application

    if (
      typeof payload.azp !== 'string' ||
      !this.allowedClientIds.has(payload.azp)
    ) {
      throw this.invalidToken();
    }

    // Validate timestamps

    if (
      typeof payload.iat !== 'number' ||
      typeof payload.exp !== 'number' ||
      !Number.isFinite(payload.iat) ||
      !Number.isFinite(payload.exp) ||
      payload.exp <= payload.iat
    ) {
      throw this.invalidToken();
    }

    const connection = this.connectionClaim
      ? auth0ConnectionName.safeParse(payload[this.connectionClaim]).data
      : undefined;
    const evidence =
      this.recentAuthClaim &&
      authenticationClaim.safeParse(payload[this.recentAuthClaim]);
    const recent = evidence && evidence.success ? evidence.data : undefined;
    const tokenBinding = createHash('sha256').update(token).digest('hex');
    return {
      auth0Id: payload.sub,
      clientId: payload.azp,
      issuedAt: payload.iat,
      expiresAt: payload.exp,
      tokenBinding,
      ...(connection !== undefined && { connection }),
      ...(recent &&
        payload.sub.startsWith('auth0|') &&
        recent.connection === connection &&
        recent.authenticatedAt <= payload.iat &&
        payload.gty !== 'refresh_token' &&
        payload.gty !== 'refresh-token' &&
        payload.gty !== 'oauth2-refresh-token' && {
          recentAuthentication: {
            authenticatedAt: recent.authenticatedAt,
            connection: recent.connection,
            tokenBinding,
          },
        }),
    };
  }

  // ==========================================
  // Error Handling
  // ==========================================

  private handleVerificationError(error: unknown): never {
    if (error instanceof errors.JWTExpired) {
      throw new BusinessException(
        'ACCESS_TOKEN_EXPIRED',
        'Access token has expired',
        HttpStatus.UNAUTHORIZED,
      );
    }

    if (error instanceof errors.JOSEError) {
      const invalidTokenCodes = [
        'ERR_JWT_INVALID',
        'ERR_JWT_CLAIM_VALIDATION_FAILED',
        'ERR_JWS_INVALID',
        'ERR_JWS_SIGNATURE_VERIFICATION_FAILED',
        'ERR_JOSE_ALG_NOT_ALLOWED',
        'ERR_JWKS_NO_MATCHING_KEY',
        'ERR_JOSE_NOT_SUPPORTED',
      ];

      if (invalidTokenCodes.includes(error.code)) {
        throw this.invalidToken();
      }
    }

    this.logger.error(
      'JWT verification failed due to a provider or internal error',
    );

    throw new BusinessException(
      'AUTHENTICATION_SERVICE_UNAVAILABLE',
      'Authentication service is temporarily unavailable',
      HttpStatus.SERVICE_UNAVAILABLE,
    );
  }

  private invalidToken(): BusinessException {
    return new BusinessException(
      'INVALID_ACCESS_TOKEN',
      'Invalid access token',
      HttpStatus.UNAUTHORIZED,
    );
  }
}
