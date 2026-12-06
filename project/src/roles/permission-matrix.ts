import { RoleCode } from './role-code.enum.js';
import { PermissionScope } from './permission-scope.enum.js';

import { PermissionRegistry as P } from '../permissions/permission-registry.js';

import type {
  PermissionCode,
  PermissionDefinition,
} from '../permissions/permission-registry.js';

// ==========================================
// Types
// ==========================================

type GrantedScope = Exclude<PermissionScope, PermissionScope.TEAM>;

export interface PermissionMatrixGrant {
  readonly permissionCode: PermissionCode;
  readonly scope: GrantedScope;
}

// ==========================================
// Helper
// ==========================================

function grant(
  scope: GrantedScope,
  ...permissions: PermissionDefinition[]
): PermissionMatrixGrant[] {
  return permissions.map((permission) => ({
    permissionCode: permission.code,
    scope,
  }));
}

// ==========================================
// Shared Account Permissions
// ==========================================

const sharedPermissions = grant(
  PermissionScope.OWN,

  P.ACCOUNT_READ,
  P.ACCOUNT_UPDATE,
  P.ACCOUNT_CONTACTS_SYNC,
  P.ACCOUNT_PERMISSIONS_READ,

  P.NOTIFICATIONS_READ,
  P.NOTIFICATIONS_MARK_READ,
);

// ==========================================
// ADMIN
// ==========================================

const adminPermissions = grant(
  PermissionScope.ALL,

  // Users & Staff
  P.USERS_READ,
  P.USERS_STATUS_UPDATE,

  P.STAFF_CREATE,
  P.STAFF_ROLE_UPDATE,
  P.STAFF_WAREHOUSE_UPDATE,

  // Customer Administration
  P.CUSTOMERS_CONTACTS_SEARCH,
  P.CUSTOMERS_CONTACTS_REVEAL,
  P.CUSTOMERS_ADDRESSES_READ,

  // Roles & Permissions
  P.ROLES_READ,
  P.PERMISSIONS_READ,
  P.ROLES_PERMISSIONS_READ,

  // Geography
  P.GOVERNORATES_READ,
  P.GOVERNORATES_UPDATE,

  P.DELIVERY_ZONES_READ,
  P.DELIVERY_ZONES_CREATE,
  P.DELIVERY_ZONES_UPDATE,

  P.AREAS_READ,
  P.AREAS_UPDATE,

  // System Settings
  P.SETTINGS_READ,
  P.SETTINGS_UPDATE,

  // Files
  P.FILES_READ,
  P.FILES_UPLOAD,
  P.FILES_FINALIZE,
  P.FILES_DELETE,

  // Audit
  P.AUDIT_READ,
  P.AUDIT_DETAILS_READ,

  // Service Catalog
  P.CATALOG_SERVICES_READ,
  P.CATALOG_SERVICES_UPDATE,

  P.CATALOG_COMPONENTS_READ,
  P.CATALOG_COMPONENTS_UPDATE,

  P.CATALOG_PACKAGES_READ,
  P.CATALOG_PACKAGES_UPDATE,

  // Pricing
  P.PRICING_RATES_READ,
  P.PRICING_RATES_CREATE,
  P.PRICING_RATES_REPLACE,
  P.PRICING_RATES_RETIRE,

  P.PRICING_TAXES_READ,
  P.PRICING_MANUAL_OVERRIDE,

  // Orders & Quotes
  P.ORDERS_READ,
  P.QUOTES_ISSUE,
  P.DASHBOARD_SUMMARY_READ,

  // Warehouses
  P.WAREHOUSES_READ,
  P.WAREHOUSES_CREATE,
  P.WAREHOUSES_UPDATE,

  // Teams
  P.TEAMS_READ,
  P.TEAMS_CREATE,
  P.TEAMS_UPDATE,

  // Vehicles
  P.VEHICLES_READ,
  P.VEHICLES_CREATE,
  P.VEHICLES_STATUS_UPDATE,
  P.VEHICLES_TRANSFER,

  // Invoices
  P.INVOICES_READ,
  P.INVOICES_ISSUE,
  P.INVOICES_ADJUST,

  // Payments & Receipts
  P.PAYMENTS_READ,
  P.PAYMENTS_CASH_RECORD,
  P.RECEIPTS_READ,

  // Refunds
  P.REFUNDS_READ,
  P.REFUNDS_CREATE,
  P.REFUNDS_COMPLETE,
  P.REFUNDS_FAIL,
  P.REFUNDS_CANCEL,

  // Deposits & Settlements
  P.DEPOSITS_READ,
  P.DEPOSITS_CASH_RECORD,

  P.DEPOSITS_SETTLEMENT_PREVIEW,
  P.DEPOSITS_SETTLEMENT_APPROVE,
  P.DEPOSITS_SETTLEMENT_READ,
  P.DEPOSITS_SETTLEMENT_COMPLETE,

  // Financial Corrections
  P.FINANCE_CORRECTION_READ,
  P.FINANCE_CORRECTION_REQUEST,
  P.FINANCE_CORRECTION_APPROVE,
  P.FINANCE_CORRECTION_REJECT,
  P.FINANCE_CORRECTION_REFUND,

  P.FINANCE_RECONCILIATION_READ,
);

// ==========================================
// CUSTOMER
// ==========================================

const customerPermissions = [
  ...grant(
    PermissionScope.ALL,

    P.GEOGRAPHY_PUBLIC_READ,
    P.COVERAGE_CHECK,
    P.CATALOG_PUBLIC_READ,
    P.CALCULATOR_ESTIMATE,
    P.AVAILABILITY_WINDOWS_READ,
  ),

  ...grant(
    PermissionScope.OWN,

    // Addresses
    P.ADDRESSES_READ,
    P.ADDRESSES_CREATE,
    P.ADDRESSES_UPDATE,
    P.ADDRESSES_DELETE,

    // Orders
    P.ORDERS_READ,
    P.ORDERS_CREATE,
    P.ORDERS_UPDATE,
    P.ORDERS_DRAFT_DELETE,
    P.ORDERS_CANCEL,
    P.ORDERS_TIMELINE_READ,
    P.ORDERS_AMENDMENT_REQUEST,
    P.ORDERS_BOXES_READ,

    // Quotes
    P.QUOTES_READ,
    P.QUOTES_REQUEST,
    P.QUOTES_ACCEPT,
    P.QUOTES_REJECT,

    // Assessments
    P.ASSESSMENTS_REQUEST,

    // Boxes & Contents
    P.BOXES_QR_READ,
    P.BOX_CONTENTS_READ,
    P.BOX_CONTENTS_CREATE,
    P.BOX_CONTENTS_UPDATE,
    P.BOX_CONTENTS_DELETE,

    // Personal Financial Records
    P.INVOICES_READ,
    P.RECEIPTS_READ,
    P.DEPOSITS_READ,
  ),
];

// ==========================================
// OPERATIONS
// ==========================================

const operationsPermissions = grant(
  PermissionScope.WAREHOUSE,

  // Orders & Quotes
  P.ORDERS_READ,
  P.ORDERS_COMPLETION_EVALUATE,
  P.QUOTES_ISSUE,

  // Storage
  P.STORAGE_EXTENSION_QUOTE,
  P.STORAGE_COMPLETE,

  // Scheduling
  P.SCHEDULING_READ,
  P.SCHEDULING_AVAILABILITY_CHECK,
  P.SCHEDULING_REASSIGN,

  // Tasks
  P.TASKS_READ,
  P.TASKS_EXCEPTION_RESOLVE,

  // Assessments
  P.ASSESSMENTS_READ,
  P.ASSESSMENTS_SCHEDULE,
  P.ASSESSMENTS_REPORT_CREATE,
  P.ASSESSMENTS_REPORT_UPDATE,
  P.ASSESSMENTS_REPORT_SUBMIT,
  P.ASSESSMENTS_APPROVE,
  P.ASSESSMENTS_REJECT,
  P.ASSESSMENTS_CORRECT,

  // Inspections
  P.INSPECTIONS_READ,

  P.INSPECTION_CORRECTION_CREATE,
  P.INSPECTION_CORRECTION_LINES_UPDATE,
  P.INSPECTION_CORRECTION_APPROVE,
  P.INSPECTION_CORRECTION_VOID,

  // Operational Issues
  P.ISSUES_READ,
  P.ISSUES_CREATE,
  P.ISSUES_ASSIGN,
  P.ISSUES_RESOLVE,
  P.ISSUES_DISMISS,
);

// ==========================================
// INVENTORY
// ==========================================

const inventoryPermissions = grant(
  PermissionScope.WAREHOUSE,

  // Warehouses & Inventory
  P.WAREHOUSES_READ,
  P.INVENTORY_STOCK_READ,
  P.INVENTORY_MOVEMENTS_READ,

  // Boxes
  P.BOXES_READ,
  P.BOXES_REGISTER,
  P.BOXES_TRANSFER,
  P.BOXES_CONDITION_UPDATE,
  P.BOXES_RECEIVE,
  P.BOXES_QR_READ,

  // Reservations
  P.RESERVATIONS_READ,

  // Allocations
  P.ALLOCATIONS_CREATE,
  P.ALLOCATIONS_REPLACE,
  P.ALLOCATIONS_UNASSIGN,
  P.ALLOCATIONS_RELEASE,

  // Tasks
  P.TASKS_PREPARATION_COMPLETE,
);

// ==========================================
// FIELD TEAM LEADER
// ==========================================

const fieldTeamLeaderPermissions = grant(
  PermissionScope.ASSIGNED,

  // Tasks
  P.TASKS_READ,
  P.TASKS_ARRIVE,
  P.TASKS_START,
  P.TASKS_CHECKLIST_UPDATE,
  P.TASKS_COMPLETE,
  P.TASKS_FAILURE_REPORT,

  // Boxes
  P.BOXES_QR_READ,

  // Box Contents
  P.BOX_CONTENTS_READ,
  P.BOX_CONTENTS_CREATE,
  P.BOX_CONTENTS_UPDATE,
  P.BOX_CONTENTS_DELETE,

  // Handovers
  P.HANDOVERS_READ,
  P.HANDOVERS_CREATE,

  // Inspections
  P.INSPECTIONS_CREATE,
  P.INSPECTIONS_LINES_UPDATE,
  P.INSPECTIONS_APPROVE,
  P.INSPECTIONS_VOID,

  // Operational Issues
  P.ISSUES_CREATE,

  // Actual Cash Execution
  P.PAYMENTS_CASH_RECORD,
  P.DEPOSITS_CASH_RECORD,
);

// ==========================================
// Deferred Permissions
// ==========================================

export const DeferredPermissionCodes = [
  P.AREAS_CREATE.code,
  P.PRICING_TAXES_CREATE.code,
  P.PRICING_TAXES_REPLACE.code,
] as const satisfies readonly PermissionCode[];

// ==========================================
// Final Permission Matrix
// ==========================================

export const PermissionMatrix: Readonly<
  Record<RoleCode, readonly PermissionMatrixGrant[]>
> = {
  [RoleCode.ADMIN]: [...sharedPermissions, ...adminPermissions],

  [RoleCode.CUSTOMER]: [...sharedPermissions, ...customerPermissions],

  [RoleCode.OPERATIONS]: [...sharedPermissions, ...operationsPermissions],

  [RoleCode.INVENTORY]: [...sharedPermissions, ...inventoryPermissions],

  [RoleCode.FIELD_TEAM_LEADER]: [
    ...sharedPermissions,
    ...fieldTeamLeaderPermissions,
  ],
};
