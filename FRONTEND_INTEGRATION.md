# Min-Ela Frontend Integration

> Compatibility entry point referenced by the saved Postman collections. The older operation counts and feature descriptions below describe the earlier handoff. Use the [current OpenAPI](openapi.json), [Customer Demo guide](docs/frontend/customer-demo/README.md), [Orders and Quotes handoff](docs/frontend/FRONTEND_ORDERS_HANDOFF.md), and [Staff handoff](docs/frontend/batch-03/FRONTEND_INTEGRATION.md) for current behavior.

The Batch 03 handoff provides the current Staff and Admin guidance, full target inventory and Postman environment. The original repository handoff is archived with its OpenAPI and Postman snapshots. The guidance below covers Customer and public routes. [Batch 03 handoff](docs/frontend/batch-03/FRONTEND_INTEGRATION.md) · [Original repository handoff](docs/frontend/batch-03/baseline/FRONTEND_INTEGRATION.md)

يعرض التطبيق بالإعدادات الافتراضية **64 عملية HTTP**، منها 30 مساراً إدارياً يخضع لقيود الإصدار. يصف عقد Batch 03 المستهدف 101 عملية، منها 51 إدارية. شغّل الخادم محلياً على `http://localhost:3000` أو استخدم أصل API المخصّص لبيئة الاختبار. تبدأ مسارات التطبيق بـ`/v1`. [الإعداد والتشغيل](README.md#local-setup) · [دليل Auth0 وتدفقات الحساب](AUTH_FLOW.md)

## استخدام العقد

- راجع `/docs` أثناء التطوير أو استخدم [openapi.json](openapi.json) المصدّر من `/docs-json`. مخطط OpenAPI يحدد أجسام الطلب والاستجابة والأنواع. يولّد الاختبار العقد من Nest ويقارنه بالملف.
- تتضمن مجموعة Postman الافتراضية 65 طلباً تغطي العمليات الـ64، مع مثالين لمزامنة البريد. اضبط `baseUrl` دون `/v1` واحفظ `accessToken` للعميل والقيم المؤقتة محلياً في بيئة خاصة. تتضمن مجموعة Batch 03 المستهدفة 102 طلباً. [مجموعة Postman الافتراضية](postman_collection.json) · [المجموعة المستهدفة](docs/frontend/batch-03/postman_collection.json)
- استخدم `Authorization: Bearer <API_ACCESS_TOKEN>` لعمليات العملاء المحمية. تتطلب عمليات Staff والإدارة جلسة Staff عبر HTTPS، مع `Origin` و`X-CSRF-Token` للطلبات غير الآمنة. استخدم `Content-Type: application/json` عند إرسال جسم JSON. أرسل `Idempotency-Key` عند provisioning وتأكيد تغيير الهاتف وتأكيد بريد Google. [عقد Staff والإدارة](docs/frontend/batch-03/FRONTEND_INTEGRATION.md)
- يحمل الرد `X-Request-Id` للتشخيص و`Cache-Control: no-store`. يرد `Retry-After` بالثواني مع حد HTTP عند إرساله من الخادم. اضبط أصل SPA ضمن CORS، واقرأ الرأسين المكشوفين للمتصفح. [أكواد الأخطاء](API_ERROR_CODES.md)

## Orders — مسودات الزبون

تتوفر ست عمليات لإنشاء المسودة واسترجاعها وحفظها وحذفها وإعادة البدء. يتطلب كل أمر كتابة مفتاح Idempotency-Key وتستخدم التعديلات أحدث expectedVersion. راجع [عقد Orders للفرونت](docs/frontend/FRONTEND_ORDERS_HANDOFF.md). لا تتوفر عملية الإرسال النهائي أو التسعير ضمن هذه المرحلة.

Pricing requires the browser-issued `__Host-staff_session` cookie on the configured Staff portal origin. Complete Staff sign-in and TOTP, then send the cookie on all five operations. Create, replace and retire also require the portal `Origin`, the session's `X-CSRF-Token` and an `Idempotency-Key`. Each operation requires its exact Admin `ALL` grant. The Pricing production gate stays closed. Customer Orders and Quotes require Customer bearer authentication. The order quote request is public API for eligible customer orders. Production issuance requires an approved Finance policy. [Orders and Quotes handoff](docs/frontend/FRONTEND_ORDERS_HANDOFF.md)

## Geography وCatalog وFiles

| المسارات                                                                                                                    | الإتاحة                                                                                                                                                                                                                                        |
| --------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /v1/governorates` و`GET /v1/governorates/{id}/areas`                                                                   | عامة. استخدم المعرّف الرقمي للمحافظة ومعرّف المنطقة النصي.                                                                                                                                                                                       |
| `POST /v1/locations/resolve`                                                                                                | عام. أرسل `latitude` و`longitude` كرقمين حتى ست منازل عشرية. يعيد المنطقة والمحافظة و`isCovered` استناداً إلى الحدود المحلية، من دون حفظ عنوان. الحد الافتراضي لكل دقيقة 30 طلباً لكل IP و600 إجمالاً. يعيد `429` مع `Retry-After` عند بلوغ الحد. |
| `/v1/addresses` و`/v1/addresses/{id}`                                                                                       | حساب عميل نشط من تطبيق واتصال مؤهلين، وصلاحية `addresses.*` بالنطاق `OWN`. تُستخدم UUID للعناوين ويعيد طلب عنوان عميل آخر `404`.                                                                                                                |
| `GET /v1/services` و`GET /v1/services/{serviceId}` و`GET /v1/services/{serviceId}/packages` و`GET /v1/packages/{packageId}` | عامة. تعرض الخدمات والباقات النشطة بمعرّفات رقمية. تحتاج قاعدة جديدة إلى بيانات Catalog ونشر السجلات المعتمدة قبل ظهورها.                                                                                                                       |
| `/v1/admin/governorates` و`/v1/admin/areas` و`/v1/admin/delivery-zones`                                                     | تخضع لبوابة الإصدار R4. يتطلب الوصول جلسة Staff صالحة لحساب `ADMIN` نشطاً وصلاحية `ALL` المطابقة للعملية. تُحفظ تغييرات الكتابة وسجلات التدقيق معاً.                                                                                              |
| `/v1/admin/services` و`/v1/admin/service-components` و`/v1/admin/packages` و`/v1/admin/files` ومساراتها الفرعية             | تخضع عمليات Catalog لبوابة R5 وعمليات Files لبوابة R6. يحدد العقد المستهدف صلاحية `ALL` لكل عملية، بما فيها تعديل مكوّنات الخدمات.                                                                                                              |

تحدد وثيقة OpenAPI طرق HTTP ومعرّفات المسارات وأجسام الطلب والاستجابة. مثال رفع الصورة يستخدم `multipart/form-data` مع الحقول `file` و`purpose` و`mimeType` و`sizeBytes`، ويدعم `checksum` اختيارياً. [OpenAPI](openapi.json) · [أكواد الأخطاء](API_ERROR_CODES.md)

## العمليات الفعلية

يعرض الجدول التالي عمليات Customer IAM والصحة.

جميع الأمثلة لقيم اختبار. الردود ذات الحالة 4xx أو 5xx لها شكل الخطأ الموحّد. يشمل عمود الأخطاء الحالات الموثقة لكل عملية في Swagger. يظهر `503` لأسباب متعددة، ويحدد `error.code` الإجراء المناسب.

| العملية                                | الأهلية والمنحة                                                   | الطلب                                                                                  | النجاح                                                     | حالات الخطأ                                 |
| -------------------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------- |
| `GET /v1/health/live`                  | عام                                                               | بلا جسم                                                                                | `200 {"status":"ok"}`                                      | 500                                         |
| `GET /v1/health/ready`                 | عام                                                               | بلا جسم                                                                                | `200 {"status":"ok"}`                                      | 500، 503                                    |
| `POST /v1/auth/registration-status`    | هوية Auth0 وتطبيق واتصال عميل مؤهلة                               | `{}` أو `{"phone":"0900000001"}`                                                       | `200 {"status":"PHONE_VERIFICATION_REQUIRED"}`             | 400، 401، 403، 413، 429، 500، 502، 503      |
| `POST /v1/auth/phone/send-otp`         | هوية عميل مؤهلة، بريد موثق، والتسجيل قابل للمتابعة                | `{"phone":"0900000001"}`                                                               | `200 OtpSendView`                                          | 400، 401، 403، 409، 413، 429، 500، 502، 503 |
| `POST /v1/auth/phone/verify-otp`       | أهلية التسجيل نفسها                                               | `{"phone":"0900000001","code":"012345"}`                                               | `200 {"status":"verified"}`                                | 400، 401، 403، 409، 413، 429، 500، 502، 503 |
| `POST /v1/auth/provision`              | هوية عميل مؤهلة وبريد وهاتف موثقان                                | `{"firstName":"Samir","lastName":"Haddad","phone":"0900000001"}` مع `Idempotency-Key`  | `201 MeView`                                               | 400، 401، 403، 409، 413، 429، 500، 502، 503 |
| `GET /v1/me`                           | حساب نشط و`account.read` بنطاق `OWN`                              | بلا جسم                                                                                | `200 MeView`                                               | 401، 403، 500، 503                          |
| `PATCH /v1/me`                         | حساب نشط و`account.update` بنطاق `OWN`                            | `{"firstName":"Samer"}`. يقبل `firstName` و`lastName` اختياريين                        | `200 MeView`                                               | 400، 401، 403، 413، 500، 503                |
| `GET /v1/me/permissions`               | حساب نشط و`account.permissions.read` بنطاق `OWN`                  | بلا جسم                                                                                | `200 [{"permissionCode":"account.read","scope":"OWN"}, …]` | 401، 403، 500، 503                          |
| `POST /v1/me/contacts/sync`            | `account.contacts.sync` بنطاق `OWN`. كتابة البريد حسب مسار الحساب | `{}`، أو `{"operationId":"<uuid>","code":"012345"}` مع `Idempotency-Key` لتأكيد Google | `200 {"status":"unchanged"}` أو `{"status":"updated"}`     | 400، 401، 403، 409، 413، 429، 500، 502، 503 |
| `POST /v1/me/contacts/email/send-otp`  | `account.contacts.sync` بنطاق `OWN` وGoogle Email Sync مفعّل       | `{}` أو `{"operationId":"<uuid>"}` لإعادة الإرسال                                      | `200 {operationId, ...OtpSendView}`                        | 400، 401، 403، 409، 413، 429، 500، 502، 503 |
| `POST /v1/me/phone/current/send-otp`   | `account.contacts.sync` بنطاق `OWN` وأهلية تغيير الهاتف           | `{"newPhone":"0900000002"}` مع `operationId` اختياري لإعادة الإرسال لنفس الرقم         | `200 {operationId, ...OtpSendView}`                        | 400، 401، 403، 409، 413، 429، 500، 502، 503 |
| `POST /v1/me/phone/current/verify-otp` | أهلية تغيير الهاتف نفسها                                          | `{"operationId":"<uuid>","code":"012345"}`                                             | `200 {"status":"verified"}`                                | 400، 401، 403، 409، 413، 429، 500، 502، 503 |
| `POST /v1/me/phone/send-otp`           | أهلية تغيير الهاتف وإثبات الهاتف الحالي                           | `{"operationId":"<uuid>"}`                                                             | `200 OtpSendView`                                          | 400، 401، 403، 409، 413، 429، 500، 502، 503 |
| `POST /v1/me/phone/verify-otp`         | أهلية تغيير الهاتف نفسها                                          | `{"operationId":"<uuid>","code":"012345"}`                                             | `200 {"status":"verified"}`                                | 400، 401، 403، 409، 413، 429، 500، 502، 503 |
| `POST /v1/me/phone/change`             | أهلية تغيير الهاتف وإثباتا الهاتف الحالي والجديد                  | `{"operationId":"<uuid>"}` مع `Idempotency-Key`                                        | `200 {"status":"updated"}`                                 | 400، 401، 403، 409، 413، 429، 500، 502، 503 |

### أمثلة الاستجابة

`MeView` هو حساب Min-Ela المحلي. اقرأه بعد provisioning وبعد تعديل الاسم والهاتف والبريد. تُقص أطراف الأسماء وتُطبّع إلى NFC، ويُقبل طول 1 إلى 100 بعد التطبيع. تعديل الملف يقبل الاسمين فقط.

```json
{
  "id": "a53cdbf8-4423-438f-89bb-578467573bd0",
  "firstName": "Samir",
  "lastName": "Haddad",
  "email": "customer@example.invalid",
  "phone": "+963900000001",
  "role": { "id": 2, "code": "CUSTOMER", "name": "Customer" },
  "status": "ACTIVE"
}
```

`OtpSendView` يعيد `sent` مع وقت انتهاء التحدي ومدة إعادة الإرسال، أو `{"status":"already_verified"}` عند وجود إثبات صالح. يحتفظ رد بدء عملية الاتصال بـ`operationId` في الحالتين. أرسل الرمز كسلسلة من ستة أرقام ASCII كي يبقى الصفر الأول. يُرجع الخادم أرقام الهاتف بصيغة `+9639XXXXXXXX`.

```json
{
  "status": "sent",
  "expiresAt": "2030-01-01T10:05:00.000Z",
  "resendAfterSeconds": 60
}
```

استجابة الصلاحيات قائمة منح الدور المحلي الحالي مثل `{"permissionCode":"account.update","scope":"OWN"}`. استخدمها لعرض الأزرار. يقرر الخادم السماح في كل طلب. استخدم `role.code` عند الحاجة إلى النوع، فالقيم الرقمية في المثال توضيحية.

<a id="identifiers-and-retries"></a>

## المعرّفات وإعادة المحاولة

- `operationId` هو UUID v4 يصدره الخادم. احفظه طوال عملية الاتصال مع التوكن نفسه. عند تغيير التوكن أو البيانات المستهدفة، أو عند `CONTACT_OPERATION_STALE`، ابدأ إرسالاً جديداً. لا تخلط معرّف تغيير الهاتف ومعرّف البريد. التسجيل يستخدم الهوية ورقم الهاتف المطبّع ولا يصدر `operationId`.
- `Idempotency-Key` يولّده العميل مرة لكل محاولة تأكيد، مثل `crypto.randomUUID()`. يقبل 1 إلى 200 حرف من `A–Z a–z 0–9 . _ ~ -`. أعد المفتاح والطلب نفسيهما عند انقطاع الرد أو الخطأ القابل لإعادة المحاولة. استخدم مفتاحاً جديداً عند بدء محاولة جديدة بعد حسم نتيجة السابقة. النافذة 24 ساعة للحساب المؤهل. عند provisioning يظل الرد `201` ويحمل أسماء التسجيل الأصلية وبيانات الاتصال الحالية.
- يمكن إعادة نتيجة تغيير ملتزم دون إعادة استهلاك الإثباتات. لا تستبدل التوكن وسط محاولة كتابة جارية. عند انتهاء التوكن مع نتيجة كتابة مجهولة، اقرأ الحساب أولاً وقدّم إعادة مطابقة فقط مع مراعاة شروط الأهلية والتفعيل. [سياسة التوكن والأخطاء](AUTH_FLOW.md#صلاحية-التوكن-ومحاولات-الاتصال) · [معالجة الأخطاء](API_ERROR_CODES.md)
