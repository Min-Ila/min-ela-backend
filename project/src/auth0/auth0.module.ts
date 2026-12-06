import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { Auth0Service } from './auth0.service.js';

@Module({
  imports: [ConfigModule],

  providers: [Auth0Service],

  exports: [Auth0Service],
})
export class Auth0Module {}
