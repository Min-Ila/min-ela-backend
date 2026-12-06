import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module.js';
import { RolesModule } from '../roles/roles.module.js';
import { AdminAuditController } from './admin-audit.controller.js';
import { AdminAuditQueryService } from './admin-audit-query.service.js';
import { AuditModule } from './audit.module.js';

@Module({
  imports: [AuditModule, AuthModule, RolesModule],
  controllers: [AdminAuditController],
  providers: [AdminAuditQueryService],
})
export class AdminAuditModule {}
