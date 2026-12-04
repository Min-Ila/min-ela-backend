import { describe, expect, it } from 'vitest';

import { PermissionRegistry as P } from '../../../src/permissions/permission-registry.js';

import type { PermissionCode } from '../../../src/permissions/permission-registry.js';

import {
  PermissionMatrix,
  DeferredPermissionCodes,
} from '../../../src/roles/permission-matrix.js';

import { RoleCode } from '../../../src/roles/role-code.enum.js';
import { PermissionScope } from '../../../src/roles/permission-scope.enum.js';

describe('Permission Registry & Matrix', () => {
  const roles = Object.values(RoleCode);
  const permissions = Object.values(P);

  const registeredCodes = new Set(
    permissions.map((permission) => permission.code),
  );

  const allGrants = Object.values(PermissionMatrix).flat();

  function getScope(
    role: RoleCode,
    code: PermissionCode,
  ): PermissionScope | null {
    return (
      PermissionMatrix[role].find((grant) => grant.permissionCode === code)
        ?.scope ?? null
    );
  }

  // ==========================================
  // Permission Registry
  // ==========================================

  describe('Permission Registry', () => {
    it('should contain permissions', () => {
      expect(permissions.length).toBeGreaterThan(0);
    });

    it('should have unique permission codes', () => {
      expect(registeredCodes.size).toBe(permissions.length);
    });

    it('should have unique permission names', () => {
      const names = permissions.map((permission) => permission.name);

      expect(new Set(names).size).toBe(names.length);
    });

    it('should have valid permission codes', () => {
      for (const permission of permissions) {
        expect(permission.code).toMatch(
          /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/,
        );

        expect(permission.code).toBe(permission.code.trim());

        expect(permission.code.length).toBeLessThanOrEqual(100);
      }
    });

    it('should have valid permission names', () => {
      for (const permission of permissions) {
        expect(permission.name.trim().length).toBeGreaterThan(0);

        expect(permission.name).toBe(permission.name.trim());

        expect(permission.name.length).toBeLessThanOrEqual(100);
      }
    });
  });

  // ==========================================
  // Matrix Integrity
  // ==========================================

  describe('Matrix Integrity', () => {
    it('should contain exactly the five approved roles', () => {
      expect(Object.keys(PermissionMatrix).sort()).toEqual(
        [
          'ADMIN',
          'CUSTOMER',
          'OPERATIONS',
          'INVENTORY',
          'FIELD_TEAM_LEADER',
        ].sort(),
      );
    });

    it('should only grant registered permissions', () => {
      for (const grant of allGrants) {
        expect(registeredCodes.has(grant.permissionCode)).toBe(true);
      }
    });

    it.each(roles)('should not duplicate permissions for %s', (role) => {
      const codes = PermissionMatrix[role].map((grant) => grant.permissionCode);

      expect(new Set(codes).size).toBe(codes.length);
    });

    it('should not grant unsupported scopes', () => {
      const supportedScopes = [
        PermissionScope.ALL,
        PermissionScope.OWN,
        PermissionScope.WAREHOUSE,
        PermissionScope.ASSIGNED,
      ];

      for (const grant of allGrants) {
        expect(supportedScopes).toContain(grant.scope);
      }
    });

    it('should not grant TEAM scope', () => {
      const grantedScopes: PermissionScope[] = allGrants.map(
        (grant) => grant.scope,
      );

      expect(grantedScopes).not.toContain(PermissionScope.TEAM);
    });

    it('should grant or explicitly defer every permission', () => {
      const coveredCodes = new Set([
        ...allGrants.map((grant) => grant.permissionCode),
        ...DeferredPermissionCodes,
      ]);

      expect(coveredCodes).toEqual(registeredCodes);
    });
  });

  // ==========================================
  // Deferred Permissions
  // ==========================================

  describe('Deferred Permissions', () => {
    it('should have unique deferred permission codes', () => {
      expect(new Set(DeferredPermissionCodes).size).toBe(
        DeferredPermissionCodes.length,
      );
    });

    it('should only defer registered permissions', () => {
      for (const code of DeferredPermissionCodes) {
        expect(registeredCodes.has(code)).toBe(true);
      }
    });

    it('should not grant deferred permissions', () => {
      for (const code of DeferredPermissionCodes) {
        for (const role of roles) {
          expect(getScope(role, code)).toBeNull();
        }
      }
    });
  });

  // ==========================================
  // Shared Permissions
  // ==========================================

  describe('Shared Permissions', () => {
    const sharedCodes = [
      P.ACCOUNT_READ.code,
      P.ACCOUNT_UPDATE.code,
      P.ACCOUNT_CONTACTS_SYNC.code,
      P.ACCOUNT_PERMISSIONS_READ.code,
      P.NOTIFICATIONS_READ.code,
      P.NOTIFICATIONS_MARK_READ.code,
    ];

    it.each(roles)(
      'should grant shared permissions with OWN scope to %s',
      (role) => {
        for (const code of sharedCodes) {
          expect(getScope(role, code)).toBe(PermissionScope.OWN);
        }
      },
    );
  });

  // ==========================================
  // ADMIN
  // ==========================================

  describe('ADMIN', () => {
    it('should manage users and staff', () => {
      const codes = [
        P.USERS_READ.code,
        P.USERS_STATUS_UPDATE.code,
        P.STAFF_CREATE.code,
        P.STAFF_ROLE_UPDATE.code,
        P.STAFF_WAREHOUSE_UPDATE.code,
      ];

      for (const code of codes) {
        expect(getScope(RoleCode.ADMIN, code)).toBe(PermissionScope.ALL);
      }
    });

    it('should not have an implicit permission bypass', () => {
      expect(getScope(RoleCode.ADMIN, P.ORDERS_CREATE.code)).toBeNull();

      expect(getScope(RoleCode.ADMIN, P.QUOTES_ACCEPT.code)).toBeNull();

      expect(getScope(RoleCode.ADMIN, P.TASKS_COMPLETE.code)).toBeNull();
    });

    it('should only use ALL or OWN scopes', () => {
      for (const grant of PermissionMatrix[RoleCode.ADMIN]) {
        expect([PermissionScope.ALL, PermissionScope.OWN]).toContain(
          grant.scope,
        );
      }
    });
  });

  // ==========================================
  // CUSTOMER
  // ==========================================

  describe('CUSTOMER', () => {
    it('grants draft deletion only to the customer with OWN scope', () => {
      for (const role of Object.values(RoleCode)) {
        expect(getScope(role, P.ORDERS_DRAFT_DELETE.code)).toBe(
          role === RoleCode.CUSTOMER ? PermissionScope.OWN : null,
        );
      }
    });

    it('should manage only owned orders', () => {
      const codes = [
        P.ORDERS_READ.code,
        P.ORDERS_CREATE.code,
        P.ORDERS_UPDATE.code,
        P.ORDERS_CANCEL.code,
        P.QUOTES_ACCEPT.code,
        P.QUOTES_REJECT.code,
      ];

      for (const code of codes) {
        expect(getScope(RoleCode.CUSTOMER, code)).toBe(PermissionScope.OWN);
      }
    });

    it('should access public catalog data', () => {
      expect(getScope(RoleCode.CUSTOMER, P.CATALOG_PUBLIC_READ.code)).toBe(
        PermissionScope.ALL,
      );
    });

    it('should not have administrative permissions', () => {
      const codes = [
        P.USERS_READ.code,
        P.STAFF_CREATE.code,
        P.ROLES_READ.code,
        P.PERMISSIONS_READ.code,
        P.PRICING_RATES_CREATE.code,
        P.FINANCE_CORRECTION_APPROVE.code,
      ];

      for (const code of codes) {
        expect(getScope(RoleCode.CUSTOMER, code)).toBeNull();
      }
    });

    it('should only use OWN or ALL scopes', () => {
      for (const grant of PermissionMatrix[RoleCode.CUSTOMER]) {
        expect([PermissionScope.OWN, PermissionScope.ALL]).toContain(
          grant.scope,
        );
      }
    });

    it('should only use ALL for approved shared data operations', () => {
      const allowedCodes = new Set<PermissionCode>([
        P.GEOGRAPHY_PUBLIC_READ.code,
        P.COVERAGE_CHECK.code,
        P.CATALOG_PUBLIC_READ.code,
        P.CALCULATOR_ESTIMATE.code,
        P.AVAILABILITY_WINDOWS_READ.code,
      ]);

      const actualCodes = new Set(
        PermissionMatrix[RoleCode.CUSTOMER]
          .filter((grant) => grant.scope === PermissionScope.ALL)
          .map((grant) => grant.permissionCode),
      );

      expect(actualCodes).toEqual(allowedCodes);
    });
  });

  // ==========================================
  // OPERATIONS
  // ==========================================

  describe('OPERATIONS', () => {
    it('should access operational resources within its warehouse', () => {
      const codes = [
        P.ORDERS_READ.code,
        P.QUOTES_ISSUE.code,
        P.TASKS_READ.code,
        P.SCHEDULING_READ.code,
        P.SCHEDULING_REASSIGN.code,
      ];

      for (const code of codes) {
        expect(getScope(RoleCode.OPERATIONS, code)).toBe(
          PermissionScope.WAREHOUSE,
        );
      }
    });

    it('should not accept quotes on behalf of customers', () => {
      expect(getScope(RoleCode.OPERATIONS, P.QUOTES_ACCEPT.code)).toBeNull();
    });

    it('should only use WAREHOUSE or OWN scopes', () => {
      for (const grant of PermissionMatrix[RoleCode.OPERATIONS]) {
        expect([PermissionScope.WAREHOUSE, PermissionScope.OWN]).toContain(
          grant.scope,
        );
      }
    });
  });

  // ==========================================
  // INVENTORY
  // ==========================================

  describe('INVENTORY', () => {
    it('should manage warehouse inventory', () => {
      const codes = [
        P.BOXES_READ.code,
        P.BOXES_REGISTER.code,
        P.ALLOCATIONS_CREATE.code,
        P.INVENTORY_STOCK_READ.code,
        P.INVENTORY_MOVEMENTS_READ.code,
      ];

      for (const code of codes) {
        expect(getScope(RoleCode.INVENTORY, code)).toBe(
          PermissionScope.WAREHOUSE,
        );
      }
    });

    it('should not access private box contents', () => {
      expect(getScope(RoleCode.INVENTORY, P.BOX_CONTENTS_READ.code)).toBeNull();
    });

    it('should only use WAREHOUSE or OWN scopes', () => {
      for (const grant of PermissionMatrix[RoleCode.INVENTORY]) {
        expect([PermissionScope.WAREHOUSE, PermissionScope.OWN]).toContain(
          grant.scope,
        );
      }
    });
  });

  // ==========================================
  // FIELD TEAM LEADER
  // ==========================================

  describe('FIELD_TEAM_LEADER', () => {
    it('should execute assigned tasks only', () => {
      const codes = [
        P.TASKS_READ.code,
        P.TASKS_ARRIVE.code,
        P.TASKS_START.code,
        P.TASKS_COMPLETE.code,
        P.HANDOVERS_CREATE.code,
        P.INSPECTIONS_CREATE.code,
      ];

      for (const code of codes) {
        expect(getScope(RoleCode.FIELD_TEAM_LEADER, code)).toBe(
          PermissionScope.ASSIGNED,
        );
      }
    });

    it('should not reassign tasks', () => {
      expect(
        getScope(RoleCode.FIELD_TEAM_LEADER, P.SCHEDULING_REASSIGN.code),
      ).toBeNull();
    });

    it('should only use ASSIGNED or OWN scopes', () => {
      for (const grant of PermissionMatrix[RoleCode.FIELD_TEAM_LEADER]) {
        expect([PermissionScope.ASSIGNED, PermissionScope.OWN]).toContain(
          grant.scope,
        );
      }
    });
  });

  // ==========================================
  // Financial Authorization
  // ==========================================

  describe('Financial Authorization', () => {
    const adminOnlyCodes = [
      P.PRICING_MANUAL_OVERRIDE.code,
      P.INVOICES_ISSUE.code,
      P.INVOICES_ADJUST.code,
      P.PAYMENTS_READ.code,
      P.REFUNDS_CREATE.code,
      P.REFUNDS_CANCEL.code,
      P.DEPOSITS_SETTLEMENT_APPROVE.code,
      P.FINANCE_CORRECTION_REQUEST.code,
      P.FINANCE_CORRECTION_APPROVE.code,
      P.FINANCE_CORRECTION_REJECT.code,
      P.FINANCE_CORRECTION_REFUND.code,
      P.FINANCE_RECONCILIATION_READ.code,
      P.REFUNDS_COMPLETE.code,
    ];

    it('should restrict financial administration to ADMIN', () => {
      for (const code of adminOnlyCodes) {
        for (const role of roles) {
          expect(getScope(role, code)).toBe(
            role === RoleCode.ADMIN ? PermissionScope.ALL : null,
          );
        }
      }
    });

    it('should allow assigned cash execution for field leaders', () => {
      const codes = [P.PAYMENTS_CASH_RECORD.code, P.DEPOSITS_CASH_RECORD.code];

      for (const code of codes) {
        for (const role of roles) {
          const expectedScope =
            role === RoleCode.ADMIN
              ? PermissionScope.ALL
              : role === RoleCode.FIELD_TEAM_LEADER
                ? PermissionScope.ASSIGNED
                : null;

          expect(getScope(role, code)).toBe(expectedScope);
        }
      }
    });

    it('should restrict customers to their own financial records', () => {
      const codes = [
        P.INVOICES_READ.code,
        P.RECEIPTS_READ.code,
        P.DEPOSITS_READ.code,
      ];

      for (const code of codes) {
        expect(getScope(RoleCode.CUSTOMER, code)).toBe(PermissionScope.OWN);
      }
    });
  });
});
