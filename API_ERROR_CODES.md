# Min-Ela API Error Codes

## أخطاء Geography وCatalog وFiles

| HTTP | `error.code` | التعامل في الواجهة |
|---|---|---|
| 400 | `VALIDATION_ERROR`، `INVALID_ADDRESS_ID`، `INVALID_AREA_ID`، `INVALID_COORDINATES`، `BAD_REQUEST` | اربط حقول الخطأ بالنموذج وصحّح المعرّف أو الإحداثيات قبل إعادة الطلب. |
| 401 | `ACCESS_TOKEN_REQUIRED`، `INVALID_AUTHORIZATION_HEADER` | أرسل توكن وصول API للمسار المحمي. |
| 403 | `FORBIDDEN`، `INSUFFICIENT_PERMISSIONS`، `ACCOUNT_NOT_ACTIVE`، `MFA_REQUIRED` | راجع أهلية التطبيق والاتصال والحساب والصلاحية. تظهر `MFA_REQUIRED` عند بلوغ بوابة Admin MFA دون إثبات موثّق. |
| 404 | `GOVERNORATE_NOT_FOUND`، `AREA_NOT_FOUND`، `AREAS_NOT_FOUND`، `DELIVERY_ZONE_NOT_FOUND`، `ADDRESS_NOT_FOUND`، `RESOURCE_NOT_FOUND` | حدّث القائمة أو الاختيار. يُعامل عنوان حساب آخر كعنوان غير موجود. |
| 409 | `LOCATION_AMBIGUOUS`، `ADDRESS_IN_USE`، `DELIVERY_ZONE_NAME_ALREADY_EXISTS`، `CONFLICT` | غيّر موقع الدبوس عند تداخل الحدود أو اعرض سبب تعارض حالة السجل. |
| 413 | `PAYLOAD_TOO_LARGE` | أرسل الإحداثيات المطلوبة فقط في طلب حل الموقع. |
| 422 | `LOCATION_OUTSIDE_KNOWN_AREAS`، `LOCATION_OUTSIDE_AREA`، `UNPROCESSABLE_ENTITY` | اطلب من المستخدم تصحيح موقع الدبوس أو مراجعة المنطقة المختارة. |
| 429 | `RATE_LIMITED` | انتظر المدة بالثواني في `Retry-After` قبل إعادة طلب حل الموقع. |
| 500 | `INTERNAL_SERVER_ERROR` | تعذّر إتمام تغيير Geography الإداري أو تسجيل تدقيقه. استخدم `X-Request-Id` للتشخيص. |
| 503 | `RATE_LIMIT_SERVICE_UNAVAILABLE` | أظهر عدم إتاحة حل الموقع مؤقتاً عند تعطل حماية الطلبات. |
| 503 | `INTERNAL_SERVER_ERROR` | اعرض حالة عدم الإتاحة. يخفي الخادم التفاصيل الداخلية لمشكلات البيانات والتخزين والتدقيق. استخدم `X-Request-Id` للتشخيص. |

## أخطاء Customer IAM

تعالج الواجهة حالة HTTP ثم `error.code`. تعرض رسالة محلية قابلة للترجمة، وتستخدم `error.details` لربط أخطاء التحقق بالحقول. سجّل `X-Request-Id` مع الحالة والكود للتشخيص دون تسجيل التوكن أو OTP أو بيانات مزوّد الهوية.

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Validation failed",
    "details": [{ "field": "code", "message": "code must be a string" }]
  }
}
```

## أخطاء الطلب والوصول

| HTTP | الكود                                                                                               | إجراء Frontend                                                                                                          |
| ---- | --------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| 400  | `VALIDATION_ERROR`, `BAD_REQUEST`                                                                   | صحّح الجسم أو الحقول قبل إعادة الإرسال                                                                                   |
| 400  | `INVALID_PHONE_NUMBER`                                                                              | اعرض خطأ تنسيق الهاتف السوري                                                                                            |
| 400  | `PHONE_UNCHANGED`                                                                                   | اطلب رقماً جديداً مختلفاً                                                                                                  |
| 400  | `INVALID_OR_EXPIRED_OTP`                                                                            | اعرض إمكانية إعادة إدخال الرمز أو طلب رمز جديد بعد فاصل الإرسال. لا تُعد المحاولة تلقائياً                                |
| 400  | `INVALID_IDEMPOTENCY_KEY`                                                                           | تحقّق من الرأس قبل الإرسال. حافظ على المفتاح السابق إذا كانت نتيجة الطلب غير معلومة                                      |
| 401  | `ACCESS_TOKEN_REQUIRED`, `INVALID_AUTHORIZATION_HEADER`, `AUTH_REQUIRED`, `AUTHENTICATION_REQUIRED` | تحقّق من جلسة Auth0 وإرسال Bearer للتوكن الصحيح                                                                          |
| 401  | `ACCESS_TOKEN_EXPIRED`, `INVALID_ACCESS_TOKEN`                                                      | جدّد التوكن مرة للطلبات العادية. أعد بدء محاولة اتصال غير ملتزمة. عند استمرار الخطأ افحص issuer وaudience وSPA Client ID |
| 403  | `FORBIDDEN`, `CUSTOMER_IDENTITY_INELIGIBLE`                                                         | أوقف العملية. تحقّق من أهلية الحساب والتطبيق والاتصال والمنحة. تجديد التوكن وحده لا يعالج خطأ إعدادات                    |
| 403  | `EMAIL_VERIFICATION_REQUIRED`                                                                       | أعد قراءة حالة التوثيق بعد إكمالها في Auth0. في Google قد يعني الكود غياب دليل ملكية العنوان المستهدف                   |
| 403  | `PHONE_VERIFICATION_REQUIRED`                                                                       | انتقل إلى خطوة التحقق المطلوبة. في مزامنة Google ذات الجسم الفارغ ابدأ OTP البريد عند إتاحة الميزة                      |
| 403  | `RECENT_AUTHENTICATION_REQUIRED`                                                                    | اطلب مصادقة كلمة مرور تفاعلية جديدة، ثم أعد العملية عند الحاجة                                                          |
| 404  | `RESOURCE_NOT_FOUND`                                                                                | افحص الـbase URL والنسخة والمسار. المسارات المؤجلة غير متاحة                                                            |
| 413  | `PAYLOAD_TOO_LARGE`                                                                                 | خفّض حجم JSON                                                                                                            |
| 415  | `UNSUPPORTED_MEDIA_TYPE`                                                                            | استخدم JSON مدعوماً عند إرسال جسم                                                                                        |

قد يعيد إطار HTTP رسائل عامة مثل `METHOD_NOT_ALLOWED` أو `UNPROCESSABLE_ENTITY` عند تلك الحالات. تعرض الواجهة رسالة عامة لأي كود غير معروف وتحتفظ بمعرّف الطلب. في `registration-status` تظهر `EMAIL_VERIFICATION_REQUIRED` أيضاً كقيمة `status` في رد ناجح `200`.

## التعارضات والحدود

| HTTP | الكود                                                   | إجراء Frontend                                                                                                                          |
| ---- | ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| 409  | `REGISTRATION_CONFLICT`, `CONTACT_CONFLICT`, `CONFLICT` | اعرض رسالة عامة عن تعذّر استخدام البيانات. لا تستنتج صاحب البريد أو الهاتف                                                               |
| 409  | `CONTACT_OPERATION_STALE`                               | اقرأ `GET /v1/me`. ابدأ محاولة جديدة إذا بقي التغيير مطلوباً                                                                             |
| 409  | `IDEMPOTENCY_KEY_CONFLICT`                              | لا تعاود بمفتاح جديد تلقائياً. تحقّق مما أُرسل بالمفتاح وراجع الحالة الحالية                                                               |
| 409  | `PHONE_VERIFICATION_IN_USE`                             | انتظر انتهاء تأكيد جارٍ. عند إعادة تأكيد مطابق حافظ على المفتاح والمعرّف                                                                  |
| 409  | `PHONE_VERIFICATION_ALREADY_USED`                       | اقرأ الحالة وأعد الطلب المطابق فقط إن كان تأكيداً ملتزماً. ابدأ إثباتاً جديداً إذا بقيت عملية جديدة مطلوبة                                  |
| 429  | `RATE_LIMITED`                                          | احترم `Retry-After` عند إرساله ولا تكرّر فوراً                                                                                            |
| 429  | `OTP_RESEND_COOLDOWN`, `OTP_RATE_LIMIT_EXCEEDED`        | احترم فاصل الإرسال أو حد المحاولات. يمكن أن يغيب `Retry-After` عن أخطاء OTP. عند الإرسال الناجح استخدم `resendAfterSeconds` لعدّاد العرض |

## أخطاء الخدمة والتفعيل

| HTTP | الكود                                                                                                                          | إجراء Frontend                                                                                                                      |
| ---- | ------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| 500  | `INTERNAL_SERVER_ERROR`                                                                                                        | اعرض رسالة عامة. عند انقطاع كتابة حساسة راجع الحالة، وأعد الطلب المطابق عند الحاجة مع مفتاحه السابق                                 |
| 502  | `AUTH0_INVALID_RESPONSE`                                                                                                       | أوقف المسار مؤقتاً وأرسل معرّف الطلب للدعم عند الاستمرار                                                                              |
| 503  | `NOT_READY`                                                                                                                    | انتظر عودة PostgreSQL وRedis قبل إعادة فحص الجاهزية                                                                                 |
| 503  | `AUTHENTICATION_SERVICE_UNAVAILABLE`, `AUTH0_SERVICE_UNAVAILABLE`, `OTP_SERVICE_UNAVAILABLE`, `RATE_LIMIT_SERVICE_UNAVAILABLE` | انتظر ثم أعد خطوة آمنة وفق صلاحية المحاولة. فشل إرسال SMS قد يظهر كـ`OTP_SERVICE_UNAVAILABLE` حتى عندما يكون التسليم غير محسوم      |
| 503  | `RECENT_AUTHENTICATION_UNAVAILABLE`, `SOCIAL_CONTACT_STEP_UP_UNAVAILABLE`, `SOCIAL_EMAIL_SYNC_UNAVAILABLE`                     | أغلق المسار المناسب واعرض حالة عدم الإتاحة. لا تكرر الطلب آلياً                                                                      |
| 503  | `REGISTRATION_RETRY`, `CONTACT_CHANGE_RETRY`, `EMAIL_SYNC_RETRY`                                                               | أعد الطلب نفسه بالمفتاح نفسه بعد فترة قصيرة، مع الحفاظ على بيانات المحاولة. راجع حالة الحساب عند انتهاء التوكن أو عدم اتضاح النتيجة |

لا تفترض أن انقطاع الشبكة أو مهلة العميل يعنيان فشل الالتزام. اقرأ `GET /v1/me` للتحقق من نتيجة الاتصال، أو `/v1/auth/registration-status` للتسجيل. الطلب المطابق المؤكد بـIdempotency يعيد نتيجة سابقة بدل إعادة الكتابة. [معرّفات الطلبات](FRONTEND_INTEGRATION.md#المعرّفات-وإعادة-المحاولة)

## Public policy and dependency errors

The following server errors use HTTP 503 with the normal error envelope, empty `details`, and an `X-Request-Id` response header.

| Code | Fixed message |
| --- | --- |
| `QUOTE_POLICY_NOT_CONFIGURED` | Quote issuance is unavailable |
| `ROUTING_UNAVAILABLE` | Road routing service is temporarily unavailable |
| `AREA_BOUNDARY_UNAVAILABLE` | Area boundary is unavailable |
| `LOCATION_DATA_INCONSISTENT` | Location data is inconsistent |
| `ASSESSMENT_UNAVAILABLE` | Inspection requests are unavailable. |
| `BOX_CALCULATOR_UNAVAILABLE` | The box calculator is unavailable. |

`NOT_READY` also covers a database whose migration history or schema does not match the running build. The response stays generic. Operators read the logged reason (`DATABASE_EMPTY`, `DATABASE_BEHIND`, `DATABASE_INCOMPATIBLE`, `DATABASE_UNAVAILABLE`, `REDIS_UNAVAILABLE` or `TIMEOUT`).

## Quoted order recovery (ORD-01)

`POST /v1/orders/{orderId}/recover-for-rescheduling` returns these errors in the normal envelope with `X-Request-Id`.

| HTTP | Code | Frontend action |
| --- | --- | --- |
| 400 | `INVALID_IDEMPOTENCY_KEY`, `VALIDATION_ERROR` | Send a valid `Idempotency-Key` and an integer `expectedVersion`. |
| 404 | `ORDER_NOT_FOUND` | The order does not exist or belongs to another customer. |
| 409 | `ORDER_VERSION_CONFLICT` | Reload the order and retry with its current version. |
| 409 | `ORDER_RECOVERY_NOT_ELIGIBLE` | The order is not awaiting quote approval or a quote was already accepted. Reload the order. |
| 409 | `ORDER_APPOINTMENT_NOT_EXPIRED` | Every saved appointment is still bookable. Accept or reject the current quote instead. |
| 409 | `ORDER_RECOVERY_DRAFT_EXISTS` | Another draft of the same service exists. Finish or discard it first. |
| 409 | `ORDER_RECOVERY_CONFLICT`, `QUOTE_STATE_CONFLICT` | A concurrent change occurred. Retry the same request with the same key. |
| 409 | `ORDER_RECOVERY_REPLAY_INVALID`, `IDEMPOTENCY_KEY_CONFLICT` | The key was used for a different request. Do not retry automatically. |

Accepting a quote whose saved appointment has passed returns `422 DRAFT_VALIDATION_FAILED` with a `WINDOW_IN_PAST` detail from the exact start instant onward, or `409 BOOKING_WINDOW_UNAVAILABLE` if the start passes while the acceptance is being processed. Offer recovery for those responses.
