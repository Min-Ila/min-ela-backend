import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { JwtVerificationService } from './jwt-verification.service.js';
import { JwtAuthGuard } from './jwt-auth.guard.js';

@Module({
  imports: [ConfigModule],

  providers: [JwtVerificationService, JwtAuthGuard],

  exports: [JwtVerificationService, JwtAuthGuard],
})
export class AuthModule {}
