# Min-Ila — تسليم فلو الزبون للخدمات الأربع

هذا الملف مخصص لفريق الفرونت والباك لربط سيناريو الـ MVP على قاعدة بيانات تطوير محلية معزولة. لا تعتمد هذه النسخة على تنفيذ عمليات المستودع والمحاسبة الميدانية الفعلية. لا تعرض إيصالات قبض أو رد ضمان أو نتائج تخصيص صناديق لم ينفذها النظام.

## 1. الملفات

- [openapi.json](openapi.json): عقد OpenAPI مولّد من تركيب Nest الحقيقي عند تفعيل `DEMO_CUSTOMER_FLOW`، مقتصر على واجهات الزبون والصحة والكتالوج والجغرافيا. يمكن استيراده إلى Swagger Editor أو Postman.
- [postman_collection.json](postman_collection.json): نفس المسارات مع أمثلة مستقلة للخدمات الأربع. استخدم قيم البيئة المحلية ولا تشغّل جميع أوامر الكتابة دفعة واحدة.
- [FRONTEND_ORDERS_HANDOFF.md](../../../FRONTEND_ORDERS_HANDOFF.md): حقول الطلبات والعروض والأخطاء وإدارة النسخة.

ملفات OpenAPI وSwagger وPostman الأصلية في جذر المشروع وعقود الأدمن في batch-03 تبقى كما هي. ملف العقود الخاص بالزبون لا يفتح صلاحيات الأدمن أو يعدّل الـ Auth0.

## 2. إعداد الباك لدى الفرونت (Windows CMD)

بعد تنزيل الفرع المتفق عليه وتهيئة PostgreSQL وRedis وAuth0 حسب [README](../../../README.md) و[AUTH_FLOW](../../../AUTH_FLOW.md)، تحقّق من إصدار Node باستعمال `node -v` (المشروع يطلب Node 24). إذا لم يوجد ملف `.env` أنشئه من `.env.example` ثم املأ قيم البيئة الخاصة بك. لا تستبدل ملفاً موجوداً ولا تشارك أسرار Auth0 أو OTP أو DB.

داخل `.env` المحلي:

```dotenv
NODE_ENV=development
DEMO_CUSTOMER_FLOW=true
SWAGGER_ENABLED=true
DB_DATABASE=min_ela
OSRM_BASE_URL=http://127.0.0.1:5000
```

استخدم اسم قاعدة بيانات التطوير الفعلي، وعنونة OSRM الحقيقية. إذا كان OSRM يعمل على جهاز مطور آخر، استعمل عنوانه المسموح ضمن الشبكة والـ port الصحيح؛ 127.0.0.1 يشير إلى **جهازك أنت**. ليس مطلوباً تثبيت Docker على كل أجهزة الفريق. Redis وPostgreSQL يجب أن يكونا قابلين للوصول أيضاً. عدّل CORS للأصل الفعلي للفرونت عند الحاجة.

افصل أي عملية باك تعمل على القاعدة المحلية قبل إعدادها. من جذر المشروع:

```cmd
npm ci --no-audit --no-fund
npm run migration:show
npm run migration:run
npm run build
node dist/database/seeds/seed.js
node dist/database/seeds/pricing-development.run.js min_ela
node dist/database/seeds/pricing-development.run.js min_ela --apply
npm run start:dev
```

استبدل `min_ela` باسم القاعدة في الأمرين إن لزم. أمر pricing الأول قراءة فقط للمعاينة؛ الثاني يضيف الـ fixtures الناقصة ويحافظ على التعرفات الموجودة. لا تعِد بناء القاعدة أو تحذف بياناتها. migrations تحمل RBAC والمراجع الجغرافية؛ الـ seed العام يهيئ الخدمات والمكونات والباقات ثم pricing seed يهيئ التعرفات والضريبة التوضيحية. لا توجد migration إضافية من مهام فلو الزبون T01–T10.

**تنبيه:** الخدمات والباقات المنشأة حديثاً في seed الكتالوج تكون غير نشطة. تغطية العنوان تتطلب محافظة نشطة ومنطقة مرتبطة بمنطقة تسليم خادمة (serviceable). لذلك تحتاج قاعدة الاختبار إلى كتالوج نشط وتغطية معدّة مسبقاً عبر المسارات الإدارية المخولة أو قاعدة التطوير التي جهزها الفريق؛ لا يكفي تشغيل seed وحده، ولا نغيّر الحماية أو نجعل كل المناطق مخدومة. لا تستخدم بيانات عملاء حقيقية.

تحقق قبل الربط:

- `GET /v1/health/ready` يجب أن يعطي 200 (PostgreSQL وRedis).
- `GET /v1/services` يعيد الخدمات الأربع النشطة، و `GET /v1/services/{serviceId}/packages` يعيد الباقات الفعلية للنقل الشامل.
- `GET /v1/governorates` ثم `GET /v1/governorates/{id}/areas`، وتحقق من إتاحة المنطقة.
- اختبر Auth0 بزبون CUSTOMER مفعّل، ثم استعمل Access Token للـ API. لا تستخدم ID token.
- للتحقق من الاتصال بـ OSRM (استبدل host وport إذا كان على جهاز آخر):
  `powershell -NoProfile -Command "Test-NetConnection 127.0.0.1 -Port 5000"`
  يجب أن يكون TcpTestSucceeded=True، ثم اختبر الطريق فعلياً بحسب [دليل OSRM](../../osrm-setup.md)؛ اختبار المنفذ وحده ليس إثبات صحة المسار.
- افتح `http://localhost:3000/docs` وتأكد من ظهور CUS-019 وCUS-022 وCUS-023 وCUS-024.

## 3. مسار الزبون المشترك

1. تسجيل الدخول ثم اختيار الخدمة من GET services، لا IDs ثابتة.
2. البحث عن مسودة الزبون: GET orders?serviceId=...&status=DRAFT. استرجع أو أنشئ مسودة صراحة. POST orders يعيد `{created,order}`؛ خزّن order.id وorder.version.
3. العناوين: GET/POST addresses (عند الحاجة)، ثم IDs لعناوين مملوكة للزبون. اختر المنطقة التي يدعمها النظام؛ الطابق ونوع المصعد تأتي من بيانات العنوان المحفوظ.
4. GET availability/windows مع serviceId, areaId (سلسلة رقمية), date (YYYY-MM-DD), phase. اختر من الاستجابة، ثم احفظ `{startAt,endAt}` داخل windows باستخدام PATCH order.
5. PATCH order لإكمال الخطوات. أرسل expectedVersion الأحدث فقط مع الحقول التي تغيرت، وIdempotency-Key جديد لكل أمر منطقي. استخدم نفس المفتاح لنفس إعادة المحاولة فقط. الاستجابة تعطينا `order.version`. اقرأ `requirements.validation` واعرض أسباب الحقول الناقصة والحاجبة.
6. اطلب عرض السعر عبر POST orders/{orderId}/quotes مع expectedVersion وIdempotency-Key (معاينة الأثاث لها مسار مختلف أدناه).
7. GET order details لأحدث version وGET quote أو quote history. لا تعتمد على سعر محسوب في الفرونت. اعرض القيم النصية المالية كما أعادها الباك.
8. اعرض زر قبول فقط إذا كان العرض FINAL وACTIVE وصلاحيته لم تنتهِ وallowedActions تحتوي ACCEPT. بعد موافقة الزبون الصريحة أرسل POST orders/{orderId}/quotes/{quoteId}/accept (expectedVersion, requestHash من العرض, consent=true) مع Idempotency-Key. عند النجاح تتغير الحالة إلى CONFIRMED.
9. تتبّع الطلب عبر GET orders/{orderId} وGET orders/{orderId}/timeline. تحديث القراءة كل 3–5 ثوانٍ في شاشة التتبع؛ اعرض الحالة التي أعادها الباك، لا تغيّرها محلياً.

جميع المسارات لها بادئة `/v1`. تفاصيل الـ schema وأكواد الحالات في OpenAPI المرفق. Quote rejection لا يلغي الطلب. لا توجد واجهة للزبون لتعيين حالة الطلب مباشرة.

## 4. الحقول والمراحل حسب الخدمة

| الخدمة (slug) | المدخلات الخاصة | نوافذ الوقت | طلب السعر |
| --- | --- | --- | --- |
| furniture-moving | originAddressId, destinationAddressId, inspectionRequested=false | moving | CUS-016 |
| furniture-moving (معاينة) | نفس العناوين وinspectionRequested=true | moving | CUS-024 ثم انتظار العرض |
| box-rental | boxDeliveryAddressId, boxReturnAddressId, boxQuantity | boxDelivery ثم boxReturn | CUS-016 |
| box-rental-moving | originAddressId, destinationAddressId, boxQuantity (PACKING اختيارياً إذا مدعوم) | boxDelivery ثم moving ثم boxReturn | CUS-016 |
| full-moving | packageId ثابت، originAddressId, destinationAddressId, propertyDetails.roomsCount أو areaM2؛ extras التي يسمح بها الكتالوج فقط | moving، وإذا الباقة تشمل صناديق delivery وreturn أيضاً | CUS-016 |

ضع العناوين داخل `addresses`، النوافذ داخل `windows`. لا ترسل tripCount أو السعر أو بيانات تخصيص المخزون. في Full Moving تعتمد كمية الصناديق والنقلات والمكونات المضمنة على الباقة وليس أرقاماً يحددها الزبون؛ لا تعِد احتساب رسوم الخدمات المضمنة. إذا اختيرت الباقة سابقاً فلا تستبدلها داخل المسودة. عند اختيار غرف فقط لا حاجة لإرسال areaM2. اختر أوقات مستقبلية غير متداخلة ولا تستخدم مواعيد الأمثلة القديمة.

**حاسبة الصناديق:** CUS-022 للخدمتين الصندوقيتين فقط: serviceId رقمي، propertyType HOME أو OFFICE، roomsCount 1–200، density low/medium/high. تقدير الكمية اختياري ويمكن تعديلها، لا مساحة عقار. لحفظ تقدير اختياري مع الكمية أرسل boxCalculator داخل PATCH وفيه propertyType وroomsCount وdensity فقط، إضافة إلى boxQuantity الذي اختاره الزبون.

**معاينة الأثاث:** بعد حفظ choice=true، POST orders/{orderId}/assessment-request مع expectedVersion وpreferredWindow اختياري. اقرأ AWAITING_INSPECTION ولا تطلب عرضاً ثانياً؛ ينتج العامل المحلي تقرير النقلات والعرض النهائي بشكل غير متزامن (حد أدنى 10 ثوانٍ، وقد يتأخر عند فشل أحد الاعتماديات). عندما تصبح الحالة AWAITING_APPROVAL اقرأ سجل العروض ثم القبول. لا تنشئ تقرير معاينة أو تزعم موافقة موظف من الفرونت.

**التخزين الاختياري:** `temporaryStorage: {requested:true,storageStartDate:"YYYY-MM-DD",storageEndDate:"YYYY-MM-DD"}`. نهاية الفترة غير مشمولة؛ الباك يحسب الأيام والسعر. في هذه البيئة فقط التعرفة التوضيحية 200 SYP/يوم وتدخل في المجموع الخاضع للضريبة. لا ترسل storageDays.

**استعادة طلب انتهى موعده (ORD-01):** إذا كان الطلب AWAITING_APPROVAL وفات موعده قبل القبول فإن القبول يفشل (422 `WINDOW_IN_PAST` أو 409). أرسل `POST orders/{orderId}/recover-for-rescheduling` مع `expectedVersion` ومفتاح `Idempotency-Key` جديد. يعود الطلب نفسه إلى DRAFT بنسخة جديدة وتُمسح المواعيد؛ العرض القديم يصبح SUPERSEDED أو EXPIRED ويبقى في السجل. اختر مواعيد جديدة عبر PATCH ثم اطلب عرضاً جديداً. الأخطاء: `ORDER_APPOINTMENT_NOT_EXPIRED` و`ORDER_RECOVERY_NOT_ELIGIBLE` و`ORDER_RECOVERY_DRAFT_EXISTS` و`ORDER_RECOVERY_CONFLICT`.

## 5. عرض كشف السعر

اعرض خطوط `lines` والقيم `subtotal` و`surchargeTotal` و`discountTotal` و`taxTotal` و`serviceTotal` و`depositTotal` و`grandTotal` و`currencyCode` من QuoteView. خدمة النقل وحدها لا تتضمن ضمان صناديق؛ الضمان قابل للرد منفصل عن قيمة الخدمة والضريبة. الضريبة التوضيحية المضافة عند seed هي 5% إذا لم توجد تعرفة فعالة مسبقاً؛ اعرض القيمة الفعلية التي حسبت في الباك. لا تفترض أن الضمان مدفوع أو أن القبول إيصال مالي. لا تخترع أرقاماً في UI.

## 6. التتبع حتى الإغلاق

مسار النقل بدون صناديق:
`CONFIRMED → SCHEDULED → IN_PROGRESS → COMPLETED → CLOSED`.

مسارات الصناديق والباقات التي تتضمن صناديق:
`CONFIRMED → SCHEDULED → IN_PROGRESS → RETURN_INSPECTION → COMPLETED → CLOSED`.

في البيئة المعزولة ترصد الخلفية كل مرحلة بفاصل لا يقل عن 15 ثانية (التخزين يضيف 15 ثانية قبل COMPLETED). أعرض timeline والحالات وmilestones؛ استمر في polling بعد COMPLETED حتى CLOSED أو CANCELLED. المواعيد المحفوظة تبقى كما هي، والتتبع المضغوط لا يغيّرها. الطلبات القديمة التي لم تحصل على سجل التنفيذ أو كانت مكتملة قبل T09 لا يتم تبنيها آلياً. CLOSED هنا ليس إثبات تسوية تشغيلية أو مالية حقيقية. حالات العرض الأساسية لا تتغير، ولا يلزم endpoint جديد لتقييم أو إغلاق طلب الزبون.

## 7. الأخطاء الأكثر أهمية

- 401: تحقق من Access Token، 403: تحقق من حساب CUSTOMER وصلاحياته؛ لا تتجاوز الحماية.
- 404 على acceptance/assessment/calculator/availability: تحقق من تشغيل الفرع المقصود وDEMO_CUSTOMER_FLOW=true ثم restart.
- 409: اقرأ أحدث الطلب والعرض؛ لا تكرر command بتغيير version مع المفتاح نفسه. عند BOOKING_WINDOW_UNAVAILABLE تحقق من موعد المستقبل.
- QUOTE_REQUEST_CHANGED أو QUOTE_PRICE_CHANGED: لا تقبل العرض القديم؛ اقرأ أحدث البيانات واتبع إعادة إصدار العرض حسب الحالة.
- 422: اعرض error.code وdetails؛ راجع readiness، التغطية، المدخلات، التعرفات.
- 503: تحقق من Redis وAuth0 عند المصادقة، ومن OSRM والتعرفات وإعدادات السياسة حسب error.code وX-Request-Id. لا تتجاهل الخطأ ولا تضع مبلغاً وهمياً كـ fallback في الفرونت.

## 8. ما بقي خارج نطاق هذه الحزمة

QR الحقيقي للصندوق، حجز وتخصيص المخزون الفعلي، أسماء محتوياته وإرجاعه الحقيقي: M14–M16؛ الربط معه لاحقاً. وظائف الفوترة والقبض والرد والتقييم التشغيلي الفعلي OPS-031 تحتاج الوحدات المسؤولة. ما في API تقييم نجوم معتمد في العقد الحالي. لا تعرض أزرار إلغاء أو تعديل الطلب بعد التأكيد أو استدعاءات غير موجودة. واجهات تغييرات الاتصال الاختيارية تبقى خاضعة لميزات Auth0 الحالية؛ فلو الطلب لا يتطلب تغيير البريد أو رقم الهاتف بعد اكتمال الحساب.

## 9. التحقق والتحديث

العقد المرفق مولَّد من التطبيق الحقيقي بتركيب اختباري دون اتصالات PostgreSQL أو Redis أو Auth0. اختبار العقد يضمن عدم حذف Customer routes من العقد الافتراضي، ظهور المسارات الأربعة الجديدة، عدم وجود مراجع DTO مفقودة، تغطية Postman للمسارات وعدم تصدير مفاتيح خاصة. لا يعادل اختباراً يدوياً كاملاً مع بنية محلية حقيقية؛ نفّذ الفلو لكل خدمة بحساب اختبار قبل العرض.

```cmd
npx tsc --noEmit --incremental false
npm test -- test/unit/customer-demo test/unit/admin/admin-contract.spec.ts
npm run build
```

لإعادة توليد هذه الملفات فقط من Windows CMD (دون تغيير ملفات root):

```cmd
set CUSTOMER_DEMO_CONTRACT_WRITE=1
npm test -- test/unit/customer-demo/customer-contract.spec.ts
set CUSTOMER_DEMO_CONTRACT_WRITE=
```
## Combined local contract

The combined target adds the four Customer Demo operations to the 107-operation controlled Staff composition. Use it when testing both features together in a controlled environment. The customer-only artifacts are the smaller handoff for the four service journeys. [Combined OpenAPI](openapi.target.json) · [Combined Postman](postman.target.json)
