# نقلة سهلة | Naqlah Sahlah — API Specification & Implementation Backlog

**Document version 1.1 · API /v1 · MVP · REST API · Design proposal / not implemented**

مرجع للفريق Backend / Frontend / QA. مرتب حسب واجهة الوصول، يبدأ بـ Admin ثم الهوية المشتركة والعميل والعمليات والمخزون وقائد الفريق والمجال المالي (ليس دوراً). داخل كل مجموعة P0 ثم P1 ثم P2، وترتيب الاعتماد داخل كل مجموعة قدر الإمكان. جميع المسارات والأسماء وعقود HTTP في هذه الوثيقة **مقترحات تنفيذية** مبنية على النظام الحالي، وليست توثيقاً لخادم عامل أو مصفوفة صلاحيات معتمدة نهائياً. لا تعديل بنيوي للـERD؛ ملاحظات الأدوار محدثة.

## 0. المرجعية ودليل القراءة

- `ERDMINELAFINAL.puml` (V38 RC4 corrected + five-role documentation delta): مصدر البنية الحالية، 49 جدولاً؛ لا إنشاء جداول جديدة لتلبية المسارات المقترحة.
- `Naqlah_Sahlah_System_Handbook.md`: منطق الأعمال، وحدود MVP، تعريفات الأدوار والموديولات (M01–M31)، وخاصة الأقسام 6–11 و14 والملاحق A–D.
- `mvp_feature_decisions_01_27_rev3(2).md`: قرارات الأعمال السابقة غير المتعارضة مع المخطط الحالي؛ لا إعادة `room_label`، لا حذف `box_content_items` أو `financial_corrections`.
- المصدر البنيوي يتغلب على الوثائق القديمة، والقرار الصريح الأحدث من المالك يتغلب عليها جميعاً. عند غموض سياسة أعمال، أوقف المسار المتأثر ولا تخترع قيمة.
- أولوية P0: أساس أو مسار حرج. P1: إكمال MVP، الاستثناءات والتصحيحات؛ **ليست ميزات مؤجلة خارج MVP**، وبعضها شرط للإطلاق. P2: تحسين قراءة/تشغيل ورقابة، اختياري فقط إذا وافق مالك المنتج على التأجيل. هذه أولويات تنفيذ مقترحة وليست مقياساً لخطورة الأمان أو إلغاء نطاق.
- عدد المسارات المقترحة: **183** (P0=106، P1=67، P2=10). العدد يحصي HTTP method + path، لا عدد use cases الفريدة. بعض المسارات المالية الخاصة بالدور تستدعي نفس الخدمة الداخلية (لا تكرار منطق).
- الجداول التالية: `?` = اختياري بحسب العقد، `[]` = مجموعة، `—` = لا payload إضافي. حقول GET في query إلا path params؛ POST/PATCH/PUT في body إلا path params؛ DELETE المعلل يفضل command POST إذا لم يدعم العميل body. الأسماء PascalCase للـDTO المقترح وليست كيانات خاماً.

## 1. فهرس APIs حسب واجهة الوصول والأولوية

الأدوار الخمسة: `ADMIN`, `CUSTOMER`, `OPERATIONS`, `INVENTORY`, `FIELD_TEAM_LEADER`. Shared وFinance مجموعتان وظيفيتان لا تمثلان أدواراً إضافية.


| مجموعة المسارات | P0 | P1 | P2 | الإجمالي |
|---|---:|---:|---:|---:|
| Admin — إدارة النظام | 29 | 16 | 6 | 51 |
| Shared — Auth & account | 5 | 0 | 3 | 8 |
| Customer — العميل | 21 | 15 | 0 | 36 |
| Operations — العمليات والجدولة | 14 | 17 | 0 | 31 |
| Inventory — المخزون والمستودعات | 11 | 5 | 0 | 16 |
| Field Team Leader — قائد الفريق الميداني | 11 | 5 | 0 | 16 |
| Finance domain — المالية والتسويات (grants pending) | 15 | 9 | 1 | 25 |

**مهم:** لا تعني البداية بـ Admin في الوثيقة أن Admin يعمل قبل Auth أو قبل migrations/seed. انظر ترتيب التنفيذ في القسم الأخير.

## 2. Admin — إدارة النظام

ADMIN؛ صلاحيات صريحة ALL للموارد المخولة فقط، MFA، لا تجاوز للـBusiness Rules.

### P0 — أساسي وحرج

| ID | Module | Method & path | العملية | Input (مختصر) | Output DTO | Guard / Business rule |
|---|---|---|---|---|---|---|
| ADM-001 | M29 | `GET /admin/users` | قائمة الحسابات | role,status,warehouseId,search,page,limit | UserSummary[] | تصفية النطاق؛ إخفاء بيانات الاتصال غير اللازمة |
| ADM-002 | M29 | `GET /admin/users/{userId}` | تفاصيل حساب | userId | UserAdminView | لا أسرار Auth0 أو tokens |
| ADM-003 | M03 | `GET /admin/roles` | الأدوار الثابتة | — | Role[] | قراءة فقط؛ خمسة أدوار |
| ADM-004 | M29 | `POST /admin/staff` | تهيئة موظف موثق | identityRef,roleId,warehouseId? | StaffView | هوية موثقة من Auth0؛ لا CUSTOMER؛ رقم الموظف يولد داخلياً؛ لا كلمة مرور محلية |
| ADM-005 | M29 | `PATCH /admin/staff/{userId}/role` | تغيير دور موظف | roleId,reason | StaffView | لا تحويل عميل إلى موظف؛ حماية آخر ADMIN؛ مراجعة الإسنادات وإبطال cache |
| ADM-006 | M29 | `POST /admin/users/{userId}/status` | تفعيل أو تعليق أو تعطيل | status,reason | UserAdminView | انتقالات UserStatus المسموحة؛ حماية آخر مدير؛ منع وصول الحساب فوراً؛ لا حذف |
| ADM-007 | M30 | `PATCH /admin/staff/{userId}/warehouse` | تغيير مستودع الموظف | warehouseId,reason | StaffView | الأدوار التشغيلية تحتاج مستودعاً؛ فحص الإسنادات القائمة |
| ADM-008 | M04 | `GET /admin/governorates` | كل المحافظات | isActive,page,limit | Governorate[] | يشمل غير النشط |
| ADM-009 | M04 | `POST /admin/governorates` | إضافة مرجع محافظة | name,code | Governorate | لا تكرار code/name؛ بيانات مرجعية موثقة |
| ADM-010 | M04 | `PATCH /admin/governorates/{governorateId}` | تحديث محافظة | name?,isActive? | Governorate | لا تغيير صامت لطلبات قائمة؛ لا حذف |
| ADM-011 | M04 | `GET /admin/delivery-zones` | مناطق التوصيل | isServiceable,page,limit | Zone[] | قراءة مرجع التعرفات |
| ADM-012 | M04 | `POST /admin/delivery-zones` | إنشاء منطقة توصيل | name,isServiceable? | Zone | اسم فريد؛ التفعيل صريح |
| ADM-013 | M04 | `PATCH /admin/delivery-zones/{zoneId}` | تعديل تغطية | name?,isServiceable? | Zone | التغيير للطلبات الجديدة؛ الاتفاقات ثابتة |
| ADM-014 | M04 | `GET /admin/areas` | المناطق الإدارية | governorateId,zoneId,search,page,limit | Area[] | معرف BIGINT كسلسلة |
| ADM-015 | M04 | `POST /admin/areas` | إضافة منطقة | name,governorateId,deliveryZoneId?,googlePlaceId? | Area | محافظة صالحة؛ zone اختياري؛ منع التكرار حسب ERD |
| ADM-016 | M04 | `PATCH /admin/areas/{areaId}` | تعديل منطقة وربط تغطية | name?,deliveryZoneId?,googlePlaceId? | Area | لا تعديل snapshots؛ لا حذف مرجع مستخدم |
| ADM-017 | M05 | `GET /admin/settings` | عرض إعدادات مسموحة | — | SettingView[] | لا أسرار البنية أو إعدادات Auth0 |
| ADM-018 | M05 | `PUT /admin/settings/{key}` | تعديل إعداد معتمد | value,reason | SettingView | typed whitelist؛ تحقق لكل مفتاح؛ لا تغيير مواعيد مؤكدة؛ لا generic JSON editor |
| ADM-019 | M09 | `GET /admin/services` | عرض الخدمات الأربع | — | Service[] | تشمل المعطلة |
| ADM-020 | M09 | `PATCH /admin/services/{serviceId}` | تعديل خدمة | nameAr?,nameEn?,description?,displayOrder?,imageFileId?,isActive? | Service | slug ثابت؛ لا إنشاء منطق خدمة؛ لا تعديل عقد قديم |
| ADM-021 | M09 | `GET /admin/service-components` | عرض قاموس المكونات | — | Component[] | code والسلوك ثابتان؛ لا إنشاء مكون ديناميكي |
| ADM-022 | M09 | `PATCH /admin/service-components/{componentId}` | تعديل وصف مكون إن خُوّل | nameAr?,nameEn?,description? | Component | تعديل الوصف مقترح يخضع لسياسة الكتالوج؛ لا تغيير code |
| ADM-023 | M09 | `GET /admin/packages` | عرض الباقات الأربع | serviceId,isActive | Package[] | تشمل غير النشطة |
| ADM-024 | M09 | `PATCH /admin/packages/{packageId}` | تعديل باقة | PackagePatch,reason | Package | لا price داخل الباقة؛ code/service ثابتان؛ تحقق الأهلية والكميات والأعلام |
| ADM-025 | M10 | `GET /admin/price-rates` | عرض التعرفات | rateType,serviceId,packageId,zoneId,currencyCode,activeAt,page,limit | Rate[] | يشمل التاريخ؛ لا اختلاط نطاقات |
| ADM-026 | M10 | `POST /admin/price-rates` | إضافة تعرفة | RateInput,reason | Rate | فورية؛ amount decimal غير سالب؛ نطاق فريد؛ لا future effectiveFrom من العميل |
| ADM-027 | M10 | `POST /admin/price-rates/{rateId}/replace` | استبدال تعرفة | RateInput,reason | RateReplacement | إغلاق القديمة وإنشاء جديدة ذرياً؛ لا تغيير snapshots |
| ADM-028 | M10 | `POST /admin/price-rates/{rateId}/retire` | إنهاء تعرفة | reason | Rate | لا حذف؛ تحقق وجود بديل حيث يلزم؛ لا fallback صفر |
| ADM-029 | M10 | `GET /admin/tax-rates` | عرض الضرائب | code,activeAt,page,limit | TaxRate[] | السياسة الضريبية مفتوحة |
### P1 — إكمال الوظائف

| ID | Module | Method & path | العملية | Input (مختصر) | Output DTO | Guard / Business rule |
|---|---|---|---|---|---|---|
| ADM-030 | M10 | `POST /admin/tax-rates` | إنشاء معدل ضريبة | code,name,ratePercent,reason | TaxRate | مشروط باعتماد السياسة؛ لا افتراض صفر |
| ADM-031 | M10 | `POST /admin/tax-rates/{taxRateId}/replace` | استبدال معدل ضريبة | ratePercent,reason | TaxRate | لا تداخل سريان؛ حفظ التاريخ؛ اعتماد السياسة أولاً |
| ADM-032 | M06 | `POST /admin/files/uploads` | بدء رفع صورة كتالوج | mimeType,sizeBytes,checksum?,purpose | UploadIntent | purpose ضمن whitelist؛ URL مؤقت مقترح؛ لا توقيع/صور فحص |
| ADM-033 | M06 | `POST /admin/files/{fileId}/finalize` | التحقق من رفع الصورة | — | FileView | تحقق object الفعلي والنوع والحجم؛ READY فقط صالح للربط |
| ADM-034 | M06 | `GET /admin/files/{fileId}` | بيانات الملف | fileId | FileView | لا كشف storage_key أو رابط دائم غير مخول |
| ADM-035 | M06 | `DELETE /admin/files/{fileId}` | حذف منطقي آمن | reason | 204 | لا حذف ملف مرتبط؛ حفظ حالة DELETED؛ لا إزالة فعلية مبكرة |
| ADM-036 | M14 | `GET /admin/warehouses` | عرض المستودعات | isActive,areaId,page,limit | Warehouse[] | لا سعة تخزين مؤقت |
| ADM-037 | M14 | `POST /admin/warehouses` | إنشاء مستودع | code,name,areaId,addressLine,latitude,longitude,isActive? | Warehouse | مرجع منطقة صالح؛ code فريد |
| ADM-038 | M14 | `PATCH /admin/warehouses/{warehouseId}` | تعديل مستودع | name?,addressLine?,areaId?,latitude?,longitude?,isActive?,reason | Warehouse | حماية الحجوزات والموارد النشطة؛ لا حذف |
| ADM-039 | M17 | `GET /admin/teams` | قائمة الفرق | warehouseId,isActive,page,limit | Team[] | لا أعضاء فرق مستقلون |
| ADM-040 | M17 | `POST /admin/teams` | إنشاء فريق | code,name,warehouseId,leadUserId,isActive? | Team | قائد فعال من الدور الصحيح ومستودع مطابق |
| ADM-041 | M17 | `PATCH /admin/teams/{teamId}` | تعديل فريق | name?,leadUserId?,warehouseId?,isActive?,reason | Team | فحص المهام والإسنادات قبل تغيير القائد/المستودع |
| ADM-042 | M17 | `GET /admin/vehicles` | قائمة المركبات | warehouseId,status,page,limit | Vehicle[] | نوع واحد؛ حالة فعلية |
| ADM-043 | M17 | `POST /admin/vehicles` | إضافة مركبة | warehouseId,plateNo | Vehicle | لوحة فريدة؛ الحالة الابتدائية وفق ERD |
| ADM-044 | M17 | `POST /admin/vehicles/{vehicleId}/status` | تغيير حالة مركبة | status,reason | Vehicle | منع إتاحة مركبة غير صالحة أو تعطيل مورد ملتزم دون معالجة |
| ADM-045 | M17 | `POST /admin/vehicles/{vehicleId}/transfer` | نقل تبعية مركبة | warehouseId,reason | Vehicle | لا إسنادات متعارضة؛ صلاحيات المستودعين |
### P2 — رقابة وتحسين القراءة

| ID | Module | Method & path | العملية | Input (مختصر) | Output DTO | Guard / Business rule |
|---|---|---|---|---|---|---|
| ADM-046 | M03 | `GET /admin/permissions` | عرض سجل الصلاحيات | search,page,limit | Permission[] | قراءة فقط؛ لا POST/PATCH/DELETE |
| ADM-047 | M03 | `GET /admin/roles/{roleId}/permissions` | عرض grants للدور | roleId | RoleGrant[] | عرض تدقيق فقط؛ Seed يدير المنح |
| ADM-048 | M07 | `GET /admin/audit-logs` | سجل التدقيق | actorId,entityType,entityId,action,from,to,page,limit | AuditSummary[] | صلاحية منفصلة؛ تنقيح الأسرار والمحتويات الخاصة |
| ADM-049 | M11 | `GET /admin/orders` | نظرة رقابية للطلبات | status,serviceId,warehouseId,from,to,page,limit | OrderStaffSummary[] | قراءة لا تجاوز للـworkflow |
| ADM-050 | M11 | `GET /admin/orders/{orderId}` | تفاصيل رقابية | orderId | OrderStaffDetail | صلاحية محددة؛ لا تعديل الحالة مباشرة |
| ADM-051 | M11 | `GET /admin/dashboard/summary` | مؤشرات تشغيلية مشتقة | from,to,warehouseId? | DashboardSummary | مقترح read model؛ لا جدول جديد؛ أرقام مالية حسب grant |

## 3. Shared — Auth & account

المسارات المشتركة؛ المستخدم المسجل حسب الصلاحية، ولا يتطلب بعضها دوراً محلياً قبل provisioning.

### P0 — أساسي وحرج

| ID | Module | Method & path | العملية | Input (مختصر) | Output DTO | Guard / Business rule |
|---|---|---|---|---|---|---|
| COM-001 | M31 | `POST /auth/provision` | إنشاء الحساب المحلي للعميل | firstName,lastName,phone؛ `Idempotency-Key` | MeView | IdentityOnly؛ بريد وهاتف موثقان؛ CUSTOMER |
| COM-002 | M02 | `GET /me` | الحساب الحالي | — | MeView | `account.read` بنطاق OWN |
| COM-003 | M02 | `PATCH /me` | تعديل الاسم | firstName?,lastName? | MeView | `account.update` بنطاق OWN |
| COM-004 | M02 | `POST /me/contacts/sync` | مزامنة البريد الموثق | جسم فارغ أو `{operationId, code}` مع `Idempotency-Key` لتأكيد Google | EmailSyncView | `account.contacts.sync` بنطاق OWN. يتطلب التغيير إثبات مسار الحساب |
| COM-005 | M02 | `GET /me/permissions` | صلاحيات المستخدم | — | PermissionView[] | `account.permissions.read` بنطاق OWN |
| COM-009 | M31 | `POST /auth/registration-status` | تحديد خطوة التسجيل | phone? | RegistrationStatus | IdentityOnly؛ `registration` |
| COM-010 | M31 | `POST /auth/phone/send-otp` | إرسال رمز التسجيل | phone | RegistrationOtpSend | IdentityOnly؛ `otp-send` |
| COM-011 | M31 | `POST /auth/phone/verify-otp` | التحقق من رمز التسجيل | phone,code | RegistrationOtpVerification | IdentityOnly؛ `otp-verify` |
| COM-012 | M02 | `POST /me/contacts/email/send-otp` | إرسال رمز تأكيد مزامنة بريد Google إلى الهاتف المسجّل | `operationId?` | `{operationId, ...OtpSendView}` | `account.contacts.sync` بنطاق OWN ومزامنة Google مفعّلة |
### P2 — رقابة وتحسين القراءة

| ID | Module | Method & path | العملية | Input (مختصر) | Output DTO | Guard / Business rule |
|---|---|---|---|---|---|---|
| COM-006 | M28 | `GET /notifications` | إشعارات المستخدم | unreadOnly,page,limit | NotificationView[] | OWN؛ payload منقح |
| COM-007 | M28 | `GET /notifications/unread-count` | عدد غير المقروء | — | CountView | OWN |
| COM-008 | M28 | `POST /notifications/{notificationId}/read` | تعليم مقروء | — | NotificationView | OWN؛ تكرار آمن |

### 3.1 Customer IAM contract

جميع المسارات تحت `/v1` وتتطلب Auth0 access token. يوضح الجدول العقود المطبقة. يتضمن النجاح جسم JSON المبين مباشرةً و`X-Request-Id`. أخطاء HTTP تستخدم `{ error: { code, message, details } }`.

في Production، وعند ضبط نطاق المطالبات في التطوير أو الاختبار، تتطلب مسارات العميل مطالبة اتصال موقّعة ضمن نطاق Auth0، ويجب أن يكون الاتصال مصرحاً به لمعرّف التطبيق الموجود في `azp`. تعيد المطالبة الغائبة أو غير الصالحة أو غير المصرح بها 403. يتحقق التسجيل وإدارة الاتصال أيضاً من تطابقها مع اتصال هوية Auth0 المقروء حديثاً. [إعداد Auth0](../../README.md#contact-management-and-auth0-rollout)

| المسار | المدخل | النجاح | سياسة الحد |
|---|---|---|---|
| `POST /v1/auth/registration-status` | جسم اختياري `{ phone? }` | 200 مع `{ status }` | `registration` |
| `POST /v1/auth/phone/send-otp` | `{ phone }` | 200 مع `{ status: "sent", expiresAt, resendAfterSeconds }` أو `{ status: "already_verified" }` | `otp-send` |
| `POST /v1/auth/phone/verify-otp` | `{ phone, code }` | 200 مع `{ status: "verified" }` | `otp-verify` |
| `POST /v1/auth/provision` | `{ firstName, lastName, phone }` مع `Idempotency-Key` | 201 مع `MeView` للإنشاء أو للـreplay المطابق | `registration` |
| `GET /v1/me` | — | 200 مع `MeView` | — |
| `PATCH /v1/me` | `{ firstName?, lastName? }` | 200 مع `MeView` | — |
| `GET /v1/me/permissions` | — | 200 مع مصفوفة `{ permissionCode, scope }` للدور الحالي | — |

- يبدأ `status` بـ`EMAIL_VERIFICATION_REQUIRED` عند غياب بريد صالح موثق. بعد توثيق البريد، تكون النتيجة `PHONE_VERIFICATION_REQUIRED` حتى يرسل العميل رقم الهاتف المطابق لإثبات Redis صالح. عندها تكون النتيجة `READY_TO_PROVISION`. يعيد الحساب المحلي CUSTOMER النشط والمستوفي لأهلية Auth0 الحالة `COMPLETED`.
- يُطبَّع الهاتف السوري إلى `+9639XXXXXXXX`. الرمز `code` نص من ستة أرقام ASCII. التحقق ينشئ إثباتاً داخلياً مرتبطاً بالهوية والهاتف مدته 15 دقيقة.
- الأسماء تُقص أطرافها وتُطبَّع إلى NFC. طول الاسم بعد التطبيع من 1 إلى 100 حرف. تُرفض الحقول الزائدة والقيم `null`. يُسمح بـPATCH فارغ أو بالقيم الحالية، وتعود الحالة الحالية دون حدث تدقيق.
- يتضمن `MeView` الحقول `id, firstName, lastName, email, phone, role: { id, code, name }, status`. البريد عند الإنشاء من Auth0، والحساب المنشأ `CUSTOMER` بحالة `ACTIVE`.
- يتكوّن `Idempotency-Key` من 1 إلى 200 من أحرف ASCII ضمن `A–Z a–z 0–9 . _ ~ -`. يعيد الطلب المطابق خلال 24 ساعة نتيجة 201 بأسماء طلب التسجيل الأصلي وبيانات الاتصال الحالية للحساب المؤهل. اختلاف القيم المطبَّعة تحت المفتاح نفسه يعطي 409. تضارب الحساب أو البريد أو الهاتف يعطي 409 عاماً. إثبات الهاتف المفقود أو المنتهي يعطي 403. تعذّر تأكيد نتيجة المعاملة يعطي `503 REGISTRATION_RETRY`، ويعيد العميل المحاولة بالمفتاح نفسه.
- حدود `registration` مشتركة بين status وprovision. حدود `otp-send` و`otp-verify` منفصلة. عند تجاوز حد HTTP يعود 429 مع `Retry-After`. يظل إرسال OTP خاضعاً لفترتي الانتهاء وإعادة الإرسال وللعدادات الخاصة بالهاتف والهوية.

### 3.2 Contact Management

المسارات أدناه ملك `UsersModule` وتحتاج Auth0 API Access Token مع حساب نشط وتطبيق واتصال مؤهلين وصلاحية `account.contacts.sync` بنطاق OWN. تتاح مزامنة البريد الموثق بلا تغيير لكل حساب مؤهل. يظل تغيير بيانات حساب كلمة المرور مشروطاً بمصادقة Auth0 الحديثة. يستخدم Google وApple عند تفعيل الميزة رمز الهاتف الحالي كتحقق إضافي لعملية تغيير الهاتف. كتابة البريد الاجتماعي تقتصر على Google عند تفعيل المزامنة.

| المسار | جسم الطلب | نجاح 200 | سياسة الحد |
|---|---|---|---|
| `POST /v1/me/contacts/sync` | بلا جسم أو `{}` للمزامنة العادية. `{ operationId, code }` مع `Idempotency-Key` لتأكيد Google | `{ status: "updated" }` أو `{ status: "unchanged" }` | `authentication` |
| `POST /v1/me/contacts/email/send-otp` | بلا جسم أو `{ operationId? }` لإعادة الإرسال لنفس محاولة مزامنة Google | `{ operationId, ...OtpSendView }` | `otp-send` |
| `POST /v1/me/phone/current/send-otp` | `{ newPhone, operationId? }`، المعرف اختياري لإعادة الإرسال لنفس الرقم الجديد | `{ operationId, ...OtpSendView }` | `otp-send` |
| `POST /v1/me/phone/current/verify-otp` | `{ operationId, code }` | `{ status: "verified" }` | `otp-verify` |
| `POST /v1/me/phone/send-otp` | `{ operationId }` بعد تحقق الهاتف الحالي | `OtpSendView` | `otp-send` |
| `POST /v1/me/phone/verify-otp` | `{ operationId, code }` | `{ status: "verified" }` | `otp-verify` |
| `POST /v1/me/phone/change` | `{ operationId }` مع `Idempotency-Key` | `{ status: "updated" }` | `authentication` |

- يقرأ الخادم الهاتف الحالي من PostgreSQL، ويطبّع الرقم الجديد إلى E.164 سوري ويفحص ملكيته. يُرسل رمز الهاتف الجديد بعد إثبات الحالي، ويتطلب التحديث إثباتيهما. يولّد الخادم `operationId` ويربطه بالقيم وإصدار صف الحساب ونفس رمز الوصول. يتطلب الحصول على رمز وصول جديد بدء محاولة جديدة. مدة التحدي 300 ثانية وفاصل الإرسال 60 ثانية. تنتهي صلاحية الإثبات الاجتماعي بعد 600 ثانية من نجاح التحقق أو عند انتهاء رمز الوصول، أيهما أسبق. يظل حساب كلمة المرور مقيداً أيضاً بنافذة مصادقة الـ600 ثانية الأصلية. يعيد `OtpSendView` إما `{ status: "sent", expiresAt, resendAfterSeconds }` أو `{ status: "already_verified" }`.
- يحدد Auth0 البريد المستهدف. يلزم `email_verified` مع عنوان Gmail أو نطاق Workspace مطابق لـ`idp_tenant_domain`. يبقى تغيير بريد Apple مغلقاً. في Google، يرسل الخادم الرمز إلى الهاتف المسجل ويخصص الإثبات لـ`EMAIL_SYNC_CURRENT` ويربطه بالبريد المستهدف وإصدار الحساب والمحاولة والتوكن. يعيد قراءة Auth0 بعد التحقق وقبل بدء معاملة التحديث. تعيد المزامنة العادية `unchanged` عندما تتطابق قيمة البريد الموثق.
- تأكيد الهاتف أو Google يعيد نتيجة مختصرة. يُعاد المفتاح والمعرف المطابقان خلال 24 ساعة للحساب المؤهل. يقبل تأكيد Google نفس الرمز بعد تراجع مؤكد أثناء صلاحية الإثبات. يمكن قراءة القيم الحالية من `GET /v1/me`.
- تشمل أخطاء 400 مدخلاً غير صالح و`INVALID_OR_EXPIRED_OTP` و`PHONE_UNCHANGED` و`INVALID_IDEMPOTENCY_KEY`. تشمل 403 غياب الأهلية أو الصلاحية أو الإثبات. تشمل 409 `CONTACT_CONFLICT` و`CONTACT_OPERATION_STALE` و`IDEMPOTENCY_KEY_CONFLICT` وإثبات الهاتف المحجوز أو المستهلك. تعيد حدود HTTP قيمة `Retry-After` مع 429. يشير 502 إلى استجابة غير سليمة من Auth0. تشمل 503 إغلاق الميزة وتعذر الخدمات. عند `CONTACT_CHANGE_RETRY` أو `EMAIL_SYNC_RETRY` يعاد الطلب بالمفتاح نفسه.
- المسارات العامة المطبقة موثقة في `/docs-json` عند تمكين Swagger في بيئة غير إنتاجية. تظل استعادة الهاتف المفقود غير متاحة إلى أن يتوفر إثبات بريد حديث مرتبط بالعملية وسجل Auth0 موثوق لتغييرات البريد وإشعار أمني معتمد. [إعداد Auth0 والتفعيل](../../README.md#contact-management-and-auth0-rollout)

## 4. Customer — العميل

CUSTOMER / OWN؛ قراءة الكتالوج والتغطية وفق قرار إتاحتها للعامة أو بعد تسجيل الدخول؛ لا guest booking.

### P0 — أساسي وحرج

| ID | Module | Method & path | العملية | Input (مختصر) | Output DTO | Guard / Business rule |
|---|---|---|---|---|---|---|
| CUS-001 | M09 | `GET /services` | الخدمات المتاحة | — | ServicePublic[] | النشطة فقط؛ ترتيب العرض |
| CUS-002 | M09 | `GET /services/{serviceId}` | تفاصيل خدمة | serviceId | ServicePublicDetail | المكونات التي يدعمها الكود؛ لا تعرفة داخلية |
| CUS-003 | M09 | `GET /services/{serviceId}/packages` | باقات الخدمة | — | PackagePublic[] | نشطة فقط؛ لا سعر مكرر |
| CUS-004 | M09 | `GET /packages/{packageId}` | تفاصيل باقة | packageId | PackagePublic | أهلية واحتواء؛ لا كشف بيانات داخلية |
| CUS-005 | M04 | `GET /governorates` | محافظات نشطة | — | Governorate[] | مرجع قابل للاختيار فقط |
| CUS-006 | M04 | `GET /areas` | المناطق | governorateId,search,page,limit | AreaPublic[] | أظهر قابلية الخدمة؛ لا تفترض كل منطقة مخدومة |
| CUS-007 | M04 | `POST /coverage/check` | فحص التغطية | areaIds,serviceId | CoverageView | استعلام لا حجز؛ نتيجة قابلة لإعادة التحقق |
| CUS-008 | M04 | `GET /addresses` | عناويني | page,limit | Address[] | OWN |
| CUS-009 | M04 | `POST /addresses` | حفظ عنوان | AddressInput | Address | userId من الهوية؛ إحداثيات/منطقة/حقول وصول صحيحة |
| CUS-010 | M04 | `PATCH /addresses/{addressId}` | تعديل عنوان | AddressPatch | Address | OWN؛ لا تغيير snapshot متفق عليه |
| CUS-011 | M04 | `DELETE /addresses/{addressId}` | حذف عنوان محفوظ | — | 204 | فقط إذا سمحت قيود المرجع؛ وإلا 409؛ لا حذف snapshots |
| CUS-012 | M11 | `POST /orders` | إنشاء مسودة | serviceId,packageId?,OrderRequest | OrderDetail | customerId/createdBy من JWT؛ DRAFT؛ خدمة فعالة؛ لا حجز |
| CUS-013 | M11 | `PATCH /orders/{orderId}` | تعديل مسودة | OrderRequestPatch,expectedVersion | OrderDetail | OWN؛ مسودة/حالة تسمح؛ لا تعديل الاتفاق المقبول؛ إبطال العرض المتأثر حسب القواعد |
| CUS-014 | M11 | `GET /orders` | طلباتي | status,serviceId,from,to,page,limit | OrderSummary[] | OWN؛ فصل حالة الدفع عن الطلب |
| CUS-015 | M11 | `GET /orders/{orderId}` | تفاصيل الطلب | orderId | OrderDetail | اتفاق ومراحل ومبالغ وallowedActions؛ لا internalNotes |
| CUS-016 | M12 | `POST /orders/{orderId}/quotes` | طلب احتساب عرض | expectedVersion | QuoteView / AssessmentRequired | الخادم يحسب؛ ESTIMATE غير قابل للقبول؛ السعر اليدوي يحتاج موظفاً |
| CUS-017 | M12 | `GET /orders/{orderId}/quotes` | سجل العروض | page,limit | QuoteView[] | OWN؛ العرض الحالي والتاريخ المتفق عليه |
| CUS-018 | M12 | `GET /orders/{orderId}/quotes/{quoteId}` | عرض محدد | quoteId | QuoteView | مطابقة الطلب والمالك |
| CUS-019 | M13 | `POST /orders/{orderId}/quotes/{quoteId}/accept` | قبول العرض | expectedVersion,requestHash,consent=true | OrderConfirmation | FINAL ACTIVE غير منتهٍ؛ قفل وإعادة تسعير وحجز وإسناد ذري؛ لا قبول نيابة |
| CUS-020 | M12 | `POST /orders/{orderId}/quotes/{quoteId}/reject` | رفض العرض | expectedVersion,reason? | QuoteView | لا إلغاء الاتفاق السابق أو التزاماته |
| CUS-021 | M13 | `POST /orders/{orderId}/cancel` | إلغاء الطلب وفق السياسة | expectedVersion,reason | OrderDetail | سياسة الإلغاء شرط؛ لا حذف أو إرجاع صناديق وهمي |
### P1 — إكمال الوظائف

| ID | Module | Method & path | العملية | Input (مختصر) | Output DTO | Guard / Business rule |
|---|---|---|---|---|---|---|
| CUS-022 | M11 | `POST /box-calculator/estimate` | حاسبة الصناديق | CalculatorInput | CalculatorEstimate | خدمتا الصناديق فقط؛ اختياري؛ coefficients في الكود؛ لا حجز |
| CUS-023 | M18 | `GET /availability/windows` | نوافذ تشغيل قابلة للاختيار | serviceId,areaId,date,phase | WindowView[] | قراءة فقط؛ لا ضمان التوفر حتى التأكيد؛ لا كشف أفراد الموارد |
| CUS-024 | M20 | `POST /orders/{orderId}/assessment-request` | طلب معاينة مجانية | expectedVersion,preferredWindow? | OrderDetail | عند نقص المدخلات/اشتراط الباقة؛ يمنع تكرار مهمة المعاينة |
| CUS-025 | M11 | `POST /orders/{orderId}/amendment-request` | طلب تعديل/تمديد | expectedVersion,AmendmentInput | AmendmentResult | لا تنفيذ فوري أو تغيير اتفاق؛ طلب قابل للتدقيق وفق عقد JSON/issue معتمد |
| CUS-026 | M11 | `GET /orders/{orderId}/timeline` | تاريخ حالة ومراحل | — | CustomerTimeline[] | إخفاء التفاصيل الداخلية؛ ترتيب زمني |
| CUS-027 | M15 | `GET /orders/{orderId}/boxes` | الصناديق المرتبطة بالطلب | — | CustomerBoxView[] | OWN للتخصيص الحالي أو التاريخي؛ لا بيانات مستأجر آخر |
| CUS-028 | M14 | `GET /qr/{token}` | معرفة الصندوق | token | QrSafeView | غير مخول يحصل على صفحة عامة؛ rate limit؛ لا تسريب محتوى/QR |
| CUS-029 | M16 | `GET /allocations/{allocationId}/contents` | عرض أسماء المحتويات | page,limit | ContentItem[] | OWN أو قائد تعبئة مسند ومخول؛ تاريخ التخصيص معزول |
| CUS-030 | M16 | `POST /allocations/{allocationId}/contents` | إضافة اسم عنصر | name | ContentItem | بعد التسليم وقبل أول فحص؛ trim و200 حرف؛ حد 100 مبدئي |
| CUS-031 | M16 | `PATCH /allocations/{allocationId}/contents/{itemId}` | تعديل اسم | name | ContentItem | نفس النافذة والنطاق؛ item تابع للتخصيص |
| CUS-032 | M16 | `DELETE /allocations/{allocationId}/contents/{itemId}` | حذف عنصر | — | 204 | نفس النافذة؛ audit metadata فقط؛ سياسة الاحتفاظ مفتوحة |
| CUS-033 | M24 | `GET /orders/{orderId}/invoices` | فواتيري | page,limit | InvoicePublic[] | OWN؛ مستندات مسموحة للعرض فقط |
| CUS-034 | M24 | `GET /orders/{orderId}/invoices/{invoiceId}` | تفاصيل فاتورة | invoiceId | InvoicePublic | مطابقة orderId؛ الضمان مستقل عن الإيراد |
| CUS-035 | M25 | `GET /orders/{orderId}/receipts` | إيصالات قبض ورد | page,limit | ReceiptPublic[] | OWN؛ نقد فعلي وقيم مصححة ظاهرة؛ لا أدلة موظفين خاصة |
| CUS-036 | M26 | `GET /orders/{orderId}/deposit` | ملخص الضمان | — | DepositPublicView | الرصيد والخصم المعتمد والرد؛ pending ليس صرفاً |

## 5. Operations — العمليات والجدولة

OPERATIONS؛ نطاق WAREHOUSE/المورد وصلاحية محددة؛ لا إنشاء طلب أو قبول اتفاق عن العميل.

### P0 — أساسي وحرج

| ID | Module | Method & path | العملية | Input (مختصر) | Output DTO | Guard / Business rule |
|---|---|---|---|---|---|---|
| OPS-001 | M11 | `GET /operations/orders` | قائمة العمل | status,warehouseId,serviceId,from,to,page,limit | OrderStaffSummary[] | توجيه ما قبل تعيين المستودع يحتاج سياسة صريحة؛ null لا يعني ALL |
| OPS-002 | M11 | `GET /operations/orders/{orderId}` | تفاصيل تشغيلية | orderId | OrderStaffDetail | نطاق الطلب؛ بيانات لازمة فقط |
| OPS-003 | M20 | `GET /operations/assessments` | قائمة المعاينات | status,warehouseId,from,to,page,limit | AssessmentSummary[] | نطاق مستودع/إسناد |
| OPS-004 | M20 | `POST /operations/orders/{orderId}/assessments/schedule` | جدولة معاينة | expectedVersion,window,assigneeUserId | AssessmentTaskView | مهمة PRE_CONFIRMATION؛ حجز فعلي للمعاينة؛ لا حجز الخدمة بعد |
| OPS-005 | M20 | `POST /operations/assessment-tasks/{taskId}/reports` | تقرير معاينة | AssessmentResult | AssessmentView | DRAFT؛ من مهمة معاينة مسندة؛ لا رسوم أو صور |
| OPS-006 | M20 | `PATCH /operations/assessments/{assessmentId}` | تعديل تقرير مسودة | AssessmentResult | AssessmentView | DRAFT فقط؛ نسخة الطلب وسياق المعاينة |
| OPS-007 | M20 | `POST /operations/assessments/{assessmentId}/submit` | إرسال نتيجة | — | AssessmentView | اكتمال البيانات اللازمة |
| OPS-008 | M20 | `POST /operations/assessments/{assessmentId}/approve` | اعتماد المعاينة | reviewNotes? | AssessmentView | SUBMITTED وصالحة بالنسبة للمدخلات؛ Ops مخول يمكنه اعتماد نتيجته |
| OPS-009 | M12 | `POST /operations/orders/{orderId}/quotes` | إصدار عرض نهائي/معدل | expectedVersion,ManualQuoteInput | QuoteView | تسعير يدوي ضمن صلاحية وسبب؛ backend يحسب الإجمالي؛ لا قبول نيابة |
| OPS-010 | M18 | `GET /operations/schedule` | تقويم الموارد | warehouseId,from,to,teamId,vehicleId | ScheduleView | نطاق واضح؛ يضم الالتزامات والمهام غير المنتهية |
| OPS-011 | M18 | `POST /operations/schedule/availability` | فحص موارد لموعد | ResourceRequirement,window | AvailabilityView | لا حجز؛ القواعد تتكرر داخل المعاملة |
| OPS-012 | M19 | `GET /operations/tasks` | قائمة المهام | orderId,warehouseId,phase,status,from,to,page,limit | TaskSummary[] | نطاق المورد |
| OPS-013 | M19 | `GET /operations/tasks/{taskId}` | تفاصيل مهمة | taskId | TaskDetail | لا تعديل taskConfig المتفق عليه |
| OPS-014 | M18 | `POST /operations/tasks/{taskId}/reassign` | إعادة إسناد | teamId?,assigneeUserId,vehicleId?,window,reason,expectedVersion | AssignmentView | تبديل ذري؛ إن تغير الاتفاق يصدر quote معدل أولاً؛ لا إلغاء السابق عند فشل البديل |
### P1 — إكمال الوظائف

| ID | Module | Method & path | العملية | Input (مختصر) | Output DTO | Guard / Business rule |
|---|---|---|---|---|---|---|
| OPS-015 | M20 | `POST /operations/assessments/{assessmentId}/reject` | رفض تقرير معاينة | reviewNotes | AssessmentView | حفظ التاريخ؛ لا قبول FINAL من تقرير مرفوض |
| OPS-016 | M20 | `POST /operations/assessments/{assessmentId}/corrections` | تقرير مصحح | reason,AssessmentResult | AssessmentView | سجل جديد؛ لا تعديل المعتمد؛ آلية ربط عبر snapshots تحتاج عقداً |
| OPS-017 | M19 | `POST /operations/tasks/{taskId}/resolve-exception` | حل استثناء مهمة | reason,resolution,evidence | TaskDetail | وفق registry وحالة المهمة؛ لا تجاوز checklist بلا صلاحية وسبب |
| OPS-018 | M13 | `POST /operations/orders/{orderId}/storage/extension-quote` | تسعير تمديد تخزين | expectedVersion,newEndAt,reason | QuoteView | تعرفة يومية متفق عليها لا حيّة؛ منع تكرار الفترة؛ موافقة العميل مطلوبة |
| OPS-019 | M11 | `POST /operations/orders/{orderId}/storage/complete` | تأكيد اكتمال التخزين | expectedVersion,completedAt,evidence? | OrderDetail | اتفاق فيه تخزين؛ واقعة فعلية؛ actor من الهوية؛ audit وCAS |
| OPS-020 | M23 | `GET /operations/issues` | قائمة المشكلات | status,issueType,orderId,assignedTo,page,limit | IssueSummary[] | داخلية ومقيدة |
| OPS-021 | M23 | `GET /operations/issues/{issueId}` | تفاصيل مشكلة | issueId | IssueView | نطاق الطلب/المهمة |
| OPS-022 | M23 | `POST /operations/issues` | فتح مشكلة | orderId?,taskId?,issueType,details | IssueView | registry ثابت؛ ارتباط صحيح؛ dedup داخلي |
| OPS-023 | M23 | `POST /operations/issues/{issueId}/assign` | إسناد مشكلة | assigneeUserId,reason? | IssueView | OPEN فقط؛ assignee مخول |
| OPS-024 | M23 | `POST /operations/issues/{issueId}/resolve` | حل مشكلة | resolution,reason? | IssueView | OPEN إلى RESOLVED؛ لا أثر مالي/مخزني آلي |
| OPS-025 | M23 | `POST /operations/issues/{issueId}/dismiss` | استبعاد مشكلة | reason | IssueView | OPEN إلى DISMISSED؛ audit |
| OPS-026 | M22 | `GET /operations/box-inspections` | متابعة الفحوص | orderId,status,inspectionType,page,limit | BoxInspectionSummary[] | نطاق الطلب |
| OPS-027 | M22 | `POST /operations/box-inspections/{inspectionId}/corrections` | إنشاء تقرير تصحيحي | reason,evidence,affectedAllocationIds | BoxInspectionView | يرتبط بالأصل المعتمد؛ نطاق المتأثر فقط؛ لا تعديل الأصل |
| OPS-028 | M22 | `PUT /operations/box-inspection-corrections/{correctionId}/lines` | إدخال النتائج المصححة | InspectionLineInput[] | BoxInspectionView | DRAFT؛ رأس سابق صحيح؛ الخصم يحسبه الخادم |
| OPS-029 | M22 | `POST /operations/box-inspection-corrections/{correctionId}/approve` | اعتماد تصحيح الفحص | reason,evidence | BoxInspectionView | revision جديد دون تفرع؛ لا ترحيل مالي تلقائي؛ حجب الالتزامات المتأثرة لحين المصالحة |
| OPS-030 | M22 | `POST /operations/box-inspection-corrections/{correctionId}/void` | إلغاء مسودة تصحيح | reason | BoxInspectionView | مسودة فقط؛ حفظ التاريخ؛ لا فتح نافذة المحتويات |
| OPS-031 | M11 | `POST /operations/orders/{orderId}/evaluate-completion` | تقييم اكتمال وإغلاق | expectedVersion | OrderLifecycleView | الخادم يشتق الحالة؛ لا تعيين status؛ تحقق التنفيذ والمال والمخزون |

## 6. Inventory — المخزون والمستودعات

INVENTORY؛ WAREHOUSE؛ لا تعديل عداد أو حالة صندوق مباشرة؛ تاريخ الحركات ثابت.

### P0 — أساسي وحرج

| ID | Module | Method & path | العملية | Input (مختصر) | Output DTO | Guard / Business rule |
|---|---|---|---|---|---|---|
| INV-001 | M14 | `GET /inventory/warehouses` | المستودعات المخولة | — | Warehouse[] | نطاق المستودع فقط |
| INV-002 | M14 | `GET /inventory/stock` | أرصدة مشتقة | warehouseId | StockView | حسب الحالة والحجوزات؛ ليس عداداً قابلاً للكتابة |
| INV-003 | M14 | `GET /inventory/boxes` | قائمة الصناديق | warehouseId,status,search,page,limit | BoxSummary[] | لا كشف محتوى المستأجر |
| INV-004 | M14 | `GET /inventory/boxes/{boxId}` | تفاصيل أصل | boxId | BoxStaffView | تحقق النطاق والتخصيص الحالي |
| INV-005 | M14 | `POST /inventory/boxes/register` | تسجيل دفعة صناديق | warehouseId,quantity,purchasedOn?,acceptanceEvidence | BoxRegistrationResult | رمز دائم مولد بالخادم؛ حركة REGISTERED؛ إتاحة بعد فحص قبول؛ idempotent |
| INV-006 | M15 | `GET /inventory/reservations` | الحجوزات | warehouseId,status,from,to,page,limit | ReservationSummary[] | حجوزات مؤكدة/نشطة وتاريخ؛ لا إنشاء يدوي خارج booking |
| INV-007 | M15 | `GET /inventory/reservations/{reservationId}` | تفاصيل حجز | reservationId | ReservationView | الكمية والمتبقي والتخصيص؛ لا كشف المحتوى |
| INV-008 | M15 | `POST /inventory/reservations/{reservationId}/allocate` | تخصيص صندوق أو دفعة | boxRefs,taskId | AllocationResult | قفل المستودع والحجز؛ scan أو رمز مخول؛ لا تخصيص مزدوج؛ لا تجاوز الكمية |
| INV-009 | M15 | `POST /inventory/allocations/{allocationId}/replace` | استبدال صندوق | replacementBoxRef,reason | AllocationResult | قبل التسليم؛ preserve history؛ لا إسقاط الحجز الكمي |
| INV-010 | M15 | `POST /inventory/allocations/{allocationId}/unassign` | فك تخصيص قبل التسليم | reason | AllocationResult | لا صندوق مسلم؛ الالتزام يبقى إلا إلغاء مؤهل؛ حركة UNASSIGNED |
| INV-011 | M19 | `POST /inventory/tasks/{taskId}/complete-preparation` | إكمال التجهيز | — | TaskDetail | كل الكمية مخصصة وفحصها؛ لا استكمال ناقص |
### P1 — إكمال الوظائف

| ID | Module | Method & path | العملية | Input (مختصر) | Output DTO | Guard / Business rule |
|---|---|---|---|---|---|---|
| INV-012 | M14 | `POST /inventory/reservations/{reservationId}/receive` | استلام مخزني | taskId,boxRefs,conditionChecks | WarehouseReceipt | scan فعلي؛ WAREHOUSE_RECEIVED لكل صندوق؛ لا تحرير قبل الشروط |
| INV-013 | M15 | `POST /inventory/allocations/{allocationId}/release` | تحرير تخصيص | reason? | AllocationResult | return/loss settlement guards؛ لا إتاحة تالفة/مفقودة؛ تحديث الكمية مرة واحدة |
| INV-014 | M14 | `GET /inventory/movements` | حركات المخزون | warehouseId,boxId,movementType,from,to,page,limit | MovementView[] | read-only؛ نطاق المستودع |
| INV-015 | M14 | `POST /inventory/boxes/{boxId}/transfer` | نقل صندوق | targetWarehouseId,reason | BoxStaffView | قفل المستودعين بترتيب ثابت؛ لا تخصيص نشط متعارض |
| INV-016 | M14 | `POST /inventory/boxes/{boxId}/condition-events` | واقعة حالة مخزنية | eventType,reason,evidence? | BoxStaffView | registry انتقالات معتمد؛ FOUND/maintenance/restored/retired وفق guards؛ لا أثر خصم آلي |

## 7. Field Team Leader — قائد الفريق الميداني

FIELD_TEAM_LEADER؛ ASSIGNED، المهمة والطلب والنطاق الزمني مطابقان؛ عمليات النقد مشروطة بمنح مالية.

### P0 — أساسي وحرج

| ID | Module | Method & path | العملية | Input (مختصر) | Output DTO | Guard / Business rule |
|---|---|---|---|---|---|---|
| FLD-001 | M19 | `GET /field/tasks` | مهامي | date,status,phase,page,limit | FieldTaskSummary[] | ASSIGNED فقط |
| FLD-002 | M19 | `GET /field/tasks/{taskId}` | تفاصيل مهمة مسندة | taskId | FieldTaskDetail | العنوان والنافذة وchecklist وبيانات لازمة؛ لا كل سجل العميل |
| FLD-003 | M19 | `POST /field/tasks/{taskId}/arrive` | تسجيل الوصول | occurredAt? | TaskDetail | مهمة مسندة ونافذة/تسلسل صالحان؛ وقت واقعي |
| FLD-004 | M19 | `POST /field/tasks/{taskId}/start` | بدء مهمة | occurredAt? | TaskDetail | prerequisites؛ حالة وإسناد صالحان؛ لا تداخل |
| FLD-005 | M19 | `PUT /field/tasks/{taskId}/checklist` | تسجيل نتائج checklist | ChecklistResult | TaskDetail | typed registry؛ actor/time من الخادم أو واقعة موثقة؛ لا تغيير config |
| FLD-006 | M19 | `POST /field/tasks/{taskId}/complete` | إكمال المهمة | notes?,occurredAt? | TaskDetail | خطوات إلزامية أو استثناء محلول؛ لا إكمال قبل واقعة التسليم/الفحص اللازمة |
| FLD-007 | M21 | `POST /field/reservations/{reservationId}/handovers` | تسليم أو استرجاع فعلي | taskId,handoverType,boxRefs,notes?,discrepancy? | HandoverView | DELIVERY/RETURN؛ تحقق هويات الدفعة؛ سجل الواقع ولو ناقصاً؛ لا توقيع/صور؛ مستقل عن النقد |
| FLD-008 | M21 | `GET /field/reservations/{reservationId}/handovers` | وقائع التسليم والإرجاع | — | HandoverView[] | ASSIGNED؛ لا حذف أصل |
| FLD-009 | M22 | `POST /field/handovers/{handoverId}/inspections` | بدء فحص الإرجاع | allocationIds? | BoxInspectionView | RETURN فقط؛ ORIGINAL واحد غير VOIDED؛ يغلق تحرير المحتوى عند البدء |
| FLD-010 | M22 | `PUT /field/box-inspections/{inspectionId}/lines` | نتائج الفحص | InspectionLineInput[] | BoxInspectionView | DRAFT؛ كل allocation مشمول؛ GOOD/DAMAGED/LOST/NOT_RETURNED؛ الخصم مشتق |
| FLD-011 | M22 | `POST /field/box-inspections/{inspectionId}/approve` | اعتماد أصل الفحص | notes? | BoxInspectionView | قائد مخول؛ نطاق مكتمل؛ الفقد مؤكد؛ لا تعديل معتمد |
### P1 — إكمال الوظائف

| ID | Module | Method & path | العملية | Input (مختصر) | Output DTO | Guard / Business rule |
|---|---|---|---|---|---|---|
| FLD-012 | M19 | `POST /field/tasks/{taskId}/report-failure` | الإبلاغ عن تعثر | reason,details | TaskDetail / IssueView | حفظ الواقعة؛ لا إلغاء العقد آلياً |
| FLD-013 | M22 | `POST /field/box-inspections/{inspectionId}/void` | إلغاء مسودة فحص | reason | BoxInspectionView | DRAFT فقط؛ لا فتح نافذة المحتوى من جديد |
| FLD-014 | M25 | `POST /field/orders/{orderId}/payments` | تسجيل قبض فعلي | PaymentInput | ReceiptView | grant صريح؛ ASSIGNED؛ ضمان عند التسليم أو خدمة بعد اكتمالها؛ مبلغ موجب فعلي |
| FLD-015 | M25 | `POST /field/refunds/{refundId}/complete` | تأكيد صرف نقد فعلي | PayoutEvidence | RefundView | رد PENDING مخول مسند؛ تحقق النقد والاستحقاق؛ لا إعادة صرف عند timeout |
| FLD-016 | M23 | `POST /field/tasks/{taskId}/issues` | فتح استثناء ميداني | issueType,details | IssueView | تقييد registry؛ dedup؛ لا أثر مالي مباشر |

## 8. Finance domain — المالية والتسويات (not a role)

**Financial authorization — OPEN:** حذف دور FINANCE لا يحذف المجال المالي أو أي جدول أو API أو permission code. لا توجد منح مالية تلقائية لـ ADMIN أو OPERATIONS أو FIELD_TEAM_LEADER بسبب هذا التغيير. المقترح للمراجعة فقط: قائد الفريق يسجل القبض/الرد الفعلي ضمن مهمة مسندة ومنح صريحة؛ OPERATIONS يقدم طلب التصحيح؛ ADMIN يراجع الفواتير ويعتمد التسوية ويراجع التصحيح. النظام يحسب الاستحقاقات ولا ينتحل هوية مستخدم. يبقى مقدم التصحيح ومراجعه شخصين مختلفين، وتطبق قواعد فصل النقد عن الاعتماد والقيود الأصلية. يجب اعتماد توزيع جميع صلاحيات المالية والنطاقات قبل تمكينها أو توليد grants في Seed؛ default deny حتى ذلك الحين. لا تخفف شرط المراجع المستقل إذا لم يوجد مراجع مؤهل.

تبقى المسارات `/v1/finance/...` مجموعة مجال وظيفي. لا تعني prefix صلاحية أو وجود Finance Role. جميع الـ25 endpoint في هذه المجموعة تتطلب مراجعة permission grants قبل تمكينها؛ كما تخضع العمليات المالية في `/field` وأي مسار آخر للمنح المعتمدة نفسها. لا إعادة تسمية للمسارات الحالية.

### P0 — أساسي وحرج

| ID | Module | Method & path | العملية | Input (مختصر) | Output DTO | Guard / Business rule |
|---|---|---|---|---|---|---|
| FIN-001 | M24 | `GET /finance/invoices` | قائمة المستندات | orderId,status,invoiceType,from,to,page,limit | InvoiceStaff[] | نطاق مالي مخول |
| FIN-002 | M24 | `GET /finance/invoices/{invoiceId}` | تفاصيل فاتورة | invoiceId | InvoiceStaff | قراءة فقط للأصل الصادر |
| FIN-003 | M24 | `POST /finance/orders/{orderId}/invoices/issue` | إصدار فاتورة | expectedVersion | InvoiceStaff | من الاتفاق المقبول عند تحقق سياسة التوقيت؛ event key دائم؛ لا إجمالي من العميل |
| FIN-004 | M25 | `GET /finance/payments` | سجل المقبوضات | orderId,purpose,from,to,page,limit | PaymentView[] | أصل وقيمة فعالة مصححة؛ لا حذف |
| FIN-005 | M25 | `GET /finance/payments/{paymentId}` | تفاصيل قبض | paymentId | PaymentView | مصدر وتصحيحات مخولة |
| FIN-006 | M25 | `POST /finance/orders/{orderId}/payments` | تسجيل قبض نقدي | PaymentInput | ReceiptView | نفس use case الميداني لا تكرار logic؛ واقعة نقدية مثبتة، لا دفعة مقدمة للخدمة |
| FIN-007 | M26 | `GET /finance/orders/{orderId}/deposit` | دفتر وضمان فعال | — | DepositStaffView | من ledger؛ لا double counting للتصحيحات |
| FIN-008 | M26 | `GET /finance/orders/{orderId}/deposit/settlement-preview` | معاينة تسوية | — | SettlementPreview | لا أثر؛ فحص الفقد غير المحسوم والفحص والرصيد؛ إعادة حساب عند الاعتماد |
| FIN-009 | M26 | `POST /finance/orders/{orderId}/deposit-settlements` | اعتماد تسوية عادية | expectedVersion | SettlementView | مرة واحدة لكل order؛ مبلغ مشتق؛ قفل الطلب؛ لا مقاصة مع الخدمة |
| FIN-010 | M26 | `GET /finance/deposit-settlements/{settlementId}` | تفاصيل تسوية | settlementId | SettlementView | الأصل ثابت بعد الاعتماد |
| FIN-011 | M25 | `GET /finance/refunds` | قائمة الردود | orderId,status,refundType,from,to,page,limit | RefundView[] | PENDING منفصل عن النقد المنفذ |
| FIN-012 | M25 | `GET /finance/refunds/{refundId}` | تفاصيل رد | refundId | RefundView | نطاق المخول؛ تحقق المصدر |
| FIN-013 | M25 | `POST /finance/orders/{orderId}/refunds` | حجز رد مستحق | RefundRequest | RefundView | PENDING؛ مبلغ ضمن الاستحقاق وجميع الردود؛ مصدر صالح؛ لا حركة نقدية الآن |
| FIN-014 | M25 | `POST /finance/refunds/{refundId}/complete` | توثيق صرف فعلي | PayoutEvidence | RefundView | نفس use case الميداني؛ تحقق واقعة الصرف؛ ledger للضمان مرة واحدة |
| FIN-015 | M26 | `POST /finance/deposit-settlements/{settlementId}/complete` | إكمال تسوية | — | SettlementView | كل التزامات الرد الفعلي محققة أو صفر؛ لا refund صفري؛ لا تعديل أصل |
### P1 — إكمال الوظائف

| ID | Module | Method & path | العملية | Input (مختصر) | Output DTO | Guard / Business rule |
|---|---|---|---|---|---|---|
| FIN-016 | M24 | `POST /finance/invoices/{invoiceId}/adjustments` | إصدار credit/debit note | acceptedQuoteId,reason | InvoiceStaff | فرق معتمد فقط؛ عدم إعادة فوترة الأصل؛ سياسة محاسبية معتمدة |
| FIN-017 | M25 | `POST /finance/refunds/{refundId}/fail` | تسجيل فشل رد | reason,evidence | RefundView | ثبوت عدم الصرف؛ المجهول يتوقف للمصالحة |
| FIN-018 | M25 | `POST /finance/refunds/{refundId}/cancel` | إلغاء رد معلق | reason,evidence | RefundView | CANCELLED فقط بعد تحقق عدم الصرف؛ لا تحويل COMPLETED |
| FIN-019 | M27 | `GET /finance/financial-corrections` | طلبات التصحيح | orderId,status,correctionType,from,to,page,limit | CorrectionSummary[] | finance.correction.read؛ scope |
| FIN-020 | M27 | `GET /finance/financial-corrections/{correctionId}` | تفاصيل التصحيح | correctionId | CorrectionView | دليل خاص للمخولين فقط؛ original/effective/delta |
| FIN-021 | M27 | `POST /finance/financial-corrections` | طلب تصحيح | CorrectionRequest | CorrectionView | PENDING؛ finance.correction.request؛ root صحيح؛ correctedAmount قيمة بديلة غير سالبة |
| FIN-022 | M27 | `POST /finance/financial-corrections/{correctionId}/approve` | اعتماد وترحيل | — | CorrectionView | finance.correction.approve؛ reviewer≠requester؛ رأس فعّال؛ POSTED ذري؛ لا cash وهمي |
| FIN-023 | M27 | `POST /finance/financial-corrections/{correctionId}/reject` | رفض تصحيح | rejectionReason | CorrectionView | finance.correction.reject؛ مستقل؛ PENDING فقط؛ لا أثر مالي |
| FIN-024 | M27 | `POST /finance/financial-corrections/{correctionId}/refunds` | حجز رد ناتج عن تصحيح | paymentId,amount | RefundView | finance.correction.refund؛ POSTED؛ الاستحقاق الفعلي بعد كل pending/completed؛ لا تسوية عادية معه |
### P2 — رقابة وتحسين القراءة

| ID | Module | Method & path | العملية | Input (مختصر) | Output DTO | Guard / Business rule |
|---|---|---|---|---|---|---|
| FIN-025 | M25 | `GET /finance/reconciliation` | مصالحة مالية مشتقة | from,to,warehouseId?,orderId? | ReconciliationView | ليست دفتر محاسبي جديد؛ إظهار الفروق والردود المجهولة والالتزامات بعد CLOSED |

## 9. Shared HTTP contract — اتفاقية مشتركة مقترحة

### 9.1 Base URL, auth and authorization

- Prefix `/v1` يضاف إلى كل path أعلاه. HTTPS فقط. JSON UTF-8. لا تضع tokens أو معلومات خاصة في query أو logs. QR path استثناء مع تنقيح token من logs وعدم فهرسته.
- `Authorization: Bearer <access_token>` لـAuth0 API audience. تحقق من issuer/audience/signature/expiry، ثم local `users.status` والدور والصلاحية والنطاق. لا ID token بدلاً من access token. `/auth/provision` يتطلب هوية موثقة لكن قد لا يوجد حساب محلي بعد؛ لا يثق في email_verified/phone_verified قادمين من body. طريقة التحقق من الهاتف وإجراءات provisioning للموظف تحتاج عقد integration. لا `/login` بكلمة مرور محلية، ولا `/register` عام يحدد role، ولا `/refresh` محلي؛ تستخدم Auth0 SDK والتدفقات المعتمدة، وتُراجع revocation/MFA في التكامل.
- Permissions checks على كل query وcommand، بما فيها count/export وnested ids. ADMIN ليس bypass. CUSTOMER=OWN، INVENTORY/OPERATIONS=WAREHOUSE حيث ينطبق، FIELD_TEAM_LEADER=ASSIGNED، منح المالية لأدوار قائمة فقط بعد الاعتماد (لا FINANCE role؛ default deny). TEAM under review. الطلب غير المسند لمستودع يحتاج سياسة توجيه واضحة. لا runtime grants editor. UI يستفيد من `allowedActions` لكنه ليس ضماناً أمنياً.
- استخدم camelCase في HTTP وsnake_case في DB، mapping صريح. UUID string، INTEGER id number (مثل serviceId/roleId)، BIGINT id string (areaId)، decimal strings للمال والقيم الدقيقة، currencyCode ISO-style CHAR(3) وفق السياسة، timestamps ISO 8601 مع offset. لا افتراض العملة أو timezone.
- Server-owned: id، customerId، createdBy، actorType، reviewedBy، operationKey/eventKey، status في أوامر الأعمال، snapshots، totals، timestamps المولدة، revision، releasedQuantity، deductionAmount، role grants. لا mass assignment من DTO. status في تعديل user/vehicle فقط ضمن command محدد، وليس تعديل حالة order أو box أو refund أو correction عشوائياً.
- قائمة مفاتيح settings، task types، rate types، reason codes، issue types، notification templates، أسماء permissions تحتاج registry ثابت؛ لا يقبل نص حر بدلاً من code عند وجود سجل أكواد.

### 9.2 Responses & pagination

قالب نجاح single resource (مقترح):

```json
{"data":{"id":"<uuid>","status":"DRAFT","version":1},"requestId":"<request-id>"}
```

قالب list (مثال توضيحي):

```json
{"data":[],"meta":{"page":1,"limit":20,"total":0,"totalPages":0},"requestId":"<request-id>"}
```

`page` يبدأ من 1؛ `limit` افتراضي 20، أقصى 100 كمقترح هندسي. sort whitelist وfilter DTO، ترتيب حتمي مع tie-breaker ID. لا كشف total قبل scope. القوائم الكبيرة قابلة لاستخدام cursor لاحقاً بعقد صريح. `GET` = 200؛ إنشاء فعلي = 201؛ commands/upsert = 200 أو 201 بحسب إنشاء مورد؛ DELETE الناجح = 204 بلا body. الاستدعاء المتكرر بنفس idempotency key يعيد النتيجة الأصلية وحالة HTTP الأصلية. لا 202 إلا عند وجود عقد job محدد وآلية قراءة نتيجة؛ لا اختراع جدول jobs.

قالب الخطأ:

```json
{"error":{"code":"ORDER_VERSION_CONFLICT","message":"تغير الطلب، حدّث التفاصيل ثم أعد المحاولة","details":{"currentVersion":4}},"requestId":"<request-id>"}
```

| HTTP | Code examples (proposed) | تعامل Frontend |
|---|---|---|
| 400 | VALIDATION_ERROR, INVALID_ENUM | عرض خطأ الحقل؛ لا إعادة تلقائية |
| 401 | AUTH_REQUIRED, TOKEN_INVALID | Auth0 flow؛ لا إعادة command نقدي دون تحقق |
| 403 | FORBIDDEN, ACCOUNT_INACTIVE, VERIFICATION_REQUIRED, MFA_REQUIRED | منع العملية وإظهار تفسير آمن |
| 404 | RESOURCE_NOT_FOUND | لا تمييز مورد مستخدم آخر من غير موجود عند ضرورة الخصوصية |
| 409 | ORDER_VERSION_CONFLICT, QUOTE_STALE, QUOTE_EXPIRED, RESOURCE_UNAVAILABLE, INSUFFICIENT_BOX_STOCK, INVALID_STATE_TRANSITION, IDEMPOTENCY_CONFLICT, REFUND_LIMIT_EXCEEDED, CORRECTION_STALE, PAYOUT_RECONCILIATION_REQUIRED | تحديث الحالة وإعادة قرار المستخدم؛ لا نجاح متفائل |
| 422 | ASSESSMENT_REQUIRED, MANUAL_PRICE_REQUIRED, RATE_NOT_CONFIGURED, POLICY_NOT_CONFIGURED, CONTENT_EDIT_WINDOW_CLOSED, SETTLEMENT_BLOCKED | مسار بديل أو تدخل مخول؛ قد يعيد quote estimate صالحاً كـ200 بدلاً من الخطأ وفق عقد نهائي |
| 429 | RATE_LIMITED | احترام Retry-After؛ لا إعادة صرف نقد تلقائياً |
| 500/503 | INTERNAL_ERROR, SERVICE_UNAVAILABLE | requestId للدعم؛ تحقق حالة العملية عند انقطاع الاتصال |

لا ترجع stack traces أو SQL errors أو تفاصيل تتيح معرفة صاحب صندوق أو محتوى خاص. اختاروا convention موحداً لـ400/422/409 قبل دمج FE. مسار QR العام يجب أن يكون minimal وغير قابل لاستنتاج ملكية.

### 9.3 Idempotency, versioning and transactions

- Header `Idempotency-Key` مطلوب في commands ذات أثر (قبول/إلغاء طلب، إصدار عرض/فاتورة، تسعير/استبدال معدل، تسجيل صناديق، تخصيص/تسليم/فحص/تحرير، إسناد، قبض/رد/تسوية/تصحيح). حتى إذا لم يسجل كل command في جدول idempotency، يجب أن تكون آلية منع التكرار موثقة. نفس key وhash لنفس هوية/عملية → replay؛ نفس key مع payload مختلف → 409. HTTP retry ≠ economic event identity.
- مفاتيح event_key / operation_key الاقتصادية داخلية وثابتة للواقعة، مستقلة عن موظف مختلف أو HTTP key جديد، لا TTL للأثر المالي المرجعي. لا يقبل actor_key من العميل. توافق actor key الداخلي مع قيود idempotency_keys يحتاج تحقق خاص (ملاحظة O09 في Handbook). لا تعتمد Redis وحده في invariants.
- `expectedVersion` هو orders.version في أوامر تعديل/قبول الاتفاق والعمليات العابرة المتأثرة؛ ليس version لكل كيان. للأخرى استخدم status guards وقفل/رأس السلسلة أو token متفق عليه. القبول يتأكد من requestHash وقبول العرض الصريح والنسخة والموعد. لا إرسال acceptedBy/approvedBy من العميل.
- Booking confirmation: order lock → quote checks → pricing/resource recheck → locks اللازمة للمستودع والموارد بترتيب ثابت موثق → quantity reservation → tasks/assignment → agreement and history → notifications داخل معاملة واحدة. لا partial confirmation. جميع الموديولات تستخدم نفس transaction context. ترتيب الأقفال التفصيلي يحتاج اختبار PostgreSQL.
- واقعة نقد حقيقية أو تسليم حقيقي لا تعاد اصطناعها إذا فشل HTTP؛ تحقق من الأدلة وحالة command السابق. لا تجعل retry ينفذ الصرف الفيزيائي. لا تعتمد نجاح notification كشرط لحقيقة النقد؛ enqueue موثوق بعد حفظ الواقعة/في المعاملة، إرسال خارجي لاحقاً.
- لا تقبل تعديل `status` مباشرة للطلب أو التسوية أو التصحيح. State guards تُختبر لكل command. COMPLETED/CLOSED ناتج شروط العمل لا حقل إداري حر. لا backdating صامت؛ زمن الواقعة المرسل يحتاج evidence وسياسة معتمدة.

## 10. DTO contracts — مقترحات قابلة للمراجعة مع الفريق

تعريفات مختصرة لتثبيت الشكل قبل OpenAPI. ليست جميع الحقول أدناه required في كل service؛ `?` شرطياً. لا يتم إرسال JSONB الخام من DB. تعاريف business payloads التي لا يحسمها ERD (خصوصاً task_config, request_config, snapshots, evidence) تحتاج JSON schema typed مع `schemaVersion`. كل DTO response أدناه هو projection؛ يختار الحقول حسب صلاحية الدور، ولا يكرر الكيان الخام.

### 10.1 Admin / shared inputs

| DTO | Proposed fields | Validation / source |
|---|---|---|
| UserSummary / UserAdminView | id,firstName,lastName,role(code/id/name),status,staffProfile?, email?/phone? | الحقول الحساسة حسب grant؛ لا auth0Id افتراضياً |
| StaffView | userId,employeeNo,warehouseId?,role,status | employeeNo من الخادم؛ ADMIN مستودع اختياري، بقية الأدوار التشغيلية إلزامي |
| MeView | id,firstName,lastName,email,phone,role,status,staffProfile? | بيانات صاحب الحساب فقط؛ contact sync بعد تحقق Auth0 |
| Role / RoleGrant / PermissionView | roleId,code,name؛ grant: permissionCode,scope | ALL/OWN/WAREHOUSE/ASSIGNED/TEAM؛ fixed seed |
| AddressInput / AddressPatch | areaId,label,addressLine,building?,floorNo,elevatorType,propertyType,latitude,longitude,googlePlaceId?,accessNotes? | areaId string؛ label ≤50؛ addressLine ≤500؛ latitude/longitude صالحان؛ patch لا يغير userId |
| PackagePatch | nameAr?,nameEn?,description?,propertyCategory?,minAreaM2?,maxAreaM2?,minRooms?,maxRooms?,inspectionRequired?,includedBoxes?,includedTrips?,includedRentalDays?,includesPacking?,includesDisassembly?,includesAssembly?,includesArrangement?,displayOrder?,imageFileId?,isActive? | nonnegative counts, min≤max، flags supported؛ لا code/serviceId/price edit؛ توافق HOME/OFFICE |
| RateInput | rateType,componentId?,serviceId?,packageId?,deliveryZoneId?,amount,currencyCode,pricingUnit | packageId/serviceId متنافيان؛ مطابق الكود؛ amount DECIMAL(19,4) string؛ no effectiveFrom من المستخدم؛ السبب منفصل |
| Rate / RateReplacement | id,scope fields,amount,currencyCode,pricingUnit,effectiveFrom,effectiveTo?؛ replacement: retiredRateId,newRate | لا حذف تاريخ؛ scope uniqueness + temporal overlap |
| TaxRate | id,code,name,ratePercent,effectiveFrom,effectiveTo? | ratePercent DECIMAL(7,4)، اعتماد السياسة |
| UploadIntent / FileView | fileId,uploadUrl?,expiresAt?,requiredHeaders?؛ file: id,status,mimeType,sizeBytes,purpose,viewUrl? | signed URL approach مقترح؛ حقول view آمنة؛ checksum وسياسة النوع والحجم بحاجة اعتماد |
| SettingView | key,value,updatedAt | مفاتيح typed whitelist؛ لا أسرار أو قيم غير معتمدة |

#### Example — Admin updates price rate (P0)

```http
POST /v1/admin/price-rates
Authorization: Bearer <access_token>
Idempotency-Key: <unique-request-key>
Content-Type: application/json
```

```json
{
  "rateType": "<approved-rate-code>",
  "serviceId": 1,
  "deliveryZoneId": 2,
  "amount": "100.0000",
  "currencyCode": "<approved-currency>",
  "pricingUnit": "PER_DAY",
  "reason": "اعتماد التعرفة الجديدة"
}
```

الأرقام/IDs هنا أمثلة وليست أسعاراً حقيقية. يحدد الخادم effectiveFrom، ويتحقق من scope وعدم التعارض. تعديل rate نشطة عبر replace وليس overwrite. ترتيب البحث Package+Zone > Package+Global > Service+Zone > Service+Global > General+Zone > General+Global. لا fallback صفر.

### 10.2 Customer order inputs and projections

| DTO | Proposed fields | Validation / source |
|---|---|---|
| Window | startAt,endAt | نافذة تشغيل مدعومة، start<end، offset؛ لا اختيار دقائق حرة؛ durations/buffers policy مفتوحة |
| OrderStopInput | stopType,addressId,window?,contactName?,contactPhone? | ملكية العنوان؛ snapshot من الخادم؛ stopType enum؛ تسلسل الخدمة |
| OrderRequest / Patch | stops[],boxDetails?,propertyDetails?,transportDetails?,components?,storage?,customerNotes? | discriminated by serviceId؛ تغيير المسودة فقط؛ package مرتبط بالخدمة؛ server validates all |
| BoxDetails | quantity | positive integer؛ نوع واحد؛ optional estimate مع final quantity override |
| PropertyDetails | areaM2?,roomsCount? | مطلوب بحسب eligibility/assessment؛ لا اختلاق قياسات |
| TransportDetails | tripCount? | Furniture عدد الرحلات أو معاينة؛ Box+Moving حساب الخادم؛ لا vehicleTypeId |
| Components | packingByCompany?,additionalBoxes?,supportedOptions? | اختيار typed حسب service policy، لا أكواد عشوائية أو سعر من العميل |
| StorageRequest | requestedStartAt,requestedEndAt,scope? | typed scope للصناديق/الأثاث يحتاج عقد نهائي؛ ليس capacity reservation؛ سعر يدوي |
| CalculatorInput / Estimate | serviceId,property inputs,density; response estimatedQuantity,formulaVersion? | low/medium/high؛ coefficients وحقول العقار الدقيقة مفتوحة؛ لا حجز |
| OrderSummary | id,orderNumber,service,status,displayStatus,version,updatedAt,acceptedQuoteSummary?,paymentSummary? | customer-safe؛ display labels منفصلة عن enum |
| OrderDetail | summary + stops,requestDetails,acceptedQuote?,activeQuote?,milestones,boxesSummary?,invoiceSummary?,depositSummary?,allowedActions | لا internalNotes أو بيانات موارد حساسة؛ snapshots للاتفاق |
| OrderStaffDetail | order detail + internalNotes?,warehouse,taskSummaries,issueSummaries | صلاحيات إضافية على المالية/الأدلة؛ لا raw snapshots |
| ManualQuoteInput | proposedRequest?,manualLines?,discounts?,storageTerms?,reason | الموظف مخول؛ كل خط manual actor/reason؛ server calculates totals؛ no client-supplied acceptance |
| QuoteView | id,orderId,quoteNo,quoteType,status,baseOrderVersion,requestHash,expiresAt,currencyCode,subtotal,surchargeTotal,discountTotal,taxTotal,serviceTotal,depositTotal,grandTotal,lines[],agreementSummary,allowedActions | immutable accepted؛ ESTIMATE غير قابل للقبول؛ lines projections |
| QuoteLineView | id,lineNo,lineType,description,pricingUnit?,quantity?,unitPrice?,lineTotal | بيانات سعر/ضريبة آمنة؛ لا كشف calculationSnapshot الداخلي |
| OrderConfirmation | orderId,orderNumber,status,version,acceptedQuoteId,agreementSummary | CONFIRMED/SCHEDULED حسب transitions؛ لا تعيد raw assignments للعميل |
| AmendmentInput / Result | changeType,requestedChanges,reason?; result orderId,currentVersion,nextAction | تعديل/تمديد طلب لا موافقة؛ storage وbox rental extension منفصلان؛ persistence للعريضة قبل العرض يحتاج عقد approved، لا جدول إضافي |

#### Example — create Box Rental draft

```http
POST /v1/orders
Idempotency-Key: <key>
```

```json
{
  "serviceId": 1,
  "stops": [
    {"stopType":"BOX_DELIVERY","addressId":"<owned-address-uuid>","window":{"startAt":"2027-01-10T09:00:00+03:00","endAt":"2027-01-10T12:00:00+03:00"}},
    {"stopType":"BOX_RETURN_PICKUP","addressId":"<owned-address-uuid>","window":{"startAt":"2027-01-15T09:00:00+03:00","endAt":"2027-01-15T12:00:00+03:00"}}
  ],
  "boxDetails":{"quantity":20}
}
```

الـserviceId والكمية والتواريخ والأوقات مجرد fixtures؛ ليست seed IDs أو نوافذ معتمدة. يختلف payload حسب الخدمة: Box Rental + Moving يتطلب PICKUP/DROPOFF وموعد نقل وتعبئة اختيارية؛ Furniture Moving يتطلب origin/destination وعدد رحلات أو معاينة، بلا إضافات packing/disassembly/assembly؛ Full Moving يتطلب packageId وبيانات الأهلية وموعد النقل وتكوين الباقة. لا تنشئ أربعة مسارات orders منفصلة.

#### Example — accept quote

```http
POST /v1/orders/<orderId>/quotes/<quoteId>/accept
Idempotency-Key: <key>
```

```json
{"expectedVersion":3,"requestHash":"<sha256-from-quote>","consent":true}
```

```json
{"data":{"orderId":"<uuid>","status":"CONFIRMED","version":4,"acceptedQuoteId":"<quote-uuid>"},"requestId":"<id>"}
```

إذا تغير السعر أو الموارد: 409 أو عرض بديل يتطلب موافقة جديدة؛ لا يبقى الطلب نصف مؤكد. إذا كان طلباً مؤكداً أصلاً وعرضاً معدلاً، فشل التبديل يبقي الالتزامات الأصلية.

### 10.3 Logistics and operations DTOs

| DTO | Proposed fields | Rules |
|---|---|---|
| StockView | warehouseId,countsByStatus,commitmentSummary | مشتق؛ لا availableCount قابل للتعديل؛ لا تعتبر الصندوق عند العميل متاحاً |
| BoxRegistrationResult | createdCount,boxes[{id,internalCode,qrPrintValue?}] | رمز الطباعة للمخول فقط، لا tokens في logs |
| BoxRef | qrToken أو internalCode (واحد فقط) | تحقق scan ونطاق المستودع؛ manual fallback مخول؛ لا raw QR في read view العام |
| ReservationView | id,orderId,warehouseId,quantity,releasedQuantity,rentalStartAt,rentalEndAt,blockedFrom,blockedUntil,status,allocationSummary | no manual reservation create؛ حجز تأكيد ذري |
| AllocationResult | reservationId,affectedAllocationIds,boxSummaries,remainingQuantity | قفل ومستودع واحد، منع تخصيص مزدوج |
| WarehouseReceipt | reservationId,taskId,receivedAllocationIds,unresolvedDiscrepancies | لا يحسب box غير موجود فعلياً ضمن المستلم |
| QrSafeView | publicBoxInfo; allocation/order context only when authorized | لا معلومات المستأجر لغير المخول |
| ContentItem | id,name,createdAt,updatedAt | allocationId من route؛ الاسم فقط، لا roomLabel؛ تكرار اسم مسموح |
| ResourceRequirement | warehouseId,taskType,teamNeeded,vehicleNeeded,window | الخادم يتحقق من خطة الخدمة؛ لا ضمان availability من نتيجة query |
| AssignmentView | id,taskId,teamId?,assigneeUserId,vehicleId?,startAt,endAt,status | actor من الخادم؛ التاريخ محفوظ؛ reassignment لا يعدل العقد |
| TaskDetail / FieldTaskDetail | id,orderId,taskType,phase,status,window,stop?,checklist,allowedActions,assignment? | task config من snapshot؛ Field projection حد أدنى فقط |
| ChecklistResult | steps[{code,completed,occurredAt?,notes?,evidence?}] | registry fixed + typed؛ failure/exception policy؛ لا spoof actor |
| AssessmentResult | property facts,tripCount?,access constraints,notes? | schema خاص بالخدمة، بلا صور أو جرد أثاث؛ inputs اللازمة للتسعير فقط |
| AssessmentView | id,taskId,status,baseOrderVersion,result,reviewNotes?,reviewedAt? | DRAFT/SUBMITTED/APPROVED/REJECTED/VOIDED |
| HandoverView | id,reservationId,taskId,handoverType,expectedQuantity,actualAllocationIds,discrepancy?,performedAt | actual من الحركات، لا حقل actualQuantity مخترع؛ واقعة تسليم/إرجاع |
| InspectionLineInput | allocationId,result,reasonCode?,notes?,evidence? | لا deductionAmount أو outcomeRevision من العميل؛ scope مطابق؛ LOST يحتاج إثبات |
| BoxInspectionView | id,inspectionType,originalInspectionId?,status,lines[{id,allocationId,result,reasonCode?,previousLineId?,outcomeRevision?,deductionAmount?}],startedAt,approvedAt? | تصحيح مستقل؛ رأس معتمد واحد؛ خصم مشتق؛ العرض المالي حسب grant |
| IssueView | id,orderId?,taskId?,issueType,status,details,resolution?,assignedTo?,openedAt?,resolvedAt? | openedAt projection من created_at؛ OPEN→RESOLVED/DISMISSED؛ لا أثر مالي تلقائي |

#### Example — allocate & inspect

```json
{"taskId":"<prep-task-uuid>","boxRefs":[{"qrToken":"<qr-token>"},{"internalCode":"<authorized-code>"}]}
```

```json
{"lines":[{"allocationId":"<uuid>","result":"GOOD"},{"allocationId":"<uuid>","result":"NOT_RETURNED","notes":"لم يتم استرجاع الصندوق بعد"}]}
```

`PUT .../lines` يستقبل object مع lines array (هذا الشكل هو المقترح المعتمد داخل هذه الوثيقة؛ اختصار الجداول يشير إلى مجموعة lines). الدفعة GOOD لا تغني عن line لكل allocation. NOT_RETURNED ليس LOST؛ يمنع تسوية غير محسومة ولا يخصم تلقائياً. التصحيح يربط previous_line_id ويزيد outcome_revision عند الاعتماد، لا يسمح بإعادة تعديل المحتويات بعد بدء الفحص. الاستلام والتحرير المخزنيان وقائع مستقلة عن نتيجة الفحص والخصم.

### 10.4 Finance DTOs and examples

| DTO | Proposed fields | Rules |
|---|---|---|
| InvoicePublic / InvoiceStaff | id,invoiceNumber,invoiceType,status,orderId,quoteId?,parentInvoiceId?,currencyCode,serviceTotal,depositAmountSnapshot,lines[],issuedAt? | ISSUED immutable؛ الموظف يرى provenance المخول؛ العميل لا يرى مسودات داخلية |
| PaymentInput | purpose,amount,currencyCode,invoiceId?,taskId?,cashEvidence | amount موجب حقيقي صافي؛ DEPOSIT بلا service invoice؛ SERVICE بعد اكتمال الخدمة والتخزين؛ لا method لأن النقد فقط |
| PaymentView / ReceiptView | id,orderId,purpose,originalAmount,effectiveAmount,currencyCode,paidAt,invoiceId?,correctionStatus? | read models؛ لا status مخترع في payments؛ الأدلة خاصة |
| DepositStaffView / DepositPublicView | orderId,currencyCode,requiredDeposit,actualCollected,effectiveHeld,deductions,refundDue,refundPending,refunded,settlement?,disputed? | مشتق من ledger والمصادر الفعلية؛ public يخفي التفاصيل الداخلية |
| SettlementPreview | heldAmount,totalDeductions,refundAmount,canApprove,blockingReasons[] | لا أثر مالي؛ إعادة حساب عند الاعتماد |
| SettlementView | id,orderId,status,heldAmount,totalDeductions,refundAmount,approvedAt,completedAt? | مرة واحدة عادية؛ immutable amounts؛ APPROVED ليس صرفاً |
| RefundRequest | paymentId,refundType,amount,settlementId?,creditInvoiceId?,reason | PENDING؛ سياق مصدر واحد وفق النوع؛ حدود المبلغ من الخادم؛ تصحيح له مساره المنفصل |
| PayoutEvidence | occurredAt?,cashEvidence | تأكيد نقد خرج فعلاً، لا amount تعديل؛ إذا غير مطابق، مصالحة قبل تسجيل تصحيح أو إعادة صرف |
| RefundView | id,paymentId,settlementId?,financialCorrectionId?,creditInvoiceId?,refundType,status,amount,effectiveAmount?,currencyCode,processedAt? | currencyCode derived من payment؛ terminal records preserved |
| CorrectionRequest | orderId,correctionType,paymentId?,refundId?,depositTransactionId?,inspectionLineId?,correctedInspectionLineId?,previousCorrectionId?,correctedAmount,currencyCode,reason,evidence | previousCorrectionId رأس POSTED الحالي عند وجوده؛ source-specific fields فقط؛ server derives/validates currency/root |
| CorrectionView | id,orderId,correctionType,status,sourceRefs,previousCorrectionId?,originalAmount,priorEffectiveAmount,correctedAmount,delta,currencyCode,requestedAt,reviewedAt?,postedAt?,rejectionReason? | PENDING/POSTED/REJECTED؛ requestedBy/reviewedBy من الهوية وبصلاحية قراءة؛ delta projection لا DB field جديد |
| ReconciliationView | scope,period,currencyGroups,receipts,refunds,unresolvedEvents,postClosureObligations | لا جمع عملات مختلفة؛ ليس نظام عهدة أو ERP مستقل |

#### Example — collect deposit cash

```http
POST /v1/field/orders/<orderId>/payments
Idempotency-Key: <key>
```

```json
{"purpose":"DEPOSIT","amount":"80.0000","currencyCode":"<approved-currency>","taskId":"<delivery-task-uuid>","cashEvidence":{"schemaVersion":1,"notes":"المبلغ المقبوض فعلياً"}}
```

الخادم يثبت payment ويضيف COLLECT مرة واحدة للدفتر في المعاملة نفسها. لا يسجل المقبوض المتوقع على أنه فعلي ولا يدفع من الضمان أجرة الخدمة. إذا لا نقد فلا payment صفري؛ سجل استثناء عند الحاجة.

#### Example — financial correction of a recorded payment

```http
POST /v1/finance/financial-corrections
Idempotency-Key: <key>
```

```json
{
  "orderId":"<order-uuid>",
  "correctionType":"PAYMENT_RECORD",
  "paymentId":"<payment-uuid>",
  "correctedAmount":"80.0000",
  "currencyCode":"<approved-currency>",
  "reason":"القيمة الأصلية المسجلة 100 والمقبوض الفعلي 80",
  "evidence":{"schemaVersion":1,"notes":"مصالحة واقعة القبض"}
}
```

يعود PENDING بلا أثر. مراجع آخر مخول يستدعي `POST /finance/financial-corrections/{correctionId}/approve` مع Idempotency-Key. POSTED يحفظ الأصل ويطبق delta −20 في الحساب، وللضمان حركة CORRECTION_DECREASE غير نقدية. إذا كان تصحيحاً للخدمة فلا حركة ضمان. أي رد مستحق ينشأ PENDING بمسار refund ويكتمل فقط عند دفع نقد فعلي. لا refund وهمي. التصحيح بعد CLOSED يبقي الطلب والتسوية الأصلية مغلقين ويظهر الالتزام الجديد. لا قبول `reviewedBy` من body.

## 11. Lifecycle & enum contract

القيم التالية مستخرجة مباشرة من ERD الحالي. ليست جميع enum values قابلة للكتابة من العميل. يحدد الـBackend الانتقالات والأوامر المسموحة؛ لا تستخدم ENUM وحده كـstate machine.

- `quote_line_type_enum`: `BASE`, `SURCHARGE`, `DISCOUNT`, `TAX`, `DEPOSIT`
- `quote_line_source_enum`: `RATE`, `CODE`, `MANUAL`, `TAX`
- `order_status_enum`: `DRAFT`, `AWAITING_INSPECTION`, `AWAITING_APPROVAL`, `CONFIRMED`, `SCHEDULED`, `IN_PROGRESS`, `RETURN_INSPECTION`, `COMPLETED`, `CLOSED`, `CANCELLED`
- `order_inspection_status_enum`: `DRAFT`, `SUBMITTED`, `APPROVED`, `REJECTED`, `VOIDED`
- `box_inspection_type_enum`: `ORIGINAL`, `CORRECTION`
- `financial_correction_type_enum`: `PAYMENT_RECORD`, `REFUND_RECORD`, `DEPOSIT_DEDUCTION`
- `financial_correction_status_enum`: `PENDING`, `POSTED`, `REJECTED`
- `operational_issue_status_enum`: `OPEN`, `RESOLVED`, `DISMISSED`
- `box_inspection_result_enum`: `GOOD`, `DAMAGED`, `LOST`, `NOT_RETURNED`
- `box_inspection_status_enum`: `DRAFT`, `APPROVED`, `VOIDED`
- `box_handover_type_enum`: `DELIVERY`, `RETURN`
- `inventory_movement_type_enum`: `REGISTERED`, `ALLOCATED`, `UNASSIGNED`, `REPLACED`, `DELIVERED`, `RETURNED`, `WAREHOUSE_RECEIVED`, `RELEASED`, `MARKED_DAMAGED`, `MARKED_MISSING`, `FOUND`, `MAINTENANCE_STARTED`, `RESTORED`, `TRANSFERRED`, `RETIRED`, `CORRECTION`
- `allocation_release_type_enum`: `UNASSIGNED`, `REPLACED`, `CANCELLED_BEFORE_DELIVERY`, `RETURN_SETTLED`, `LOSS_SETTLED`
- `box_reservation_status_enum`: `CONFIRMED`, `ACTIVE`, `RELEASED`, `CANCELLED`
- `box_status_enum`: `AVAILABLE`, `ASSIGNED`, `DELIVERED`, `PENDING_INSPECTION`, `DAMAGED`, `UNDER_MAINTENANCE`, `MISSING`, `RETIRED`
- `quote_type_enum`: `ESTIMATE`, `FINAL`
- `quote_status_enum`: `ACTIVE`, `ACCEPTED`, `REJECTED`, `EXPIRED`, `SUPERSEDED`
- `order_task_phase_enum`: `PRE_CONFIRMATION`, `SERVICE_EXECUTION`, `CLOSURE`
- `order_task_status_enum`: `PENDING`, `SCHEDULED`, `IN_PROGRESS`, `COMPLETED`, `FAILED`, `SKIPPED`, `CANCELLED`
- `transport_mode_enum`: `TRIP_BASED`, `STANDARD`
- `order_stop_type_enum`: `BOX_DELIVERY`, `BOX_RETURN_PICKUP`, `PICKUP`, `DROPOFF`
- `workflow_actor_type_enum`: `USER`, `SYSTEM`
- `pricing_unit_enum`: `FIXED`, `PER_UNIT`, `PER_DAY`, `PER_PERIOD`, `PER_UNIT_DAY`, `PER_KM`, `PER_TRIP`, `PER_HOUR`, `PER_SQUARE_METER`
- `UserStatus`: `ACTIVE`, `SUSPENDED`, `DEACTIVATED`
- `permission_scope_enum`: `ALL`, `OWN`, `WAREHOUSE`, `ASSIGNED`, `TEAM`
- `package_property_category_enum`: `HOME`, `OFFICE`
- `elevator_type_enum`: `NONE`, `PASSENGER`, `FREIGHT`
- `property_type_enum`: `APARTMENT`, `HOUSE`, `VILLA`, `OFFICE`, `WAREHOUSE`, `SHOP`, `OTHER`
- `file_status_enum`: `PENDING`, `READY`, `REJECTED`, `DELETED`
- `invoice_type_enum`: `ORDER`, `DEBIT_NOTE`, `CREDIT_NOTE`
- `invoice_status_enum`: `DRAFT`, `ISSUED`, `VOID`
- `payment_purpose_enum`: `SERVICE`, `DEPOSIT`
- `deposit_settlement_status_enum`: `APPROVED`, `COMPLETED`
- `refund_type_enum`: `DEPOSIT`, `CANCELLATION`, `ADJUSTMENT`, `OVERPAYMENT`
- `refund_status_enum`: `PENDING`, `COMPLETED`, `FAILED`, `CANCELLED`
- `deposit_transaction_type_enum`: `COLLECT`, `DEDUCT_DAMAGE`, `DEDUCT_LOSS`, `REFUND`, `REVERSAL`, `CORRECTION_INCREASE`, `CORRECTION_DECREASE`
- `vehicle_status_enum`: `ACTIVE`, `MAINTENANCE`, `RETIRED`
- `task_assignment_status_enum`: `SCHEDULED`, `IN_PROGRESS`, `DONE`, `CANCELLED`
- `notification_channel_enum`: `IN_APP`, `EMAIL`, `SMS`, `PUSH`, `WHATSAPP`
- `notification_status_enum`: `PENDING`, `SENDING`, `SENT`, `FAILED`
- `idempotency_status_enum`: `IN_PROGRESS`, `COMPLETED`

### Mandatory transition guards

| Domain | Guards before command commits |
|---|---|
| Order | DRAFT input; AWAITING_INSPECTION when needed; FINAL valid + customer consent + atomic resources → confirmation; execution facts; RETURN_INSPECTION when applicable; COMPLETED after service conditions; CLOSED after obligations; CANCELLED only lawful command. Exact transition/action matrix to be agreed. |
| Quote | ACTIVE FINAL + request hash/base version/expiry/ownership; ACCEPTED immutable; ESTIMATE not acceptable; REJECTED/EXPIRED/SUPERSEDED no loss of previous accepted contract. |
| Task / assignment | dependencies, role and assignment validity, no resource overlap, real actual completion; no silent schedule change. |
| Inventory | REGISTERED is movement not box state; quantity reservation then individual allocation; real delivery/return; warehouse scan then eligible release; DAMAGED/MISSING never AVAILABLE by deduction alone. |
| Assessment | DRAFT→SUBMITTED→APPROVED/REJECTED; corrected report new, previous preserved; VOIDED according to allowed flow. |
| Box inspection | DRAFT edits only; ORIGINAL one active per return; CORRECTION references original and latest effective previous line; approval creates immutable revision. |
| Invoice | issuing creates immutable document; notes are deltas; VOID governed by approved accounting policy. |
| Refund | PENDING→COMPLETED/FAILED/CANCELLED; no terminal rewrite; unknown payout blocks reattempt. |
| Settlement | APPROVED one ordinary settlement per order; COMPLETED only after real due refunds or zero; no unresolved NOT_RETURNED. |
| Financial correction | PENDING→POSTED/REJECTED; requester≠reviewer; previous POSTED head, no cycles/branches; nonnegative replacement value; only POSTED changes balance. |
| Issues | OPEN→RESOLVED/DISMISSED; no silent operational/financial changes. |

## 12. Feature → API groups → module ownership

هذه خريطة تتبع للـFeatures الأصلية. APIs ليست 1:1 مع الموديولات؛ authentication/authorization/audit/idempotency مشتركة. لا حاجة لإنشاء Controller لكل جدول.

| Feature | API groups / paths above | Primary modules |
|---|---|---|
| F01 Catalog | ADM services/packages + CUS catalog | M09 M06 M10 |
| F02 Calculator | CUS box-calculator | M11 M09 M12 |
| F03 Box Rental | CUS orders/quotes + INV reservations + FLD handovers + FIN | M11 M12 M13 M14 M15 M19 M21 M22 M25 M26 |
| F04 Rental+Moving | same order + stops + transport task/checklist | M11 M12 M13 M10 M15 M18 M19 M21 |
| F05 Furniture | orders/assessment/quote/schedule/tasks/payments | M11 M20 M12 M13 M18 M19 M24 M25 |
| F06 Full Moving | packages + orders + quote + execution | M09 M10 M11 M12 M13 M15 M18 M19 M20 |
| F07 Storage | amendment-request, OPS extension-quote, complete, FIN invoice | M11 M12 M13 M10 M24 M25 |
| F08 Quote & confirm | CUS quote commands; OPS quotes; FIN issue | M12 M13 M10 M11 M24 |
| F09 My Orders | orders, timeline, boxes, invoices, receipts, deposit | M11 M12 M15 M24 M25 M26 M28 |
| F10 Alternatives | OPS quotes and reassign; CUS accept/reject | M12 M13 M15 M18 |
| F11 Inventory | ADM warehouses + INV boxes/stock/movements | M14 |
| F12 Reservations | INV reserve reads, allocate/replace/unassign/release; booking internal reserve | M15 M14 M13 |
| F13 QR | CUS qr; INV register/scan; FLD handover | M14 M15 M21 |
| F14 Content names | allocations/contents shared OWN or assigned packer | M16 M15 M21 M22 |
| F15 Prep & delivery | INV complete-preparation; FLD handovers & payments | M15 M19 M21 M25 M26 |
| F16 Execution | FLD checklist/start/complete; OPS exception | M19 M18 M23 |
| F17 Return inspection | FLD original; OPS corrections; FIN consequence | M22 M21 M26 M27 |
| F18 Warehouse return | INV receive/release | M14 M15 M19 |
| F19 Cash | finance/field payments and refunds; invoices | M25 M24 |
| F20 Deposit settlement | FIN deposit, preview, approve, refund, complete | M26 M25 M22 M27 |
| F21 On behalf | removed — no API | — |
| F22 Resources/scheduling | ADM teams/vehicles; OPS calendar, availability, reassign | M17 M18 M19 M13 |
| F23 Assessment | CUS request; OPS report/review | M20 M19 M18 |
| F24 Issues | OPS issue commands, FLD report | M23 |
| F25 Forgotten items | removed — no API | — |
| F26 Admin catalog | ADM services/packages/settings/rates/files/geography | M04 M05 M06 M09 M10 |
| F27 IAM | ADM staff/users, shared auth/me, read-only RBAC | M01 M02 M03 M07 M29 M30 M31 |
| F28 Financial corrections (planning label) | FIN correction request/approve/reject/refund | M27 M25 M26 M22 |

### Internal-only services (not REST CRUD)

| Module | Internal responsibilities |
|---|---|
| M07 AuditModule | appendAction(actor, action, scope, before/after redacted), no runtime update/delete |
| M08 IdempotencyModule | validate request hash, lock/replay/complete, durable economic identity; no public API for rows |
| M13 BookingModule | atomic order confirmation/amendment/cancel, quote acceptance orchestration |
| M15 ReservationsModule | reserve quantity in booking transaction, update/release eligible commitments |
| M18 SchedulingModule | atomic auto-assignment at confirmation; actual resources, SYSTEM actor; no arbitrary assignment create |
| M19 TasksModule | generate tasks from agreement, validate execution prerequisites |
| M10 PricingModule | resolve rates, fixed formulas, server snapshots, compare reprice |
| M24/M25/M26/M27 | financial ledger updates/issuance/settlement/correction posting, unique event/operation keys; never expose ledger write CRUD |
| M28 NotificationsModule | enqueue, lease, dispatch, retry, dedup; only user notification reads exposed |
| M29/M30/M31 | account administration, staff profile and verified customer provisioning via UsersModule public contracts; no duplicate tables or role-specific repositories for users |
| integrations | Auth0, maps/geocoding/routing, object storage, notification providers; internal adapters. FE maps flow and provider credentials need separate contract; no public proxy returning provider secrets. |

## 13. Implementation order — priorities without developer assignments

ترتيب التنفيذ مختلف عن ترتيب عرض Admin أولاً. لا توزيع مسبق على أعضاء الفريق؛ يختار الفريق مالك كل مهمة. تبقى ملكية البيانات داخل الموديول المحدد. الأولويات P0/P1/P2 الخاصة بالـAPI محفوظة؛ أدناه مراحل اكتمال الموديولات P0–P6 وليست تصنيفاً جديداً للـEndpoints.

P0 Foundation: NestJS, configuration, PostgreSQL, migrations, seeds, URI `/v1`, shared HTTP DTO/errors, Auth0 contract, testing and CI.

| Priority | Workstream | Modules (completion order) | Exit gate |
|---|---|---|---|
| P1 | Identity / security / core | M03, M02, M01, M30, M29, M31, M07, M08, M05, M06 | Auth0, five-role seeds, verified identity, staff profiles, permissions and audit. Prepare geography/warehouse reference entities in parallel. |
| P2 | Admin / master data | M04, M14, M17, M09, M10 | Geography, stock and physical resources, catalog and prices; safe admin operations. |
| P3 | Booking & scheduling | M11, M12, M15, M19, M18, M20, M28, M13 | Drafts, quotes, reservations, tasks, scheduling and atomic confirmation; assessment when required. |
| P4 | Execution & financial operations | M24, M25, M26, M21, M22, M23 | Invoice, cash, ledger, handovers, inspections and exceptions; first Box Rental E2E. |
| P5 | Contents & corrections | M16, M27 | Contents and independent financial/inspection correction flows; finish remaining services and release-critical exceptions. |

P6: QA, real PostgreSQL locking/concurrency tests, OpenAPI and client contract verification, security and financial reconciliation.

أي endpoint P1 لازم لمسار P0 يبدأ مبكراً؛ مثلاً QR كآلية تخصيص والتسليم لا يؤجل إلى ما بعد اكتمال الحجز؛ وظائف تصحيح الفحص/المالية شروط للإطلاق عند انطباقها. هذه milestones وليست تقديراً زمنياً أو وعداً بالتسليم.

## 14. Minimum acceptance and negative tests

| ID | Test | Expected |
|---|---|---|
| T01 | مستخدم يختار دوراً أو يمنح نفسه permission في body | رفض؛ actor/role من الخادم |
| T02 | تعطيل موظف يملك JWT صالحاً، أو محاولة تعطيل آخر ADMIN | رفض الوصول فوراً؛ حماية آخر ADMIN |
| T03 | CUSTOMER يقرأ order/address/allocation/invoice لشخص آخر | 403/404 حسب privacy؛ no count leak |
| T04 | تعديل سعر باقة/تعرفة بعد قبول quote | الاتفاق القديم ثابت؛ reprice للعرض غير المقبول |
| T05 | قبول ESTIMATE أو quote منتهٍ/نسخة قديمة | لا حجز ولا تأكيد؛ خطأ/عرض جديد |
| T06 | طلبان متزامنان لنفس الصندوق/الفريق/المركبة | لا overbooking؛ transaction rollback كامل للخاسر |
| T07 | صندوق واحد وحجزان غير متداخلين؛ تجهيز الأول ثم return/release ثم تجهيز الثاني | لا رفض كاذب للتجهيز الأول؛ لا احتساب صندوق لم يرجع كمتاح؛ نقص فعلي يعالج Operations |
| T08 | تكرار allocate/replace/release أو scan | لا تخصيص نشط مزدوج أو زيادة releasedQuantity مرتين |
| T09 | reassign لمورد غير متاح | السابق محفوظ؛ لا تغيير عقد بلا consent |
| T10 | تعديل عنوان محفوظ بعد التأكيد | address_snapshot ثابت |
| T11 | استدعاء QR غير مخول أو مستأجر سابق | generic/private correct allocation فقط؛ لا تسريب محتوى الحالي |
| T12 | تعديل محتوى قبل التسليم أو بعد أول inspection حتى VOIDED | رفض؛ لا إعادة فتح النافذة |
| T13 | إنهاء checklist ناقصة / partial handover | إكمال مرفوض؛ الواقعة الحقيقية تبقى موثقة |
| T14 | NOT_RETURNED غير محسوم / خصم فوق الضمان الفعلي | لا تسوية نهائية ولا خصم فوق الرصيد |
| T15 | تصحيح تقرير معتمد stale أو لنفس revision بالتزامن | رأس واحد؛ الأصل محفوظ؛ تصحيح فحص لا يطلق مالاً/مخزوناً تلقائياً |
| T16 | قبض deposit مرتين بنفس key أو بموظفين مختلفين لنفس الواقعة | قبض واحد وCOLLECT واحد؛ payload مختلف conflict |
| T17 | قبض service قبل اكتمال التخزين/الخدمة | رفض؛ لا خدمة prepaid |
| T18 | تسوية صفر رد، أو محاولة settlement ثانٍ | لا refund صفر؛ واحدة عادية |
| T19 | رد PENDING عند انقطاع الاتصال/نتيجة مجهولة | لا retry صرف أو cancel دون تحقق؛ مصالحة |
| T20 | correction=PENDING/REJECTED أو reviewer=requester | لا أثر مالي؛ رفض self review |
| T21 | تصحيح 100→80→85 أو إلى صفر | delta فقط؛ لا double counting؛ الأصل ثابت |
| T22 | refund record correction بعد CLOSED ووجود pending refund | validate root/currency، reconcile pending، preserve CLOSED/settlement |
| T23 | محاولة طلب تصحيح أو refund من order/currency مختلف | رفض referential scope؛ لا صرف |
| T24 | issue resolve أو storage completion وهمي | لا تعديل stock/payment؛ actual completion guards |
| T25 | حذف file مرتبط بكتالوج، أو finalize ملف غير صالح | رفض الربط/الحذف؛ لا نشر ملف غير جاهز |
| T26 | status enum/unknown field، amount floating-point أو invalid currency | validation failure؛ لا cast صامت |
| T27 | collection list filters/count cross warehouse | scope applied before pagination and totals |
| T28 | تغيير وقت/سعر/نطاق أثناء التنفيذ | quote amended + explicit consent، atomic switch |

## 15. Open decisions before API freeze / production

- approve redistribution of former FINANCE grants to the existing five roles; no automatic ADMIN grants; requester ≠ reviewer; fail closed until approved.
- exact permission matrix/TEAM scope، staff provisioning and MFA، pre-assignment warehouse routing: لا تعتبر أسماء endpoint permissions أو الدور في الفهرس grants معتمدة. ثبت `inspection.correction.create/approve` و`finance.correction.request/approve/reject/read/refund` حسب ERD ثم seed review.
- أسعار الباقات والمعاملات والوحدات والضرائب والتقريب والعملة وتوقيت الفاتورة وأرقامها وسياسة VOID؛ لا tax=0 افتراضياً. Rate codes النهائية تحتاج registry. نوع/سعة صندوق ومركبة وcalculator coefficients.
- النوافذ والتوقيت التشغيلي والـbuffers ومسافة الخرائط وسياسة التغطية عند عنوانين؛ API maps adapters وواجهات اختيار العنوان تحتاج توثيق تكامل منفصل حسب provider.
- سياسات إلغاء الطلب بعد التأكيد والتمديد الجزئي والنقص/الزيادة وإثبات التلف/الفقد؛ تنفيذ draft amendment request وملاءمة التخزين في JSON/issue يتطلب اتفاقاً ولا يبرر جدولاً جديداً.
- JSONB schemas/DTOs النهائية: requestConfig, quote snapshots, checklist, inspection evidence, storage terms, manual pricing. لا raw JSON editor. أدلة الدفع والتصحيح تحتاج حماية وretention؛ بعض evidence ليست عموداً مستقلاً وتوثق عبر snapshots/audit المناسبة بعد التحقق.
- temporal inventory algorithm وactor_key/economic idempotency compatibility، concurrency and correction guard؛ tests حقيقية PostgreSQL قبل الإطلاق. لا يفترض أن فحوص التصميم القديمة تنطبق على كل API.
- سياسة retention للمحتويات/audit والملفات، notification providers وchannels، عرض catalog public أو protected، rate limits، optional dashboards ومقاييسها.
- لا تنفذ generic CRUD على `roles`, `permissions`, `role_permissions`, `inventory_movements`, `deposit_transactions`, `order_status_history`, `idempotency_keys`, `audit_logs`, accepted quotes أو issued invoices. لا on-behalf, payment gateway, guest booking, dynamic services, storage capacity, forgotten items, GPS/WebSocket, أو type tables محذوفة.

## 16. OpenAPI delivery & Definition of Done

لكل endpoint ID في الفهرس: حوّله إلى operationId ثابت، tags حسب role/domain، request/response DTOs مع required/nullable، enum refs، JWT security scheme، permission/scope metadata، error examples، idempotency requirement، state guards، transaction boundary، and acceptance tests. نفذ contract tests مع FE وتوليد client types من OpenAPI (مثلاً Swagger JSON من NestJS). لا تعتمد هذه الوثيقة وحدها باعتبارها OpenAPI machine-readable أو API implemented.

أي API مكتمل يجب أن يطابق ERD/migration ويطبق auth/ownership/permissions، input/output validation، audit المناسب، idempotency/concurrency حسب الحاجة، error handling، unit + PostgreSQL integration tests، Swagger documentation، code review. اختبر E2E happy path وfailure/rollback عبر الموديولات. لا تنتظر نهاية المشروع لكتابة الاختبارات.

## 17. Source manifest and verification

- `ERDMINELAFINAL.puml` — SHA-256 `9317d9bde7c4e6e7c1c3b656140580eef9160bd63d054d614cda578260e6de6c` (updated role comments only)
- Original `ERDMINELAFINAL(1).puml` — SHA-256 `489cb1c707a4b360896ad2826c9e70317ccc2fef089e54bad279e4f397202a95`
- `Naqlah_Sahlah_System_Handbook.md` — SHA-256 `3778e26f165169262a49c516c7b0e22ea2b2ffbd5fd3de03afd782e9d0455206`
- `mvp_feature_decisions_01_27_rev3(2).md` — SHA-256 `6dbf73e4a54a81b4bb241adb5c8dcc4ecf0e025efe28cf4e4e5317d5aadbbc94`

- Generated catalog: 183 unique method/path pairs; duplicate check passed; priorities sorted within role.
- Direct endpoint owner modules: 30 (M01–M31 except M08); M08 is intentionally internal. IAM endpoint ownership adjusted only; all 183 method/path pairs and priority groups unchanged.
- All 41 enum definitions copied from the supplied ERD; API names, priorities, DTO examples, endpoints and role associations are proposed, not runtime observations. Original input files preserved; updated copies only. No server, Swagger generation, PostgreSQL, TypeORM, security, or integration tests executed. Exact path/DTO review required before implementation; examples use placeholders, not commercial defaults.
