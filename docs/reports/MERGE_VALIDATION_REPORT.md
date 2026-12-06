# Min-Ela Backend — Post-Merge Integrity & Regression Validation

> Historical verification record. Relative links point to the current repository where applicable. Paths to local evidence describe the original run.

**MERGE READY**

تدقيق مستقل بتاريخ 2026-12-02 لمحتوى نسخة العمل قبل الـStaging اليدوي لـPR #3. اجتازت النتيجة 775 اختباراً في 41 ملفاً، دون فشل أو تخطٍّ. تشمل الجاهزية دمج الكود بالإعدادات الحالية التي تُبقي إدارة Geography وCatalog وFiles مغلقة. متطلبات إطلاق الإدارة والإتاحة العامة موثقة أدناه.

## 1. المراجع وطريقة المقارنة

| المرجع | الالتزام الكامل | الاستخدام |
|---|---|---|
| `feature/auth` | `1a35f0728f28eb590816a7b7d1ab96b70559e2d9` | مصدر الحقيقة لـCustomer IAM والمصادقة والتفويض وإدارة الحساب وأمان الإنتاج |
| `origin/develop` | `48481b8885cc4af0cd443bfd211e115b2494e951` | مصدر الحقيقة لـGeography وCatalog وFiles وInventory |
| السلف المشترك | `dad79b3a9e987c1594b0cc65c28a2e1a1383c593` | التحقق من نسب الفرعين |
| Merged Result | Current Working Directory | فحص الملفات الفعلية بما فيها الملفات الجديدة قبل الـStaging |

استُخرج المرجعان بـ`git archive` إلى أدلة عمل معزولة وثُبّتت اعتماداتهما من lockfiles الأصلية. جُمعت نتائج Vitest الأصلية قبل مطابقة النتيجة المدمجة. طوبقت الاختبارات باسم الملف والاسم الكامل وعدد التكرارات لكل اسم، ثم راجعت فروق الـassertions. جرى جرد الأصناف والملفات من المصدر، واستخراج Swagger لـ`develop` من التطبيق المترجم، والتحقق من OpenAPI الحي في IAM والنتيجة المدمجة.

## 2. المقارنة العددية

| المقياس | feature/auth | develop | Merged Result |
|---|---:|---:|---:|
| Modules معرفة في المصدر | 13 | 11 | 17 |
| Controllers معرفة في المصدر | 6 | 13 | 16 |
| Controllers مسجلة في عقد HTTP | 4 | 11 | 14 |
| عمليات HTTP بالإصدار v1 | 16 | 30 | 45 |
| Services من أصناف التطبيق | 12 | 19 | 25 |
| Entities | 6 | 13 | 15 |
| أصناف DTO وView ومساعداتها | 30 | 41 | 65 |
| Guards | 2 | 3 | 5 |
| Decorators وتوابع التزيين الخاصة بالتطبيق | 10 | 4 | 13 |
| Migrations | 6 | 16 | 18 |
| ملفات Seeders المستقلة | 0 | 3 | 3 |
| Permission codes | 154 | 154 | 154 |
| متغيرات `.env.example` بما فيها الاختيارية المعلّقة | 34 | 17 | 38 |
| Dependencies مباشرة / Dev Dependencies | 18 / 17 | 19 / 18 | 21 / 18 |
| ملفات الاختبار المكتشفة | 18 | 35 | 41 |
| الحالات المكتشفة | 485 | 583 | 775 |
| الحالات الناجحة | 485 | 581 | 775 |
| الحالات الفاشلة | 0 | 2 | 0 |
| الحالات المتجاوزة أو Todo | 0 | 0 | 0 |

عدد الـServices يستبعد كيان Catalog المسمى `Service`. عدد HTTP يستبعد صفحات Swagger. يوجد تعريف لـ`RolesController` و`PermissionsController` في الفروع الثلاثة، وتبقى عملياتهما الإدارية الثلاث خارج التسجيل بانتظار تحقق Admin MFA.

## 3. Merge Traceability Matrix

| Component | feature/auth | develop | Merged Result | Status | Notes |
|---|---|---|---|---|---|
| AppModule وDatabaseModule | الإقلاع الآمن وHealth وTypeORM | ربط موديولات الفريق وأصل Hello World | الإقلاع الآمن مع كل Imports المطلوبة وحزمة GeoJSON | INTEGRATED | نجاح الإقلاع المترجم وعمليتي Health |
| AuthModule وAuth0Module | JWT موثّق، هوية مرتبطة بالتوكن، اتصالات موقّعة، حدود التطبيق | JWT وManagement API القديمان | تنفيذ IAM المعتمد | REPLACED_WITH_NEW_VERSION | كل اختبارات JWT الأساسية السابقة موجودة، مع تحقق signed claims الأحدث |
| UsersModule وCustomerModule | Users وContact وCustomer Controllers، التسجيل وprovisioning وإدارة الحساب | UsersService وUserEntity قبل Customer IAM | عقود IAM ومسارات الاتصال كاملة | PRESERVED | تطابق 16 عملية و22 مخطط OpenAPI مع مرجع IAM |
| RolesModule وPermissionsModule | Registry وMatrix وRBAC | التعريفات نفسها | 154 تعريفاً و5 أدوار و192 منحة في SQL | PRESERVED | تطابق مصدر Registry وMatrix وملفَي enum في المراجع الثلاثة. `TEAM` يبقى مغلقاً و`OWN` و`ALL` يتطلبان تقييداً صريحاً |
| RolesController وPermissionsController | محفوظان خارج التسجيل | محفوظان خارج التسجيل | العقود محفوظة خارج التسجيل | BLOCKED | عمليات قراءة Admin RBAC تنتظر Admin MFA، وE2E يتحقق من 404 |
| OtpModule وRedisModule وSmsModule | OTP وMsgPlus وRedis وSocial Step-up | غير موجودة | منطق OTP وSMS كما في IAM. أضيفت حصة مستقلة للموقع | INTEGRATED | نفس حصص IAM ومفاتيحها. لا تغيير لأسرار أو سياسات الاتصال |
| AuditModule وIdempotencyModule | التدقيق ومعاملات وتكرار الطلبات وإثباتات OTP | غير موجودين | الكيانان والمهاجرتان والإجراء كما في IAM | PRESERVED | اختبارات التراجع والمعاملات المتزامنة وإعادة الطلب بقيت |
| GeographyModule | غير موجود | سبعة Controllers وسبعة Services وGeographicValidator | منطق الفريق والبيانات مع سياسات Global AccessGuard | INTEGRATED | حدود المناطق، حالة التغطية المشتركة بين المحافظة والمنطقة، ملكية العنوان وOSRM محفوظة |
| Public Geography | غير موجود | المحافظات والمناطق وحل الموقع عامة في التنفيذ | المسارات الثلاثة عامة، مع تقييد `locations/resolve` | UPDATED | DTO والنتيجة كما في `develop`. أضيفت 429 و503 للحماية و413 لحد الجسم |
| AddressesController | هوية المستخدم وقواعد منح العميل | خمسة مسارات وملكية على مستوى السجل | `CUSTOMER` نشط ومؤهل ومنحة `OWN` وفلاتر الملكية الحالية | INTEGRATED | 404 لسجل عميل آخر. لا قبول لمعرّف المالك من الطلب |
| AdminAreasController وAdminGovernoratesController وDeliveryZonesController | Staff eligibility و`ALL` | سبعة مسارات Admin ومنطق التغيير وقيد الدور مع TODO للتدقيق | تحقق Staff و`ALL` و`ADMIN` وMFA، مع إغلاق الكتابة دون التدقيق | BLOCKED | تصحيح أمني مقصود للنفاذ. استُبقي منطق العمل والـDTOs والمنح |
| CatalogModule وPublicCatalogController | غير موجودين | أربع قراءات لخدمات وباقات منشورة | السلوك والبيانات والـDTOs كما في الفريق | INTEGRATED | حالة النشر وعلاقات الباقات وقواعد الصورة محفوظة |
| AdminCatalogController وAdminCatalogGuard | قاعدة أهلية Staff | ست عمليات وMFA وتدقيق وقيود تعديل | Global `ALL` مع Guard الفريق وMFA والتدقيق | BLOCKED | `catalog.components.update` مؤجلة. اختبارات الفريق تغطي رفض الكتابة دون Audit |
| FilesModule وAdminFilesController وAdminFilesGuard | قاعدة أهلية Staff | أربع عمليات، رفع مضبوط وCloudinary ومراجعة الصور | Global `ALL` مع Guard الفريق وMFA والتدقيق | BLOCKED | القيود على النوع والحجم والبكسلات، التخزين الموثّق، والمسح وحالات الملف محفوظة |
| InventoryModule وWarehouseEntity | غير موجودين | Warehouse persistence وقيود FK وtrigger | كل قواعد المخزن كما في الفريق | INTEGRATED | لا Controllers للمخزن. 12 حالة للتحقق من المفاتيح والهوية والحذف وردّ المعاملات |
| الكيانات والعلاقات | Role وPermission وRolePermission وUser وAuditLog وIdempotencyKey | Role وPermission وRolePermission وUser وAddress وArea وDeliveryZone وGovernorate وFile وPackage وService وServiceComponent وWarehouse | اتحاد الكيانات والعلاقات. توليد UUID موحّد مع PostgreSQL | INTEGRATED | TypeORM يرى نفس DB defaults ولا يطلب تعديل قيود أو أعمدة |
| DTOs | 30 | 41 | 65، منها 6 مشتركة | PRESERVED | كل ملفات `dto/` مطابقة نصياً للمرجع المعتمد، و51 schema أصلية مطابقة |
| Guards وDecorators | `AccessGuard` و`JwtAuthGuard` و`Public` و`IdentityOnly` و`ActiveAccount` و`RequirePermission` و`AccessPolicy` و`RateLimit` و`CurrentIdentity` و`CurrentAccess` و`CurrentAccount` و`ApiIamOperation` | `JwtAuthGuard` و`AdminCatalogGuard` و`AdminFilesGuard` و`CurrentIdentity` و`RequireCatalogAccess` و`RequireFilePermission` و`IsCoordinatePrecision` | كل الضوابط المعتمدة، وإضافة `GeographyAdminGuard`. Decorators الفريق تربط `ALL` بـAccessGuard | INTEGRATED | رفض افتراضي. JWT محلي متكرر أزيل من Geography بعد إسناد التحقق للـGuard العالمي |
| Migrations وSeeders | 6 migrations مع بذور RBAC ضمنها | 16 migrations مع بذور RBAC والجغرافيا، و3 ملفات بذور Catalog | 18 migration و3 ملفات Seeder | PRESERVED | تطابق النص مع الآباء، مع توحيد نهايات الأسطر للمقارنة |
| Environment وDependencies | إعداد IAM وRedis وMsgPlus وHelmet وoverrides | OSRM وCloudinary وTurf وSharp وGeoJSON | اتحاد الإعداد والتبعيات | INTEGRATED | كل متغيرات المثال 38 موجودة. إعداد Cloudinary اختياري عند الإقلاع. بقيت `undici@6.29.1` و`tmp@0.2.7` المعتمدتان |
| IAM Test Files | 485 حالة في 18 ملفاً | جزئياً بأسماء المسارات القديمة | كل الـ485 مطابقة وناجحة | PRESERVED | تطابق الاسم الكامل والعدد داخل كل ملف والـassertions ذات الصلة |
| Team Test Files | غير موجودة | 262 حالة في 21 ملفاً، و12 Warehouse وCloudinary env إضافية | 275 حالة ناجحة ومطابقة | PRESERVED | نُقل اختبار Cloudinary إلى ملف البيئة الحالي. Warehouse تعمل على قاعدة معزولة بدلاً من إعداد DB للتطوير |
| AppService وHello World | استبدلهما IAM بفحصَي Health قبل الدمج | مسار تجريبي واحد واختباران | Health live وready | REMOVED_WITH_JUSTIFICATION | غياب `GET /v1` مقصود. البديل probes تغطي liveness وreadiness الفعليين |
| سياسة إطلاق الموقع العام | لا يوجد مسار مكافئ | المسار عام في التطبيق مع TODO لتحديد السياسة. وثيقة API تؤجل حسم إتاحة التغطية | الإبقاء على سلوك الفرع مع حماية موزعة وفحص مدخلات | REQUIRES_REVIEW | قرار الإتاحة العامة الدائم وميزانية الحمل يُثبّتان مع أصحاب Geography قبل التفعيل التشغيلي |

### تفاصيل الجرد

- خدمات IAM المحفوظة هي `Auth0Service` و`JwtVerificationService` و`UsersService` و`PermissionsService` و`RolesService` و`AuditService` و`ContactService` و`CustomerService` و`IdempotencyService` و`MsgPlusService` و`OtpService` و`RedisService`. بقي `HttpRateLimiter` مزوداً أمنياً.
- خدمات الفريق المحفوظة هي `AddressesService` و`AreasService` و`CoverageService` و`DeliveryZonesService` و`GeographyAccessService` و`GovernoratesService` و`RoutingService` و`CatalogImagesService` و`PackagesService` و`ServiceComponentsService` و`ServicesService` و`CloudinaryStorageService` و`FilesService`. ملفات منطق العمل والفهارس الجغرافية مشتركة مع `develop` وفق المقارنة النصية. التعديلات في controllers وguards وتوصيف UUID للكيانات.
- متغيرات مشتركة هي `NODE_ENV` و`PORT` و`DB_HOST` و`DB_PORT` و`DB_USERNAME` و`DB_PASSWORD` و`DB_DATABASE` و`AUTH0_DOMAIN` و`AUTH0_AUDIENCE` و`AUTH0_ALLOWED_CLIENT_IDS` و`AUTH0_MANAGEMENT_CLIENT_ID` و`AUTH0_MANAGEMENT_CLIENT_SECRET` و`AUTH0_MANAGEMENT_AUDIENCE`.
- متغيرات IAM الإضافية هي `AUTH0_ACCESS_CLAIM_NAMESPACE` و`AUTH0_CUSTOMER_CLIENT_CONNECTIONS` و`AUTH0_CUSTOMER_CLIENT_IDS` و`AUTH0_CUSTOMER_CONNECTIONS` و`AUTH0_RECENT_AUTHENTICATION_ENABLED` و`AUTH0_STAFF_CLIENT_IDS` و`AUTH0_STAFF_CONNECTIONS` و`CORS_ALLOWED_ORIGINS` و`CORS_ALLOW_CREDENTIALS` و`GOOGLE_EMAIL_SYNC_ENABLED` و`SOCIAL_CONTACT_STEP_UP_ENABLED` و`HTTP_BODY_LIMIT_BYTES` و`HTTP_RATE_LIMIT_WINDOW_SECONDS` و`TRUSTED_PROXY_ADDRESSES` و`SWAGGER_ENABLED` و`REDIS_URL` و`MSGPLUS_API_KEY` و`MSGPLUS_BASE_URL` و`MSGPLUS_SENDER_NAME` و`MSGPLUS_TEMPLATE_ID` و`OTP_HMAC_SECRET`. متغيرات الفريق الأربعة هي `OSRM_BASE_URL` وثلاثية `CLOUDINARY_CLOUD_NAME` و`CLOUDINARY_API_KEY` و`CLOUDINARY_API_SECRET`.
- الاعتمادات المشتركة هي حزم NestJS الست، `auth0` و`class-transformer` و`class-validator` و`dotenv` و`jose` و`pg` و`reflect-metadata` و`rxjs` و`typeorm` و`zod`. أضاف IAM `helmet` و`ioredis`. أضاف الفريق `@turf/boolean-point-in-polygon` و`cloudinary` و`sharp` و`@types/geojson` ضمن dev. اختفت `os-tmpdir` التابعة للإصدار القديم من `tmp` بعد تطبيق override IAM.

## 4. تتبع الاختبارات

| المجموعة | المصدر | المكتشف | الناجح | الفاشل | المتجاوز |
|---|---|---:|---:|---:|---:|
| Unit | feature/auth | 387 | 387 | 0 | 0 |
| Integration | feature/auth | 26 | 26 | 0 | 0 |
| E2E | feature/auth | 72 | 72 | 0 | 0 |
| Unit بإعداد الفرع | develop | 570 | 569 | 1 | 0 |
| E2E بإعداد الفرع | develop | 13 | 12 | 1 | 0 |
| Unit | Merged Result | 656 | 656 | 0 | 0 |
| Integration | Merged Result | 40 | 40 | 0 | 0 |
| E2E | Merged Result | 79 | 79 | 0 | 0 |

- تبيّن أن 581 من 583 حالة من `develop` لها مقابل بالاسم ينجح في النتيجة، وتشمل 306 حالات معاد استعمالها ضمن IAM و275 حالة فريق مستقلة. انتقل اختبارا Hello World إلى بديل Health الوظيفي، ولهما تبرير الحذف أدناه.
- فشل Cloudinary في التشغيل الأصلي لـ`develop` بحالة `STACK_TRACE_ERROR`. نجحت 570/570 حالة Unit للفرع عند تفعيل decorator metadata في إعداد تشغيل مؤقت واستعمال 4 workers. بقي اختبار Hello World الأصلي يفشل في Vitest بخطأ تحميل مصدر TypeORM. أثبت التشغيل المترجم للفرع استجابة `GET /v1` بـ`Hello World!` قبل المقارنة.
- المقارنة بين assertions حدّدت تغييرات مقصودة في IAM. توسّعت مقارنة قائمة الجداول إلى كل جداول الدمج، وتوسّع اختبار Postman لتطبيع متغيرات معرفات المسارات الجديدة مع مقارنة المجموعات كاملة. عند مقارنة الاختبارات المشتركة القديمة من `develop` ظهرت ثلاثة فروق موروثة من IAM المعتمد. أضيف ربط التوكن إلى كائن JWT، واتسعت قراءة Auth0 لتشمل بيانات اتصال موثوقة، وانتقل استعلام صلاحيات دور إلى استدعاء مركّب. بقيت حالات الاختبار نفسها ناجحة.
- أربع حالات E2E أضيفت في مرحلة التدقيق. تتحقق من شكل إحداثيات الموقع قبل البحث، وحصتي IP والإجمالي، وإغلاق المسار عند تعطل Redis، وإغلاق كتابة Geography عند غياب التدقيق حتى مع إثبات MFA من مزوّد هوية اختباري. عُدّل توقع `200` على Admin Geography في اختبار الدمج السابق لأن شرط MFA الموثق يجعل الطلب نفسه مرفوضاً.
- تحقّق الجرد من اكتشاف كل ملفات `*.spec.ts` و`*.e2e-spec.ts` في نسخة العمل. فُعّلت قواعد الاختبار المعزولة، لذلك لم تُتخطّ أي حالة اعتماداً على إعداد قاعدة البيانات.

أدلة الحالات لكل ملف، بالاسم الكامل وتكراره وحالة التنفيذ، محفوظة في ملفات التدقيق المحلية المتجاهلة. مطابقة الاختبارات (`.tmp/post-merge-audit/test-crosswalk.json`, historical local output) · جرد المكونات (`.tmp/post-merge-audit/inventory.json`, historical local output)

## 5. قرار `POST /v1/locations/resolve`

أعاد تطبيق `48481b8` المترجم 200 لطلب بلا توكن. يحدد `LocationsController` هناك TODO لمواءمة سياسة الوصول. وتذكر مواصفة الفريق في قسم Customer أن إتاحة الكتالوج والتغطية تعتمد على قرار الإتاحة، وتحظر حجز الضيف. حافظ الدمج على إتاحة الاستعلام مع إبقاء حفظ العنوان مستقلاً ومحكوماً بـ`OWN`. ترجع الاستجابة معرّف منطقة ومحافظة واسميهما و`isCovered` من الحدود المرجعية وبيانات التغطية. يقرأ المسار GeoJSON وPostgreSQL دون استدعاء OSRM أو Cloudinary أو حفظ الدبوس. [مواصفة الفريق](../design-reference/Min_Ela_API_Specification_v1.md) · [منطق الحل](../../project/src/geography/services/areas.service.ts)

- الطلب JSON بإحداثيين رقميين محدودين. latitude من ‎-90 إلى 90 وlongitude من ‎-180 إلى 180 والدقة حتى ست منازل عشرية. تُرفض الحقول الزائدة والسلاسل النصية والأجسام الكبيرة. يُرجع التطابق 200، والتداخل 409، والخروج من المناطق المعروفة 422. تُرسل الاستجابة مع `Cache-Control: no-store`.
- تمر الطلبات عبر حصتي Redis قبل الفحص المكلف للمضلعات. النافذة الافتراضية 60 ثانية، والحصتان 30 لكل IP و600 إجمالاً. يعتمد IP على ضبط الوكيل الموثوق الموجود في IAM. يعيد الاستنفاد 429 و`Retry-After`، ويعيد تعطل حماية Redis 503 مع `RATE_LIMIT_SERVICE_UNAVAILABLE`. اختبر E2E الاستجابة الفعلية وأن عمليات البحث لم تبدأ بعد رفض الطلب.
- يظل تأكيد قرار الإتاحة العامة من الفريق واختبار الحمل خلف وكيل Staging مطلوبين قبل إطلاق المسار. الحد الحالي يحمي القراءة العامة المحافظة على سلوك المرجع ويمنع تجاوز الحماية عند تعطل Redis. [دليل التشغيل الهندسي](../design-reference/Backend_Engineering_Playbook.md)

## 6. قاعدة البيانات

- التهيئة النظيفة طبّقت 18 migration في PostgreSQL 18. بدأت ترقية IAM من 6 migrations وأكملت 12. بدأت ترقية `develop` من 16 وأكملت 2. بقيت بيانات حساب اختباري وعنوان عرض Catalog موجود من قبل الترقية، ونجحت إعادة تشغيل البذور دون مضاعفة الخدمات أو المكوّنات.
- تحقق سجل التهيئة من 154 صلاحية و192 منحة و14 محافظة و371 منطقة. قورن RBAC كاملاً بملفات التعريف المعتمدة، بما في ذلك أدوار المنح ونطاقاتها. شملت اختبارات القيود مفاتيح علاقات العملاء والعناوين والمخازن، وتفرّد الهوية، وقيود المخزن وtrigger حماية الهوية.
- قرأ `schema:log` من أداة TypeORM المترجمة القاعدة النظيفة والقاعدتين المُرقّاتين. النتيجة صفر استعلامات تغيير للمخطط في كل منها. اكتشاف الكيانات والمهاجرات من ملفات الإنتاج طابق القوائم المستخدمة في الاختبارات. لم تُعدّل migrations ولم يُستخدم أي اتصال بقاعدة فعلية.

## 7. توافق API والتغييرات المقصودة

| النطاق | المسارات والطرق | الأثر |
|---|---|---|
| Customer IAM وHealth | 16 عملية موجودة في مرجع IAM | نفس الطرق والمسارات وDTOs وOpenAPI و22 schema. أمثلة Postman الأصلية محفوظة بالكامل |
| قراءة Geography العامة | `GET /v1/governorates` و`GET /v1/governorates/{id}/areas` | عقدا الفرع كما هما. بيانات المحافظات المرجعية تشمل غير النشطة مع إخفاء حالة التفعيل، وهذا سلوك قائم في `develop` |
| حل الموقع | `POST /v1/locations/resolve` | نفس المسار والطريقة والمخطط وناتج العمل. أضيف 413 و429، واستجابة 503 تشمل فشل حماية Redis. على العملاء احترام `Retry-After` |
| عناوين العميل | `GET/POST /v1/addresses` و`GET/PATCH/DELETE /v1/addresses/{id}` | نفس DTOs والنجاحات وأخطاء ملكية السجل. يتحقق IAM من أهلية الاتصال والحساب و`OWN` قبل الخدمة |
| إدارة Geography | `GET /v1/admin/governorates`، `PATCH /v1/admin/governorates/{id}/status`، `GET /v1/admin/areas`، `PATCH /v1/admin/areas/delivery-zone`، `GET/POST /v1/admin/delivery-zones`، `PATCH /v1/admin/delivery-zones/{id}/status` | **Breaking access change مقصود.** 403 بلا MFA صالح، والكتابة 503 إذا توفرت MFA وبقي تدقيق Geography غائباً. الطرق والأجسام ومنطق الفريق محفوظة |
| Catalog العام | `GET /v1/services`، `GET /v1/services/{serviceId}`، `GET /v1/services/{serviceId}/packages`، `GET /v1/packages/{packageId}` | نتائج وDTOs `develop` محفوظة |
| إدارة Catalog | `GET /v1/admin/services` و`/v1/admin/service-components` و`/v1/admin/packages`، و`PATCH` لكل مورد بمعرّفه | عقود الفريق مع إبقاء قيد MFA والتدقيق وإضافة تحقق Staff و`ALL` مركزياً |
| إدارة Files | `POST /v1/admin/files/uploads` و`POST /v1/admin/files/{fileId}/finalize` و`GET/DELETE /v1/admin/files/{fileId}` | نفس multipart وDTOs وحالات النجاح، مع تحقق Staff و`ALL` مركزياً وقيد MFA والتدقيق |
| Hello World | `GET /v1` في إقلاع `develop`، و`GET /` في اختبار Nest القديم قبل تفعيل versioning | **إزالة عقد تجريبي مقصودة.** يظهر 404؛ يستخدم العميل `GET /v1/health/live` أو `GET /v1/health/ready` حسب الغرض |

تطابقت 20 عملية من `develop` حرفياً في مقارنة OpenAPI. احتفظت تسع عمليات إضافية بالطرق والمسارات وكل مخططاتها، مع تعديلات توثيق ردود MFA والتدقيق وحماية الموقع وحالة منح تعديل المكوّن، واختفى Hello World. تطابقت مخططات `develop` الـ29 كلها. يغطي Postman كل الطرق والمسارات الـ45 في 46 طلباً. أخطاء الأهلية والحساب والنطاق تُرد عبر IAM بـ403 `FORBIDDEN`، وقد يسبق ذلك رموز رفض Team القديمة. تُعرَض تفاصيل آمنة عبر `error.code` ويُعمّم الخادم أخطاء 5xx الداخلية. [OpenAPI](../../openapi.json) · [Postman](../../postman_collection.json) · [أكواد الأخطاء](../../API_ERROR_CODES.md)

## 8. الملفات المحذوفة والمنقولة

| الملف من develop | البديل والسبب |
|---|---|
| `src/app.service.ts` | كان يرجع النص التجريبي. تولّى `AppController` في IAM فحصَي Health الفعليين |
| `src/app.controller.spec.ts` | `test/unit/app.controller.spec.ts` لاختبارات Health |
| `test/app.e2e-spec.ts` | `test/e2e/app.e2e-spec.ts` للتحقق من Health وتهيئة HTTP وسياسات النفاذ |
| `src/config/env.validation.spec.ts` | نُقلت الحالات الأربع إلى `test/unit/config/env.validation.spec.ts`، بما فيها قبول إعداد Cloudinary الفارغ |

نُقلت أيضاً عشرة ملفات اختبار IAM قديمة من `src/` إلى `test/unit/` مع إبقاء الحالات المطابقة، ونُقلت تشخيصات Auth0 وJWT إلى `test/smoke/`. لا ملفات محذوفة مقارنة بـ`feature/auth`. لم تُحذف وحدة أو صلاحية أو كيان أو علاقة أو migration أو seeder معتمد. ملفات التدقيق المعدّلة تشمل guard جديد لـGeography، وControllers الإدارية وLocations، وHttpRateLimiter، وحالات E2E وعقدي الواجهة ووثائق الوصول.

## 9. Quality gates والمخاطر التشغيلية

| البوابة | النتيجة |
|---|---|
| Git working-tree diff وعلامات التعارض | نجح `git diff HEAD --check`، وفحص النصوص دون علامات تعارض. تبقى قيود index السبعة الأصلية بانتظار الـStaging اليدوي |
| TypeScript وBuild وSmoke Build وLint | نجحت الأوامر. Lint أعاد 43 تحذيراً وصفر أخطاء. تحقّق فحص الاستيرادات المحلية الثابتة من 177 ملف مصدر بلا مسار مفقود أو دورة |
| Unit وIntegration وE2E | 775/775 ناجحة، 0 failed، 0 skipped و0 todo |
| Database schema | تهيئة نظيفة وترقيتان وبذور وقيود وSchema drift بقيمة صفر |
| عقود API وRBAC | 16/16 من IAM مطابقة، و29/29 مسار عمل للفريق موجودة. تغييرات التفويض المقصودة موثقة |
| السياسات الأمنية | عولج غياب حصة الموقع وغياب Admin MFA على Geography. بقيت سياسات JWT وStaff و`OWN` و`ALL` والرفض الافتراضي واختبارات ملكية العناوين وMFA والتدقيق فعّالة |
| أسرار مرشحة للرفع | فحص نمطي لـ259 ملفاً نصياً مرشحاً. المخرجات الأربع المطابقة كانت fixtures اختبارية، وصفر نتائج بقيت دون تفسير. `.env` وملفات التدقيق المحلية مستبعدة بقواعد Git |

قبل التشغيل العام، يلزم تأكيد سياسة إتاحة التغطية مع الفريق واختبار حمل حل الدبوس خلف الوكيل، مع مراقبة Redis وحصة IP المشتركة خلف NAT. أُجريت بوابات الجودة محلياً. لم تُشغّل GitHub Actions أو تُختبر خدمات Auth0 وMsgPlus وOSRM وCloudinary الحية في هذا التدقيق. تبقى تهيئة Staff وإثبات Admin MFA والتدقيق الذري شرطاً لتفعيل الإدارة، وتبقى صلاحية تعديل مكوّنات Catalog مؤجلة. هذه القيود مطبقة في التنفيذ الحالي. بقيت تحذيرات Lint وتحذير إهمال pg للاستعلامات المتزامنة بنطاق الصيانة.

أُجري التدقيق بأوامر Git للقراءة فقط. بقي الـStaging وMerge Commit وPush للمستخدم.
