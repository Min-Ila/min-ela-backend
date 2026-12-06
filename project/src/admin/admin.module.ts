import { Global, Module, type DynamicModule } from '@nestjs/common';
import { AdminAuditModule } from '../audit/admin-audit.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { STAFF_SESSION_RELEASE } from '../auth/staff-sessions.js';
import { AuthModule } from '../auth/auth.module.js';
import { ProviderOperationsModule } from '../auth/provider-operations/provider-operations.module.js';
import { GeographyModule } from '../geography/geography.module.js';
import { IdempotencyModule } from '../idempotency/idempotency.module.js';
import {
  AdminWarehousesController,
  AdminWarehouseEligibilityController,
} from '../inventory/admin-warehouses.controller.js';
import { InventoryModule } from '../inventory/inventory.module.js';
import { PermissionsController } from '../permissions/permissions.controller.js';
import { PermissionsModule } from '../permissions/permissions.module.js';
import { RolesController } from '../roles/roles.controller.js';
import { RolesModule } from '../roles/roles.module.js';
import {
  StaffIamModule,
  StaffInvitationsHttpModule,
} from '../staff-onboarding/staff-iam.module.js';
import {
  AdminCustomerLifecycleController,
  AdminStaffAssignmentsController,
  AdminStaffDirectoryController,
  AdminStaffLifecycleController,
  AdminStaffReactivationController,
} from './admin-accounts.controller.js';
import { AdminRecovery } from './admin-recovery.service.js';
import { AdminAccounts } from './admin-accounts.service.js';
import {
  ADMIN_RECOVERY_RELEASE,
  productionRecoveryRehearsed,
  ADMIN_RELEASE_POLICY,
  STAFF_OPERATIONAL_ASSIGNMENTS,
  productionAdminRelease,
  type AdminRelease,
} from './admin-release.js';

@Module({
  imports: [
    AuditModule,
    AuthModule,
    GeographyModule,
    IdempotencyModule,
    InventoryModule,
    ProviderOperationsModule,
  ],
  providers: [AdminAccounts, AdminRecovery],
  exports: [AdminAccounts, AdminRecovery],
})
class AdminAccountServicesModule {}

@Global()
@Module({})
class AdminReleaseBindings {
  static forRelease(
    release: AdminRelease,
    recoveryRehearsed: boolean,
  ): DynamicModule {
    const providers = [
      { provide: ADMIN_RELEASE_POLICY, useValue: release },
      { provide: STAFF_SESSION_RELEASE, useValue: release.R0 },
      {
        provide: ADMIN_RECOVERY_RELEASE,
        useValue: release.R0 && recoveryRehearsed,
      },
      {
        provide: STAFF_OPERATIONAL_ASSIGNMENTS,
        useValue: release.R0 && release.R1 && release.R7 && release.R8,
      },
    ];
    return { module: AdminReleaseBindings, providers, exports: providers };
  }
}

@Module({})
export class AdminReleaseHttpModule {
  static compose(
    release: AdminRelease,
    recoveryRehearsed = false,
  ): DynamicModule {
    const r1 = release.R0 && release.R1;
    const r8 = r1 && release.R7 && release.R8;
    return {
      module: AdminReleaseHttpModule,
      imports: [
        ...(release.R0
          ? [AdminReleaseBindings.forRelease(release, recoveryRehearsed)]
          : []),
        ...(r1 ? [AdminAccountServicesModule, StaffInvitationsHttpModule] : []),
        ...(release.R0 ? [StaffIamModule] : []),
        ...(r1 && release.R3 ? [RolesModule, PermissionsModule] : []),
        ...(r1 && release.R7 ? [InventoryModule] : []),
      ],
      controllers: [
        ...(r1
          ? [
              AdminStaffDirectoryController,
              AdminStaffLifecycleController,
              AdminCustomerLifecycleController,
            ]
          : []),
        ...(r1 && release.R3 ? [RolesController, PermissionsController] : []),
        ...(r1 && release.R7 ? [AdminWarehousesController] : []),
        ...(r8
          ? [
              AdminWarehouseEligibilityController,
              AdminStaffAssignmentsController,
            ]
          : []),
        ...(r8 && release.R9 ? [AdminStaffReactivationController] : []),
      ],
    };
  }
}

@Module({
  imports: [
    AdminAuditModule,
    AdminReleaseHttpModule.compose(
      productionAdminRelease,
      productionRecoveryRehearsed,
    ),
  ],
})
export class AdminModule {}
