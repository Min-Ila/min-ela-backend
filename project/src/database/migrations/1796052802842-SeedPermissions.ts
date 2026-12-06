import type {
  MigrationInterface,
  QueryRunner,
} from 'typeorm';

const SNAPSHOT = {
  "permissions": [
    {
      "code": "account.read",
      "name": "عرض الحساب الشخصي"
    },
    {
      "code": "account.update",
      "name": "تعديل الحساب الشخصي"
    },
    {
      "code": "account.contacts.sync",
      "name": "مزامنة بيانات الاتصال"
    },
    {
      "code": "account.permissions.read",
      "name": "عرض الصلاحيات الشخصية"
    },
    {
      "code": "users.read",
      "name": "عرض المستخدمين"
    },
    {
      "code": "users.status.update",
      "name": "تغيير حالة المستخدم"
    },
    {
      "code": "staff.create",
      "name": "إنشاء موظف"
    },
    {
      "code": "staff.role.update",
      "name": "تغيير دور الموظف"
    },
    {
      "code": "staff.warehouse.update",
      "name": "تغيير مستودع الموظف"
    },
    {
      "code": "roles.read",
      "name": "عرض الأدوار"
    },
    {
      "code": "permissions.read",
      "name": "عرض سجل الصلاحيات"
    },
    {
      "code": "roles.permissions.read",
      "name": "عرض صلاحيات الأدوار"
    },
    {
      "code": "governorates.read",
      "name": "عرض المحافظات"
    },
    {
      "code": "governorates.update",
      "name": "تعديل المحافظات"
    },
    {
      "code": "delivery_zones.read",
      "name": "عرض مناطق التوصيل"
    },
    {
      "code": "delivery_zones.create",
      "name": "إنشاء منطقة توصيل"
    },
    {
      "code": "delivery_zones.update",
      "name": "تعديل منطقة توصيل"
    },
    {
      "code": "areas.read",
      "name": "عرض المناطق الإدارية"
    },
    {
      "code": "areas.create",
      "name": "إنشاء منطقة إدارية"
    },
    {
      "code": "areas.update",
      "name": "تعديل منطقة إدارية"
    },
    {
      "code": "geography.public.read",
      "name": "عرض المناطق المتاحة للعملاء"
    },
    {
      "code": "coverage.check",
      "name": "التحقق من التغطية"
    },
    {
      "code": "addresses.read",
      "name": "عرض العناوين"
    },
    {
      "code": "addresses.create",
      "name": "إضافة عنوان"
    },
    {
      "code": "addresses.update",
      "name": "تعديل عنوان"
    },
    {
      "code": "addresses.delete",
      "name": "حذف عنوان"
    },
    {
      "code": "settings.read",
      "name": "عرض إعدادات النظام"
    },
    {
      "code": "settings.update",
      "name": "تعديل إعدادات النظام"
    },
    {
      "code": "files.read",
      "name": "عرض بيانات الملفات"
    },
    {
      "code": "files.upload",
      "name": "رفع ملف"
    },
    {
      "code": "files.finalize",
      "name": "تأكيد رفع الملف"
    },
    {
      "code": "files.delete",
      "name": "حذف ملف"
    },
    {
      "code": "audit.read",
      "name": "عرض سجل التدقيق"
    },
    {
      "code": "catalog.services.read",
      "name": "عرض الخدمات الإدارية"
    },
    {
      "code": "catalog.services.update",
      "name": "تعديل الخدمات"
    },
    {
      "code": "catalog.components.read",
      "name": "عرض مكونات الخدمات"
    },
    {
      "code": "catalog.components.update",
      "name": "تعديل مكونات الخدمات"
    },
    {
      "code": "catalog.packages.read",
      "name": "عرض الباقات الإدارية"
    },
    {
      "code": "catalog.packages.update",
      "name": "تعديل الباقات"
    },
    {
      "code": "catalog.public.read",
      "name": "عرض كتالوج العملاء"
    },
    {
      "code": "pricing.rates.read",
      "name": "عرض التعرفات"
    },
    {
      "code": "pricing.rates.create",
      "name": "إنشاء تعرفة"
    },
    {
      "code": "pricing.rates.replace",
      "name": "استبدال تعرفة"
    },
    {
      "code": "pricing.rates.retire",
      "name": "إنهاء تعرفة"
    },
    {
      "code": "pricing.taxes.read",
      "name": "عرض معدلات الضرائب"
    },
    {
      "code": "pricing.taxes.create",
      "name": "إنشاء معدل ضريبة"
    },
    {
      "code": "pricing.taxes.replace",
      "name": "استبدال معدل ضريبة"
    },
    {
      "code": "pricing.manual.override",
      "name": "تعديل التسعير يدوياً"
    },
    {
      "code": "orders.read",
      "name": "عرض الطلبات"
    },
    {
      "code": "orders.create",
      "name": "إنشاء طلب"
    },
    {
      "code": "orders.update",
      "name": "تعديل طلب"
    },
    {
      "code": "orders.cancel",
      "name": "إلغاء طلب"
    },
    {
      "code": "orders.timeline.read",
      "name": "عرض التسلسل الزمني للطلب"
    },
    {
      "code": "orders.amendment.request",
      "name": "طلب تعديل الاتفاق"
    },
    {
      "code": "orders.completion.evaluate",
      "name": "تقييم اكتمال الطلب"
    },
    {
      "code": "orders.boxes.read",
      "name": "عرض صناديق الطلب"
    },
    {
      "code": "dashboard.summary.read",
      "name": "عرض مؤشرات لوحة التحكم"
    },
    {
      "code": "quotes.read",
      "name": "عرض عروض الأسعار"
    },
    {
      "code": "quotes.request",
      "name": "طلب عرض سعر"
    },
    {
      "code": "quotes.issue",
      "name": "إصدار عرض سعر"
    },
    {
      "code": "quotes.accept",
      "name": "قبول عرض السعر"
    },
    {
      "code": "quotes.reject",
      "name": "رفض عرض السعر"
    },
    {
      "code": "calculator.estimate",
      "name": "استخدام حاسبة الصناديق"
    },
    {
      "code": "storage.extension.quote",
      "name": "إصدار عرض تمديد التخزين"
    },
    {
      "code": "storage.complete",
      "name": "تأكيد اكتمال التخزين"
    },
    {
      "code": "warehouses.read",
      "name": "عرض المستودعات"
    },
    {
      "code": "warehouses.create",
      "name": "إنشاء مستودع"
    },
    {
      "code": "warehouses.update",
      "name": "تعديل مستودع"
    },
    {
      "code": "inventory.stock.read",
      "name": "عرض أرصدة المخزون"
    },
    {
      "code": "inventory.movements.read",
      "name": "عرض حركات المخزون"
    },
    {
      "code": "boxes.read",
      "name": "عرض الصناديق"
    },
    {
      "code": "boxes.register",
      "name": "تسجيل الصناديق"
    },
    {
      "code": "boxes.transfer",
      "name": "نقل صندوق بين المستودعات"
    },
    {
      "code": "boxes.condition.update",
      "name": "تسجيل واقعة حالة الصندوق"
    },
    {
      "code": "boxes.receive",
      "name": "استلام الصناديق مخزنياً"
    },
    {
      "code": "boxes.qr.read",
      "name": "عرض بيانات الصندوق المخولة عبر QR"
    },
    {
      "code": "reservations.read",
      "name": "عرض الحجوزات"
    },
    {
      "code": "allocations.create",
      "name": "تخصيص صندوق"
    },
    {
      "code": "allocations.replace",
      "name": "استبدال صندوق مخصص"
    },
    {
      "code": "allocations.unassign",
      "name": "فك تخصيص صندوق"
    },
    {
      "code": "allocations.release",
      "name": "تحرير تخصيص صندوق"
    },
    {
      "code": "box_contents.read",
      "name": "عرض محتويات الصندوق"
    },
    {
      "code": "box_contents.create",
      "name": "إضافة عنصر إلى الصندوق"
    },
    {
      "code": "box_contents.update",
      "name": "تعديل عنصر داخل الصندوق"
    },
    {
      "code": "box_contents.delete",
      "name": "حذف عنصر من الصندوق"
    },
    {
      "code": "teams.read",
      "name": "عرض الفرق الميدانية"
    },
    {
      "code": "teams.create",
      "name": "إنشاء فريق ميداني"
    },
    {
      "code": "teams.update",
      "name": "تعديل فريق ميداني"
    },
    {
      "code": "vehicles.read",
      "name": "عرض المركبات"
    },
    {
      "code": "vehicles.create",
      "name": "إضافة مركبة"
    },
    {
      "code": "vehicles.status.update",
      "name": "تغيير حالة المركبة"
    },
    {
      "code": "vehicles.transfer",
      "name": "نقل تبعية المركبة"
    },
    {
      "code": "scheduling.read",
      "name": "عرض جدول الموارد"
    },
    {
      "code": "scheduling.availability.check",
      "name": "التحقق من توفر الموارد"
    },
    {
      "code": "scheduling.reassign",
      "name": "إعادة إسناد مهمة"
    },
    {
      "code": "availability.windows.read",
      "name": "عرض المواعيد المتاحة"
    },
    {
      "code": "tasks.read",
      "name": "عرض المهام"
    },
    {
      "code": "tasks.arrive",
      "name": "تسجيل الوصول للمهمة"
    },
    {
      "code": "tasks.start",
      "name": "بدء المهمة"
    },
    {
      "code": "tasks.checklist.update",
      "name": "تسجيل نتائج قائمة التحقق"
    },
    {
      "code": "tasks.complete",
      "name": "إكمال المهمة"
    },
    {
      "code": "tasks.failure.report",
      "name": "الإبلاغ عن تعثر المهمة"
    },
    {
      "code": "tasks.preparation.complete",
      "name": "إكمال تجهيز الطلب"
    },
    {
      "code": "tasks.exception.resolve",
      "name": "حل استثناء المهمة"
    },
    {
      "code": "assessments.request",
      "name": "طلب معاينة"
    },
    {
      "code": "assessments.read",
      "name": "عرض المعاينات"
    },
    {
      "code": "assessments.schedule",
      "name": "جدولة معاينة"
    },
    {
      "code": "assessments.report.create",
      "name": "إنشاء تقرير معاينة"
    },
    {
      "code": "assessments.report.update",
      "name": "تعديل تقرير المعاينة"
    },
    {
      "code": "assessments.report.submit",
      "name": "إرسال تقرير المعاينة"
    },
    {
      "code": "assessments.approve",
      "name": "اعتماد المعاينة"
    },
    {
      "code": "assessments.reject",
      "name": "رفض المعاينة"
    },
    {
      "code": "assessments.correct",
      "name": "تصحيح تقرير المعاينة"
    },
    {
      "code": "handovers.read",
      "name": "عرض عمليات التسليم والاسترجاع"
    },
    {
      "code": "handovers.create",
      "name": "تسجيل عملية تسليم أو استرجاع"
    },
    {
      "code": "inspections.read",
      "name": "عرض الفحوص"
    },
    {
      "code": "inspections.create",
      "name": "إنشاء فحص"
    },
    {
      "code": "inspections.lines.update",
      "name": "تسجيل نتائج الفحص"
    },
    {
      "code": "inspections.approve",
      "name": "اعتماد الفحص"
    },
    {
      "code": "inspections.void",
      "name": "إلغاء مسودة الفحص"
    },
    {
      "code": "inspection.correction.create",
      "name": "إنشاء تصحيح فحص"
    },
    {
      "code": "inspection.correction.lines.update",
      "name": "تسجيل نتائج تصحيح الفحص"
    },
    {
      "code": "inspection.correction.approve",
      "name": "اعتماد تصحيح الفحص"
    },
    {
      "code": "inspection.correction.void",
      "name": "إلغاء مسودة تصحيح الفحص"
    },
    {
      "code": "issues.read",
      "name": "عرض المشكلات التشغيلية"
    },
    {
      "code": "issues.create",
      "name": "إنشاء مشكلة تشغيلية"
    },
    {
      "code": "issues.assign",
      "name": "إسناد مشكلة تشغيلية"
    },
    {
      "code": "issues.resolve",
      "name": "حل مشكلة تشغيلية"
    },
    {
      "code": "issues.dismiss",
      "name": "استبعاد مشكلة تشغيلية"
    },
    {
      "code": "invoices.read",
      "name": "عرض الفواتير"
    },
    {
      "code": "invoices.issue",
      "name": "إصدار فاتورة"
    },
    {
      "code": "invoices.adjust",
      "name": "إصدار تعديل مالي للفاتورة"
    },
    {
      "code": "payments.read",
      "name": "عرض المدفوعات"
    },
    {
      "code": "payments.cash.record",
      "name": "تسجيل قبض نقدي للخدمة"
    },
    {
      "code": "receipts.read",
      "name": "عرض الإيصالات"
    },
    {
      "code": "refunds.read",
      "name": "عرض عمليات الرد المالي"
    },
    {
      "code": "refunds.create",
      "name": "إنشاء طلب رد مالي"
    },
    {
      "code": "refunds.complete",
      "name": "تسجيل إتمام الرد المالي"
    },
    {
      "code": "refunds.fail",
      "name": "تسجيل فشل الرد المالي"
    },
    {
      "code": "refunds.cancel",
      "name": "إلغاء رد مالي معلق"
    },
    {
      "code": "deposits.read",
      "name": "عرض بيانات الضمان"
    },
    {
      "code": "deposits.cash.record",
      "name": "تسجيل قبض الضمان النقدي"
    },
    {
      "code": "deposits.settlement.preview",
      "name": "معاينة تسوية الضمان"
    },
    {
      "code": "deposits.settlement.approve",
      "name": "اعتماد تسوية الضمان"
    },
    {
      "code": "deposits.settlement.read",
      "name": "عرض تسوية الضمان"
    },
    {
      "code": "deposits.settlement.complete",
      "name": "إكمال تسوية الضمان"
    },
    {
      "code": "finance.reconciliation.read",
      "name": "عرض المصالحة المالية"
    },
    {
      "code": "finance.correction.read",
      "name": "عرض التصحيحات المالية"
    },
    {
      "code": "finance.correction.request",
      "name": "طلب تصحيح مالي"
    },
    {
      "code": "finance.correction.approve",
      "name": "اعتماد تصحيح مالي"
    },
    {
      "code": "finance.correction.reject",
      "name": "رفض تصحيح مالي"
    },
    {
      "code": "finance.correction.refund",
      "name": "إنشاء رد ناتج عن تصحيح مالي"
    },
    {
      "code": "notifications.read",
      "name": "عرض الإشعارات"
    },
    {
      "code": "notifications.mark_read",
      "name": "تعليم الإشعار كمقروء"
    }
  ],
  "grants": [
    {
      "roleCode": "ADMIN",
      "permissionCode": "account.read",
      "scope": "OWN"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "account.update",
      "scope": "OWN"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "account.contacts.sync",
      "scope": "OWN"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "account.permissions.read",
      "scope": "OWN"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "notifications.read",
      "scope": "OWN"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "notifications.mark_read",
      "scope": "OWN"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "users.read",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "users.status.update",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "staff.create",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "staff.role.update",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "staff.warehouse.update",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "roles.read",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "permissions.read",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "roles.permissions.read",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "governorates.read",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "governorates.update",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "delivery_zones.read",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "delivery_zones.create",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "delivery_zones.update",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "areas.read",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "areas.create",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "areas.update",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "settings.read",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "settings.update",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "files.read",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "files.upload",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "files.finalize",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "files.delete",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "audit.read",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "catalog.services.read",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "catalog.services.update",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "catalog.components.read",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "catalog.packages.read",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "catalog.packages.update",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "pricing.rates.read",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "pricing.rates.create",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "pricing.rates.replace",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "pricing.rates.retire",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "pricing.taxes.read",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "pricing.manual.override",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "orders.read",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "quotes.issue",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "dashboard.summary.read",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "warehouses.read",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "warehouses.create",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "warehouses.update",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "teams.read",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "teams.create",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "teams.update",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "vehicles.read",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "vehicles.create",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "vehicles.status.update",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "vehicles.transfer",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "invoices.read",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "invoices.issue",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "invoices.adjust",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "payments.read",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "payments.cash.record",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "receipts.read",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "refunds.read",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "refunds.create",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "refunds.complete",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "refunds.fail",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "refunds.cancel",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "deposits.read",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "deposits.cash.record",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "deposits.settlement.preview",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "deposits.settlement.approve",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "deposits.settlement.read",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "deposits.settlement.complete",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "finance.correction.read",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "finance.correction.request",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "finance.correction.approve",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "finance.correction.reject",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "finance.correction.refund",
      "scope": "ALL"
    },
    {
      "roleCode": "ADMIN",
      "permissionCode": "finance.reconciliation.read",
      "scope": "ALL"
    },
    {
      "roleCode": "CUSTOMER",
      "permissionCode": "account.read",
      "scope": "OWN"
    },
    {
      "roleCode": "CUSTOMER",
      "permissionCode": "account.update",
      "scope": "OWN"
    },
    {
      "roleCode": "CUSTOMER",
      "permissionCode": "account.contacts.sync",
      "scope": "OWN"
    },
    {
      "roleCode": "CUSTOMER",
      "permissionCode": "account.permissions.read",
      "scope": "OWN"
    },
    {
      "roleCode": "CUSTOMER",
      "permissionCode": "notifications.read",
      "scope": "OWN"
    },
    {
      "roleCode": "CUSTOMER",
      "permissionCode": "notifications.mark_read",
      "scope": "OWN"
    },
    {
      "roleCode": "CUSTOMER",
      "permissionCode": "geography.public.read",
      "scope": "ALL"
    },
    {
      "roleCode": "CUSTOMER",
      "permissionCode": "coverage.check",
      "scope": "ALL"
    },
    {
      "roleCode": "CUSTOMER",
      "permissionCode": "catalog.public.read",
      "scope": "ALL"
    },
    {
      "roleCode": "CUSTOMER",
      "permissionCode": "calculator.estimate",
      "scope": "ALL"
    },
    {
      "roleCode": "CUSTOMER",
      "permissionCode": "availability.windows.read",
      "scope": "ALL"
    },
    {
      "roleCode": "CUSTOMER",
      "permissionCode": "addresses.read",
      "scope": "OWN"
    },
    {
      "roleCode": "CUSTOMER",
      "permissionCode": "addresses.create",
      "scope": "OWN"
    },
    {
      "roleCode": "CUSTOMER",
      "permissionCode": "addresses.update",
      "scope": "OWN"
    },
    {
      "roleCode": "CUSTOMER",
      "permissionCode": "addresses.delete",
      "scope": "OWN"
    },
    {
      "roleCode": "CUSTOMER",
      "permissionCode": "orders.read",
      "scope": "OWN"
    },
    {
      "roleCode": "CUSTOMER",
      "permissionCode": "orders.create",
      "scope": "OWN"
    },
    {
      "roleCode": "CUSTOMER",
      "permissionCode": "orders.update",
      "scope": "OWN"
    },
    {
      "roleCode": "CUSTOMER",
      "permissionCode": "orders.cancel",
      "scope": "OWN"
    },
    {
      "roleCode": "CUSTOMER",
      "permissionCode": "orders.timeline.read",
      "scope": "OWN"
    },
    {
      "roleCode": "CUSTOMER",
      "permissionCode": "orders.amendment.request",
      "scope": "OWN"
    },
    {
      "roleCode": "CUSTOMER",
      "permissionCode": "orders.boxes.read",
      "scope": "OWN"
    },
    {
      "roleCode": "CUSTOMER",
      "permissionCode": "quotes.read",
      "scope": "OWN"
    },
    {
      "roleCode": "CUSTOMER",
      "permissionCode": "quotes.request",
      "scope": "OWN"
    },
    {
      "roleCode": "CUSTOMER",
      "permissionCode": "quotes.accept",
      "scope": "OWN"
    },
    {
      "roleCode": "CUSTOMER",
      "permissionCode": "quotes.reject",
      "scope": "OWN"
    },
    {
      "roleCode": "CUSTOMER",
      "permissionCode": "assessments.request",
      "scope": "OWN"
    },
    {
      "roleCode": "CUSTOMER",
      "permissionCode": "boxes.qr.read",
      "scope": "OWN"
    },
    {
      "roleCode": "CUSTOMER",
      "permissionCode": "box_contents.read",
      "scope": "OWN"
    },
    {
      "roleCode": "CUSTOMER",
      "permissionCode": "box_contents.create",
      "scope": "OWN"
    },
    {
      "roleCode": "CUSTOMER",
      "permissionCode": "box_contents.update",
      "scope": "OWN"
    },
    {
      "roleCode": "CUSTOMER",
      "permissionCode": "box_contents.delete",
      "scope": "OWN"
    },
    {
      "roleCode": "CUSTOMER",
      "permissionCode": "invoices.read",
      "scope": "OWN"
    },
    {
      "roleCode": "CUSTOMER",
      "permissionCode": "receipts.read",
      "scope": "OWN"
    },
    {
      "roleCode": "CUSTOMER",
      "permissionCode": "deposits.read",
      "scope": "OWN"
    },
    {
      "roleCode": "OPERATIONS",
      "permissionCode": "account.read",
      "scope": "OWN"
    },
    {
      "roleCode": "OPERATIONS",
      "permissionCode": "account.update",
      "scope": "OWN"
    },
    {
      "roleCode": "OPERATIONS",
      "permissionCode": "account.contacts.sync",
      "scope": "OWN"
    },
    {
      "roleCode": "OPERATIONS",
      "permissionCode": "account.permissions.read",
      "scope": "OWN"
    },
    {
      "roleCode": "OPERATIONS",
      "permissionCode": "notifications.read",
      "scope": "OWN"
    },
    {
      "roleCode": "OPERATIONS",
      "permissionCode": "notifications.mark_read",
      "scope": "OWN"
    },
    {
      "roleCode": "OPERATIONS",
      "permissionCode": "orders.read",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "OPERATIONS",
      "permissionCode": "orders.completion.evaluate",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "OPERATIONS",
      "permissionCode": "quotes.issue",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "OPERATIONS",
      "permissionCode": "storage.extension.quote",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "OPERATIONS",
      "permissionCode": "storage.complete",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "OPERATIONS",
      "permissionCode": "scheduling.read",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "OPERATIONS",
      "permissionCode": "scheduling.availability.check",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "OPERATIONS",
      "permissionCode": "scheduling.reassign",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "OPERATIONS",
      "permissionCode": "tasks.read",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "OPERATIONS",
      "permissionCode": "tasks.exception.resolve",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "OPERATIONS",
      "permissionCode": "assessments.read",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "OPERATIONS",
      "permissionCode": "assessments.schedule",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "OPERATIONS",
      "permissionCode": "assessments.report.create",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "OPERATIONS",
      "permissionCode": "assessments.report.update",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "OPERATIONS",
      "permissionCode": "assessments.report.submit",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "OPERATIONS",
      "permissionCode": "assessments.approve",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "OPERATIONS",
      "permissionCode": "assessments.reject",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "OPERATIONS",
      "permissionCode": "assessments.correct",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "OPERATIONS",
      "permissionCode": "inspections.read",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "OPERATIONS",
      "permissionCode": "inspection.correction.create",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "OPERATIONS",
      "permissionCode": "inspection.correction.lines.update",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "OPERATIONS",
      "permissionCode": "inspection.correction.approve",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "OPERATIONS",
      "permissionCode": "inspection.correction.void",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "OPERATIONS",
      "permissionCode": "issues.read",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "OPERATIONS",
      "permissionCode": "issues.create",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "OPERATIONS",
      "permissionCode": "issues.assign",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "OPERATIONS",
      "permissionCode": "issues.resolve",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "OPERATIONS",
      "permissionCode": "issues.dismiss",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "INVENTORY",
      "permissionCode": "account.read",
      "scope": "OWN"
    },
    {
      "roleCode": "INVENTORY",
      "permissionCode": "account.update",
      "scope": "OWN"
    },
    {
      "roleCode": "INVENTORY",
      "permissionCode": "account.contacts.sync",
      "scope": "OWN"
    },
    {
      "roleCode": "INVENTORY",
      "permissionCode": "account.permissions.read",
      "scope": "OWN"
    },
    {
      "roleCode": "INVENTORY",
      "permissionCode": "notifications.read",
      "scope": "OWN"
    },
    {
      "roleCode": "INVENTORY",
      "permissionCode": "notifications.mark_read",
      "scope": "OWN"
    },
    {
      "roleCode": "INVENTORY",
      "permissionCode": "warehouses.read",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "INVENTORY",
      "permissionCode": "inventory.stock.read",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "INVENTORY",
      "permissionCode": "inventory.movements.read",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "INVENTORY",
      "permissionCode": "boxes.read",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "INVENTORY",
      "permissionCode": "boxes.register",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "INVENTORY",
      "permissionCode": "boxes.transfer",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "INVENTORY",
      "permissionCode": "boxes.condition.update",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "INVENTORY",
      "permissionCode": "boxes.receive",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "INVENTORY",
      "permissionCode": "boxes.qr.read",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "INVENTORY",
      "permissionCode": "reservations.read",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "INVENTORY",
      "permissionCode": "allocations.create",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "INVENTORY",
      "permissionCode": "allocations.replace",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "INVENTORY",
      "permissionCode": "allocations.unassign",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "INVENTORY",
      "permissionCode": "allocations.release",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "INVENTORY",
      "permissionCode": "tasks.preparation.complete",
      "scope": "WAREHOUSE"
    },
    {
      "roleCode": "FIELD_TEAM_LEADER",
      "permissionCode": "account.read",
      "scope": "OWN"
    },
    {
      "roleCode": "FIELD_TEAM_LEADER",
      "permissionCode": "account.update",
      "scope": "OWN"
    },
    {
      "roleCode": "FIELD_TEAM_LEADER",
      "permissionCode": "account.contacts.sync",
      "scope": "OWN"
    },
    {
      "roleCode": "FIELD_TEAM_LEADER",
      "permissionCode": "account.permissions.read",
      "scope": "OWN"
    },
    {
      "roleCode": "FIELD_TEAM_LEADER",
      "permissionCode": "notifications.read",
      "scope": "OWN"
    },
    {
      "roleCode": "FIELD_TEAM_LEADER",
      "permissionCode": "notifications.mark_read",
      "scope": "OWN"
    },
    {
      "roleCode": "FIELD_TEAM_LEADER",
      "permissionCode": "tasks.read",
      "scope": "ASSIGNED"
    },
    {
      "roleCode": "FIELD_TEAM_LEADER",
      "permissionCode": "tasks.arrive",
      "scope": "ASSIGNED"
    },
    {
      "roleCode": "FIELD_TEAM_LEADER",
      "permissionCode": "tasks.start",
      "scope": "ASSIGNED"
    },
    {
      "roleCode": "FIELD_TEAM_LEADER",
      "permissionCode": "tasks.checklist.update",
      "scope": "ASSIGNED"
    },
    {
      "roleCode": "FIELD_TEAM_LEADER",
      "permissionCode": "tasks.complete",
      "scope": "ASSIGNED"
    },
    {
      "roleCode": "FIELD_TEAM_LEADER",
      "permissionCode": "tasks.failure.report",
      "scope": "ASSIGNED"
    },
    {
      "roleCode": "FIELD_TEAM_LEADER",
      "permissionCode": "boxes.qr.read",
      "scope": "ASSIGNED"
    },
    {
      "roleCode": "FIELD_TEAM_LEADER",
      "permissionCode": "box_contents.read",
      "scope": "ASSIGNED"
    },
    {
      "roleCode": "FIELD_TEAM_LEADER",
      "permissionCode": "box_contents.create",
      "scope": "ASSIGNED"
    },
    {
      "roleCode": "FIELD_TEAM_LEADER",
      "permissionCode": "box_contents.update",
      "scope": "ASSIGNED"
    },
    {
      "roleCode": "FIELD_TEAM_LEADER",
      "permissionCode": "box_contents.delete",
      "scope": "ASSIGNED"
    },
    {
      "roleCode": "FIELD_TEAM_LEADER",
      "permissionCode": "handovers.read",
      "scope": "ASSIGNED"
    },
    {
      "roleCode": "FIELD_TEAM_LEADER",
      "permissionCode": "handovers.create",
      "scope": "ASSIGNED"
    },
    {
      "roleCode": "FIELD_TEAM_LEADER",
      "permissionCode": "inspections.create",
      "scope": "ASSIGNED"
    },
    {
      "roleCode": "FIELD_TEAM_LEADER",
      "permissionCode": "inspections.lines.update",
      "scope": "ASSIGNED"
    },
    {
      "roleCode": "FIELD_TEAM_LEADER",
      "permissionCode": "inspections.approve",
      "scope": "ASSIGNED"
    },
    {
      "roleCode": "FIELD_TEAM_LEADER",
      "permissionCode": "inspections.void",
      "scope": "ASSIGNED"
    },
    {
      "roleCode": "FIELD_TEAM_LEADER",
      "permissionCode": "issues.create",
      "scope": "ASSIGNED"
    },
    {
      "roleCode": "FIELD_TEAM_LEADER",
      "permissionCode": "payments.cash.record",
      "scope": "ASSIGNED"
    },
    {
      "roleCode": "FIELD_TEAM_LEADER",
      "permissionCode": "deposits.cash.record",
      "scope": "ASSIGNED"
    }
  ]
};

export class SeedPermissions1796052802842
  implements MigrationInterface
{
  public async up(
    queryRunner: QueryRunner,
  ): Promise<void> {

    const permissions = await queryRunner.query(
      `
      INSERT INTO "permissions" ("code", "name")
      SELECT p.code, p.name
      FROM jsonb_to_recordset($1::jsonb)
        AS p(code text, name text)
      RETURNING "id"
      `,
      [JSON.stringify(SNAPSHOT.permissions)],
    );

    if (permissions.length !== SNAPSHOT.permissions.length) {
      throw new Error('Permission insertion count mismatch');
    }

    const grants = await queryRunner.query(
      `
      INSERT INTO "role_permissions" (
        "role_id",
        "permission_id",
        "scope"
      )
      SELECT
        r.id,
        p.id,
        g.scope::permission_scope_enum
      FROM jsonb_to_recordset($1::jsonb)
        AS g(
          "roleCode" text,
          "permissionCode" text,
          scope text
        )
      INNER JOIN "roles" r
        ON r.code = g."roleCode"
      INNER JOIN "permissions" p
        ON p.code = g."permissionCode"
      RETURNING "role_id", "permission_id"
      `,
      [JSON.stringify(SNAPSHOT.grants)],
    );

    if (grants.length !== SNAPSHOT.grants.length) {
      throw new Error('Permission grant count mismatch');
    }
  }

  public async down(
    queryRunner: QueryRunner,
  ): Promise<void> {

    await queryRunner.query(
      `
      DELETE FROM "role_permissions" rp
      USING
        "roles" r,
        "permissions" p,
        jsonb_to_recordset($1::jsonb)
          AS g(
            "roleCode" text,
            "permissionCode" text,
            scope text
          )
      WHERE rp.role_id = r.id
        AND rp.permission_id = p.id
        AND r.code = g."roleCode"
        AND p.code = g."permissionCode"
      `,
      [JSON.stringify(SNAPSHOT.grants)],
    );

    await queryRunner.query(
      `
      DELETE FROM "permissions"
      WHERE "code" IN (
        SELECT p.code
        FROM jsonb_to_recordset($1::jsonb)
          AS p(code text, name text)
      )
      `,
      [JSON.stringify(SNAPSHOT.permissions)],
    );
  }
}
