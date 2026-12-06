import {
  CanActivate,
  ExecutionContext,
  HttpStatus,
  Injectable,
} from '@nestjs/common';

import { BusinessException } from '../common/exceptions/business.exception.js';

import { JwtVerificationService } from './jwt-verification.service.js';

import type { AuthRequest } from './auth-request.interface.js';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwtVerificationService: JwtVerificationService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthRequest>();

    if (request.identity) return true;

    const token = this.extractBearerToken(request.headers.authorization);

    const identity = await this.jwtVerificationService.verifyAccessToken(token);

    request.identity = identity;

    return true;
  }

  // ==========================================
  // Extract Bearer Token
  // ==========================================

  private extractBearerToken(authorization: string | undefined): string {
    if (!authorization) {
      throw new BusinessException(
        'ACCESS_TOKEN_REQUIRED',
        'Access token is required',
        HttpStatus.UNAUTHORIZED,
      );
    }

    const match = /^Bearer +([^\s,]+)$/i.exec(authorization);

    const token = match?.[1];

    if (!token) {
      throw new BusinessException(
        'INVALID_AUTHORIZATION_HEADER',
        'Invalid authorization header',
        HttpStatus.UNAUTHORIZED,
      );
    }

    return token;
  }
}
