import 'reflect-metadata';

import { NestFactory } from '@nestjs/core';

import { AppModule } from '../../project/src/app.module.js';
import { Auth0Service } from '../../project/src/auth0/auth0.service.js';
import { BusinessException } from '../../project/src/common/exceptions/business.exception.js';

async function bootstrap(): Promise<void> {
  const auth0Id = process.argv[2]?.trim();

  if (!auth0Id) {
    console.error('Auth0 User ID is required');
    process.exitCode = 1;
    return;
  }

  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
    abortOnError: false,
  });

  try {
    const auth0Service = app.get(Auth0Service);

    console.log('Connecting to Auth0 Management API...');

    const user = await auth0Service.getUserByIdOrThrow(auth0Id);

    console.log(
      JSON.stringify(
        {
          success: true,
          provider: 'Auth0',
          userFound: true,
          identityMatches: user.auth0Id === auth0Id,
          hasEmail: Boolean(user.email),
          emailVerified: user.emailVerified,
          hasFirstName: Boolean(user.firstName),
          hasLastName: Boolean(user.lastName),
          hasProfilePicture: Boolean(user.picture),
          blocked: user.blocked,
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
    console.error('Smoke test failed. HTTP status:', error.getStatus());
  } else {
    console.error(
      'Smoke test failed:',
      error instanceof Error ? error.name : 'Unknown error',
    );
  }

  process.exitCode = 1;
});
