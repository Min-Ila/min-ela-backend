import type { INestApplication } from '@nestjs/common';

import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';

export function setupSwagger(app: INestApplication): void {
  const config = new DocumentBuilder()
    .setTitle('Min-Ela API')
    .setDescription('Min-Ela Backend API Documentation')
    .setVersion('1.0')
    .addBearerAuth()
    .addTag(
      'Admin Catalog',
      'Requires eligible staff access, an ADMIN grant with ALL scope, and verified Admin MFA. Writes also require central catalog auditing.',
    )
    .addTag(
      'Admin - Files',
      'Requires eligible staff access, an ADMIN grant with ALL scope, and verified Admin MFA. Writes also require central file auditing.',
    )
    .build();

  SwaggerModule.setup('docs', app, () =>
    SwaggerModule.createDocument(app, config),
  );
}
