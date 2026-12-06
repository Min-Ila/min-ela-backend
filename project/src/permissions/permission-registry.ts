export const PermissionRegistry = {
  // ==========================================
  // Account & Identity
  // ==========================================

  ACCOUNT_READ: { code: 'account.read', name: 'عرض الحساب الشخصي' },
  ACCOUNT_UPDATE: { code: 'account.update', name: 'تعديل الحساب الشخصي' },
  ACCOUNT_CONTACTS_SYNC: {
    code: 'account.contacts.sync',
    name: 'مزامنة بيانات الاتصال',
  },
  ACCOUNT_PERMISSIONS_READ: {
    code: 'account.permissions.read',
    name: 'عرض الصلاحيات الشخصية',
  },

  // ==========================================
  // Users & Staff
  // ==========================================

  USERS_READ: { code: 'users.read', name: 'عرض المستخدمين' },
  USERS_STATUS_UPDATE: {
    code: 'users.status.update',
    name: 'تغيير حالة المستخدم',
  },

  STAFF_CREATE: { code: 'staff.create', name: 'إنشاء موظف' },
  STAFF_ROLE_UPDATE: { code: 'staff.role.update', name: 'تغيير دور الموظف' },
  STAFF_WAREHOUSE_UPDATE: {
    code: 'staff.warehouse.update',
    name: 'تغيير مستودع الموظف',
  },

  // ==========================================
  // Customer Administration
  // ==========================================

  CUSTOMERS_CONTACTS_SEARCH: {
    code: 'customers.contacts.search',
    name: 'البحث في بيانات اتصال العملاء',
  },
  CUSTOMERS_CONTACTS_REVEAL: {
    code: 'customers.contacts.reveal',
    name: 'كشف بيانات اتصال العميل',
  },
  CUSTOMERS_ADDRESSES_READ: {
    code: 'customers.addresses.read',
    name: 'عرض عناوين العميل',
  },

  // ==========================================
  // Roles & Permissions
  // ==========================================

  ROLES_READ: { code: 'roles.read', name: 'عرض الأدوار' },
  PERMISSIONS_READ: { code: 'permissions.read', name: 'عرض سجل الصلاحيات' },
  ROLES_PERMISSIONS_READ: {
    code: 'roles.permissions.read',
    name: 'عرض صلاحيات الأدوار',
  },

  // ==========================================
  // Geography & Coverage
  // ==========================================

  GOVERNORATES_READ: { code: 'governorates.read', name: 'عرض المحافظات' },
  GOVERNORATES_UPDATE: { code: 'governorates.update', name: 'تعديل المحافظات' },

  DELIVERY_ZONES_READ: {
    code: 'delivery_zones.read',
    name: 'عرض مناطق التوصيل',
  },
  DELIVERY_ZONES_CREATE: {
    code: 'delivery_zones.create',
    name: 'إنشاء منطقة توصيل',
  },
  DELIVERY_ZONES_UPDATE: {
    code: 'delivery_zones.update',
    name: 'تعديل منطقة توصيل',
  },

  AREAS_READ: { code: 'areas.read', name: 'عرض المناطق الإدارية' },
  AREAS_CREATE: { code: 'areas.create', name: 'إنشاء منطقة إدارية' },
  AREAS_UPDATE: { code: 'areas.update', name: 'تعديل منطقة إدارية' },

  GEOGRAPHY_PUBLIC_READ: {
    code: 'geography.public.read',
    name: 'عرض المناطق المتاحة للعملاء',
  },
  COVERAGE_CHECK: { code: 'coverage.check', name: 'التحقق من التغطية' },

  ADDRESSES_READ: { code: 'addresses.read', name: 'عرض العناوين' },
  ADDRESSES_CREATE: { code: 'addresses.create', name: 'إضافة عنوان' },
  ADDRESSES_UPDATE: { code: 'addresses.update', name: 'تعديل عنوان' },
  ADDRESSES_DELETE: { code: 'addresses.delete', name: 'حذف عنوان' },

  // ==========================================
  // Settings
  // ==========================================

  SETTINGS_READ: { code: 'settings.read', name: 'عرض إعدادات النظام' },
  SETTINGS_UPDATE: { code: 'settings.update', name: 'تعديل إعدادات النظام' },

  // ==========================================
  // Files & Audit
  // ==========================================

  FILES_READ: { code: 'files.read', name: 'عرض بيانات الملفات' },
  FILES_UPLOAD: { code: 'files.upload', name: 'رفع ملف' },
  FILES_FINALIZE: { code: 'files.finalize', name: 'تأكيد رفع الملف' },
  FILES_DELETE: { code: 'files.delete', name: 'حذف ملف' },

  AUDIT_READ: { code: 'audit.read', name: 'عرض سجل التدقيق' },
  AUDIT_DETAILS_READ: {
    code: 'audit.details.read',
    name: 'عرض تفاصيل سجل التدقيق',
  },

  // ==========================================
  // Service Catalog
  // ==========================================

  CATALOG_SERVICES_READ: {
    code: 'catalog.services.read',
    name: 'عرض الخدمات الإدارية',
  },
  CATALOG_SERVICES_UPDATE: {
    code: 'catalog.services.update',
    name: 'تعديل الخدمات',
  },

  CATALOG_COMPONENTS_READ: {
    code: 'catalog.components.read',
    name: 'عرض مكونات الخدمات',
  },
  CATALOG_COMPONENTS_UPDATE: {
    code: 'catalog.components.update',
    name: 'تعديل مكونات الخدمات',
  },

  CATALOG_PACKAGES_READ: {
    code: 'catalog.packages.read',
    name: 'عرض الباقات الإدارية',
  },
  CATALOG_PACKAGES_UPDATE: {
    code: 'catalog.packages.update',
    name: 'تعديل الباقات',
  },

  CATALOG_PUBLIC_READ: {
    code: 'catalog.public.read',
    name: 'عرض كتالوج العملاء',
  },

  // ==========================================
  // Pricing & Taxes
  // ==========================================

  PRICING_RATES_READ: { code: 'pricing.rates.read', name: 'عرض التعرفات' },
  PRICING_RATES_CREATE: { code: 'pricing.rates.create', name: 'إنشاء تعرفة' },
  PRICING_RATES_REPLACE: {
    code: 'pricing.rates.replace',
    name: 'استبدال تعرفة',
  },
  PRICING_RATES_RETIRE: { code: 'pricing.rates.retire', name: 'إنهاء تعرفة' },

  PRICING_TAXES_READ: {
    code: 'pricing.taxes.read',
    name: 'عرض معدلات الضرائب',
  },
  PRICING_TAXES_CREATE: {
    code: 'pricing.taxes.create',
    name: 'إنشاء معدل ضريبة',
  },
  PRICING_TAXES_REPLACE: {
    code: 'pricing.taxes.replace',
    name: 'استبدال معدل ضريبة',
  },

  PRICING_MANUAL_OVERRIDE: {
    code: 'pricing.manual.override',
    name: 'تعديل التسعير يدوياً',
  },

  // ==========================================
  // Orders
  // ==========================================

  ORDERS_READ: { code: 'orders.read', name: 'عرض الطلبات' },
  ORDERS_CREATE: { code: 'orders.create', name: 'إنشاء طلب' },
  ORDERS_UPDATE: { code: 'orders.update', name: 'تعديل طلب' },
  ORDERS_CANCEL: { code: 'orders.cancel', name: 'إلغاء طلب' },
  ORDERS_DRAFT_DELETE: { code: 'orders.draft.delete', name: 'حذف مسودة طلب' },

  ORDERS_TIMELINE_READ: {
    code: 'orders.timeline.read',
    name: 'عرض التسلسل الزمني للطلب',
  },
  ORDERS_AMENDMENT_REQUEST: {
    code: 'orders.amendment.request',
    name: 'طلب تعديل الاتفاق',
  },
  ORDERS_COMPLETION_EVALUATE: {
    code: 'orders.completion.evaluate',
    name: 'تقييم اكتمال الطلب',
  },
  ORDERS_BOXES_READ: { code: 'orders.boxes.read', name: 'عرض صناديق الطلب' },

  DASHBOARD_SUMMARY_READ: {
    code: 'dashboard.summary.read',
    name: 'عرض مؤشرات لوحة التحكم',
  },

  // ==========================================
  // Quotes & Booking
  // ==========================================

  QUOTES_READ: { code: 'quotes.read', name: 'عرض عروض الأسعار' },
  QUOTES_REQUEST: { code: 'quotes.request', name: 'طلب عرض سعر' },
  QUOTES_ISSUE: { code: 'quotes.issue', name: 'إصدار عرض سعر' },
  QUOTES_ACCEPT: { code: 'quotes.accept', name: 'قبول عرض السعر' },
  QUOTES_REJECT: { code: 'quotes.reject', name: 'رفض عرض السعر' },

  CALCULATOR_ESTIMATE: {
    code: 'calculator.estimate',
    name: 'استخدام حاسبة الصناديق',
  },

  // ==========================================
  // Storage
  // ==========================================

  STORAGE_EXTENSION_QUOTE: {
    code: 'storage.extension.quote',
    name: 'إصدار عرض تمديد التخزين',
  },
  STORAGE_COMPLETE: { code: 'storage.complete', name: 'تأكيد اكتمال التخزين' },

  // ==========================================
  // Warehouses & Inventory
  // ==========================================

  WAREHOUSES_READ: { code: 'warehouses.read', name: 'عرض المستودعات' },
  WAREHOUSES_CREATE: { code: 'warehouses.create', name: 'إنشاء مستودع' },
  WAREHOUSES_UPDATE: { code: 'warehouses.update', name: 'تعديل مستودع' },

  INVENTORY_STOCK_READ: {
    code: 'inventory.stock.read',
    name: 'عرض أرصدة المخزون',
  },
  INVENTORY_MOVEMENTS_READ: {
    code: 'inventory.movements.read',
    name: 'عرض حركات المخزون',
  },

  // ==========================================
  // Boxes & QR
  // ==========================================

  BOXES_READ: { code: 'boxes.read', name: 'عرض الصناديق' },
  BOXES_REGISTER: { code: 'boxes.register', name: 'تسجيل الصناديق' },
  BOXES_TRANSFER: { code: 'boxes.transfer', name: 'نقل صندوق بين المستودعات' },
  BOXES_CONDITION_UPDATE: {
    code: 'boxes.condition.update',
    name: 'تسجيل واقعة حالة الصندوق',
  },
  BOXES_RECEIVE: { code: 'boxes.receive', name: 'استلام الصناديق مخزنياً' },
  BOXES_QR_READ: {
    code: 'boxes.qr.read',
    name: 'عرض بيانات الصندوق المخولة عبر QR',
  },

  // ==========================================
  // Reservations & Allocations
  // ==========================================

  RESERVATIONS_READ: { code: 'reservations.read', name: 'عرض الحجوزات' },

  ALLOCATIONS_CREATE: { code: 'allocations.create', name: 'تخصيص صندوق' },
  ALLOCATIONS_REPLACE: {
    code: 'allocations.replace',
    name: 'استبدال صندوق مخصص',
  },
  ALLOCATIONS_UNASSIGN: {
    code: 'allocations.unassign',
    name: 'فك تخصيص صندوق',
  },
  ALLOCATIONS_RELEASE: {
    code: 'allocations.release',
    name: 'تحرير تخصيص صندوق',
  },

  // ==========================================
  // Box Contents
  // ==========================================

  BOX_CONTENTS_READ: { code: 'box_contents.read', name: 'عرض محتويات الصندوق' },
  BOX_CONTENTS_CREATE: {
    code: 'box_contents.create',
    name: 'إضافة عنصر إلى الصندوق',
  },
  BOX_CONTENTS_UPDATE: {
    code: 'box_contents.update',
    name: 'تعديل عنصر داخل الصندوق',
  },
  BOX_CONTENTS_DELETE: {
    code: 'box_contents.delete',
    name: 'حذف عنصر من الصندوق',
  },

  // ==========================================
  // Teams & Vehicles
  // ==========================================

  TEAMS_READ: { code: 'teams.read', name: 'عرض الفرق الميدانية' },
  TEAMS_CREATE: { code: 'teams.create', name: 'إنشاء فريق ميداني' },
  TEAMS_UPDATE: { code: 'teams.update', name: 'تعديل فريق ميداني' },

  VEHICLES_READ: { code: 'vehicles.read', name: 'عرض المركبات' },
  VEHICLES_CREATE: { code: 'vehicles.create', name: 'إضافة مركبة' },
  VEHICLES_STATUS_UPDATE: {
    code: 'vehicles.status.update',
    name: 'تغيير حالة المركبة',
  },
  VEHICLES_TRANSFER: { code: 'vehicles.transfer', name: 'نقل تبعية المركبة' },

  // ==========================================
  // Scheduling
  // ==========================================

  SCHEDULING_READ: { code: 'scheduling.read', name: 'عرض جدول الموارد' },
  SCHEDULING_AVAILABILITY_CHECK: {
    code: 'scheduling.availability.check',
    name: 'التحقق من توفر الموارد',
  },
  SCHEDULING_REASSIGN: {
    code: 'scheduling.reassign',
    name: 'إعادة إسناد مهمة',
  },

  AVAILABILITY_WINDOWS_READ: {
    code: 'availability.windows.read',
    name: 'عرض المواعيد المتاحة',
  },

  // ==========================================
  // Tasks
  // ==========================================

  TASKS_READ: { code: 'tasks.read', name: 'عرض المهام' },
  TASKS_ARRIVE: { code: 'tasks.arrive', name: 'تسجيل الوصول للمهمة' },
  TASKS_START: { code: 'tasks.start', name: 'بدء المهمة' },
  TASKS_CHECKLIST_UPDATE: {
    code: 'tasks.checklist.update',
    name: 'تسجيل نتائج قائمة التحقق',
  },
  TASKS_COMPLETE: { code: 'tasks.complete', name: 'إكمال المهمة' },
  TASKS_FAILURE_REPORT: {
    code: 'tasks.failure.report',
    name: 'الإبلاغ عن تعثر المهمة',
  },
  TASKS_PREPARATION_COMPLETE: {
    code: 'tasks.preparation.complete',
    name: 'إكمال تجهيز الطلب',
  },
  TASKS_EXCEPTION_RESOLVE: {
    code: 'tasks.exception.resolve',
    name: 'حل استثناء المهمة',
  },

  // ==========================================
  // Assessments
  // ==========================================

  ASSESSMENTS_REQUEST: { code: 'assessments.request', name: 'طلب معاينة' },
  ASSESSMENTS_READ: { code: 'assessments.read', name: 'عرض المعاينات' },
  ASSESSMENTS_SCHEDULE: { code: 'assessments.schedule', name: 'جدولة معاينة' },
  ASSESSMENTS_REPORT_CREATE: {
    code: 'assessments.report.create',
    name: 'إنشاء تقرير معاينة',
  },
  ASSESSMENTS_REPORT_UPDATE: {
    code: 'assessments.report.update',
    name: 'تعديل تقرير المعاينة',
  },
  ASSESSMENTS_REPORT_SUBMIT: {
    code: 'assessments.report.submit',
    name: 'إرسال تقرير المعاينة',
  },
  ASSESSMENTS_APPROVE: { code: 'assessments.approve', name: 'اعتماد المعاينة' },
  ASSESSMENTS_REJECT: { code: 'assessments.reject', name: 'رفض المعاينة' },
  ASSESSMENTS_CORRECT: {
    code: 'assessments.correct',
    name: 'تصحيح تقرير المعاينة',
  },

  // ==========================================
  // Handovers
  // ==========================================

  HANDOVERS_READ: {
    code: 'handovers.read',
    name: 'عرض عمليات التسليم والاسترجاع',
  },
  HANDOVERS_CREATE: {
    code: 'handovers.create',
    name: 'تسجيل عملية تسليم أو استرجاع',
  },

  // ==========================================
  // Inspections
  // ==========================================

  INSPECTIONS_READ: { code: 'inspections.read', name: 'عرض الفحوص' },
  INSPECTIONS_CREATE: { code: 'inspections.create', name: 'إنشاء فحص' },
  INSPECTIONS_LINES_UPDATE: {
    code: 'inspections.lines.update',
    name: 'تسجيل نتائج الفحص',
  },
  INSPECTIONS_APPROVE: { code: 'inspections.approve', name: 'اعتماد الفحص' },
  INSPECTIONS_VOID: { code: 'inspections.void', name: 'إلغاء مسودة الفحص' },

  INSPECTION_CORRECTION_CREATE: {
    code: 'inspection.correction.create',
    name: 'إنشاء تصحيح فحص',
  },
  INSPECTION_CORRECTION_LINES_UPDATE: {
    code: 'inspection.correction.lines.update',
    name: 'تسجيل نتائج تصحيح الفحص',
  },
  INSPECTION_CORRECTION_APPROVE: {
    code: 'inspection.correction.approve',
    name: 'اعتماد تصحيح الفحص',
  },
  INSPECTION_CORRECTION_VOID: {
    code: 'inspection.correction.void',
    name: 'إلغاء مسودة تصحيح الفحص',
  },

  // ==========================================
  // Operational Issues
  // ==========================================

  ISSUES_READ: { code: 'issues.read', name: 'عرض المشكلات التشغيلية' },
  ISSUES_CREATE: { code: 'issues.create', name: 'إنشاء مشكلة تشغيلية' },
  ISSUES_ASSIGN: { code: 'issues.assign', name: 'إسناد مشكلة تشغيلية' },
  ISSUES_RESOLVE: { code: 'issues.resolve', name: 'حل مشكلة تشغيلية' },
  ISSUES_DISMISS: { code: 'issues.dismiss', name: 'استبعاد مشكلة تشغيلية' },

  // ==========================================
  // Invoices
  // ==========================================

  INVOICES_READ: { code: 'invoices.read', name: 'عرض الفواتير' },
  INVOICES_ISSUE: { code: 'invoices.issue', name: 'إصدار فاتورة' },
  INVOICES_ADJUST: {
    code: 'invoices.adjust',
    name: 'إصدار تعديل مالي للفاتورة',
  },

  // ==========================================
  // Payments & Receipts
  // ==========================================

  PAYMENTS_READ: { code: 'payments.read', name: 'عرض المدفوعات' },
  PAYMENTS_CASH_RECORD: {
    code: 'payments.cash.record',
    name: 'تسجيل قبض نقدي للخدمة',
  },
  RECEIPTS_READ: { code: 'receipts.read', name: 'عرض الإيصالات' },

  // ==========================================
  // Refunds
  // ==========================================

  REFUNDS_READ: { code: 'refunds.read', name: 'عرض عمليات الرد المالي' },
  REFUNDS_CREATE: { code: 'refunds.create', name: 'إنشاء طلب رد مالي' },
  REFUNDS_COMPLETE: {
    code: 'refunds.complete',
    name: 'تسجيل إتمام الرد المالي',
  },
  REFUNDS_FAIL: { code: 'refunds.fail', name: 'تسجيل فشل الرد المالي' },
  REFUNDS_CANCEL: { code: 'refunds.cancel', name: 'إلغاء رد مالي معلق' },

  // ==========================================
  // Deposits & Settlements
  // ==========================================

  DEPOSITS_READ: { code: 'deposits.read', name: 'عرض بيانات الضمان' },
  DEPOSITS_CASH_RECORD: {
    code: 'deposits.cash.record',
    name: 'تسجيل قبض الضمان النقدي',
  },

  DEPOSITS_SETTLEMENT_PREVIEW: {
    code: 'deposits.settlement.preview',
    name: 'معاينة تسوية الضمان',
  },
  DEPOSITS_SETTLEMENT_APPROVE: {
    code: 'deposits.settlement.approve',
    name: 'اعتماد تسوية الضمان',
  },
  DEPOSITS_SETTLEMENT_READ: {
    code: 'deposits.settlement.read',
    name: 'عرض تسوية الضمان',
  },
  DEPOSITS_SETTLEMENT_COMPLETE: {
    code: 'deposits.settlement.complete',
    name: 'إكمال تسوية الضمان',
  },

  FINANCE_RECONCILIATION_READ: {
    code: 'finance.reconciliation.read',
    name: 'عرض المصالحة المالية',
  },

  // ==========================================
  // Financial Corrections
  // ==========================================

  FINANCE_CORRECTION_READ: {
    code: 'finance.correction.read',
    name: 'عرض التصحيحات المالية',
  },
  FINANCE_CORRECTION_REQUEST: {
    code: 'finance.correction.request',
    name: 'طلب تصحيح مالي',
  },
  FINANCE_CORRECTION_APPROVE: {
    code: 'finance.correction.approve',
    name: 'اعتماد تصحيح مالي',
  },
  FINANCE_CORRECTION_REJECT: {
    code: 'finance.correction.reject',
    name: 'رفض تصحيح مالي',
  },
  FINANCE_CORRECTION_REFUND: {
    code: 'finance.correction.refund',
    name: 'إنشاء رد ناتج عن تصحيح مالي',
  },

  // ==========================================
  // Notifications
  // ==========================================

  NOTIFICATIONS_READ: { code: 'notifications.read', name: 'عرض الإشعارات' },
  NOTIFICATIONS_MARK_READ: {
    code: 'notifications.mark_read',
    name: 'تعليم الإشعار كمقروء',
  },
} as const;

export type PermissionDefinition =
  (typeof PermissionRegistry)[keyof typeof PermissionRegistry];

export type PermissionCode = PermissionDefinition['code'];
