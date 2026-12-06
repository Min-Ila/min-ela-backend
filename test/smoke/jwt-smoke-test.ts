import 'reflect-metadata';

import { readFileSync } from 'node:fs';
import { NestFactory } from '@nestjs/core';

import { AppModule } from '../../project/src/app.module.js';
import { BusinessException } from '../../project/src/common/exceptions/business.exception.js';
import { JwtVerificationService } from '../../project/src/auth/jwt-verification.service.js';

async function bootstrap(): Promise<void> {
  if (process.stdin.isTTY) {
    console.error('Provide an access token through standard input');

    process.exitCode = 1;
    return;
  }

  const token = readFileSync(0, 'utf8').trim();

  if (!token) {
    console.error('Access Token is required');

    process.exitCode = 1;
    return;
  }

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
    abortOnError: false,
  });

  try {
    const jwtVerificationService = app.get(JwtVerificationService);

    console.log('Verifying Auth0 Access Token...');

    const identity = await jwtVerificationService.verifyAccessToken(token);

    console.log(
      JSON.stringify(
        {
          success: true,
          provider: 'Auth0',
          signatureVerified: true,
          issuerVerified: true,
          audienceVerified: true,
          clientVerified: true,
          subjectPresent: Boolean(identity.auth0Id),

          issuedAt: new Date(identity.issuedAt * 1000).toISOString(),

          expiresAt: new Date(identity.expiresAt * 1000).toISOString(),

          lifetimeSeconds: identity.expiresAt - identity.issuedAt,

          remainingSeconds: identity.expiresAt - Math.floor(Date.now() / 1000),
        },
        null,
        2,
      ),
    );
  } finally {
    await app.close();
  }
}

bootstrap().catch((error: unknown) => {
  if (error instanceof BusinessException) {
    console.error('JWT verification failed. HTTP status:', error.getStatus());
  } else {
    console.error(
      'Smoke test failed:',
      error instanceof Error ? error.name : 'Unknown error',
    );
  }

  process.exitCode = 1;
});
