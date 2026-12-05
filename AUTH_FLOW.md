# Min-Ela Auth Flow

يستخدم Frontend تطبيق Auth0 من نوع SPA وUniversal Login مع Authorization Code + PKCE. ينفّذ SDK تبادل الرمز ويدير `state` و`nonce` وPKCE. يستخدم Min-Ela توكن وصول الـAPI، ويقرأ ملف المستخدم من Auth0 عبر Management API في المسارات التي تتطلبه. بيانات تطبيق SPA العامة منفصلة عن بيانات Management API التي تبقى على الخادم. [Auth0 SPA SDK](https://auth0.com/docs/libraries/auth0-single-page-app-sdk)

## أهلية مسارات Geography وCatalog وFiles

قراءة المحافظات والمناطق والخدمات والباقات وحل إحداثيات الخريطة متاحة دون توكن. تتطلب مسارات العناوين توكن API من تطبيق واتصال عميل مؤهلين، وحساب `CUSTOMER` نشطاً وصلاحية `OWN`. تُستخرج هوية مالك العنوان من الحساب المحلي المرتبط بالتوكن.

تتطلب إدارة Geography وCatalog وFiles تطبيق Staff واتصالاً مؤهلين وهوية محلية نشطة بدور `ADMIN` وصلاحية `ALL` لكل عملية. تبقى مغلقة حتى يستطيع الخادم التحقق من Admin MFA. تُحفظ تغييرات Geography الإدارية وسجلات تدقيقها في معاملة واحدة. تتطلب كتابة Catalog وFiles استكمال تكامل التدقيق المركزي أيضاً. إثبات OTP الخاص بتغيير بيانات العميل مخصص لعملية الاتصال التي صدر لها. [حالة المسارات](FRONTEND_INTEGRATION.md)

## إعدادات Auth0 العامة

| القيمة                | إعداد Frontend                                                                                          |
| --------------------- | ------------------------------------------------------------------------------------------------------- |
| Auth0 Domain          | اسم النطاق فقط، مثل `tenant.example.invalid`. يجب أن يطابق `AUTH0_DOMAIN` وإصدار التوكن في بيئة Backend |
| SPA Client ID         | معرّف التطبيق العام. يدرج الخادم التطبيق في القائمتين العامة والعملاء ويجيز له الاتصالات المناسبة        |
| API Audience          | معرّف API المسجّل في Auth0، وهو نفس `AUTH0_AUDIENCE`. أصل طلبات HTTP يمكن أن يختلف عنه                    |
| Allowed Callback URLs | عنوان دقيق مثل `http://localhost:5173/auth/callback`                                                    |
| Allowed Logout URLs   | عنوان العودة مثل `http://localhost:5173`                                                                |
| Allowed Web Origins   | أصل SPA، مثل `http://localhost:5173`، بدون مسار. يُضبط الأصل نفسه أيضاً في CORS للـBackend                |
| Login connections     | اتصال قاعدة البيانات بالاسم الفعلي في Auth0، و`google-oauth2` و`apple` للتطبيقات المخوّلة بها            |

اضبط التطبيق كـSPA عام مع Authorization Code وPKCE وتواقيع RS256 للـAPI. استخدم إعدادات Auth0 Free المعتمدة وAction الاتصال الحالية. في Production يجب أن يحمل توكن الـAPI مطالبة الاتصال الموقّعة ضمن نطاق الخادم، وأن يطابق الاتصال تطبيق العميل في `azp`. لا تُرسل قيمة الاتصال في جسم الطلب. [إعداد Backend وAuth0](README.md#contact-management-and-auth0-rollout)

## مثال SDK

ثبّت `@auth0/auth0-spa-js` في مشروع Frontend. في هذا المثال تُستبدل القيم العامة بإعدادات البيئة، ويخدم تطبيق SPA مسار callback.

```js
import { Auth0Client } from '@auth0/auth0-spa-js';

const auth0 = new Auth0Client({
  domain: 'tenant.example.invalid',
  clientId: 'SPA_PUBLIC_CLIENT_ID',
  cacheLocation: 'memory',
  useRefreshTokens: true,
  useRefreshTokensFallback: false,
  authorizationParams: {
    redirect_uri: new URL('/auth/callback', window.location.origin).href,
    audience: 'https://api.example.invalid/min-ela',
    scope: 'openid profile email',
  },
});

const location = new URL(window.location.href);
if (
  location.pathname === '/auth/callback' &&
  location.searchParams.has('state')
) {
  await auth0.handleRedirectCallback();
  history.replaceState(null, '', '/');
}

const signIn = (connection) =>
  auth0.loginWithRedirect({ authorizationParams: { connection } });
const signUp = (databaseConnection) =>
  auth0.loginWithRedirect({
    authorizationParams: {
      connection: databaseConnection,
      screen_hint: 'signup',
    },
  });
const signOut = () =>
  auth0.logout({ logoutParams: { returnTo: window.location.origin } });
```

استدعِ `signIn(databaseConnection)` لحساب Email & Password، و`signIn('google-oauth2')` لـGoogle، و`signIn('apple')` لـApple. يدير Universal Login إدخال كلمة المرور والتسجيل الاجتماعي. عند الخروج، امسح حالة الحساب والمنح والمحاولات والتوكنات المثبّتة من ذاكرة الواجهة، ثم نفّذ تسجيل الخروج عبر SDK. يعيد Auth0 المستخدم إلى عنوان الخروج المسموح. العميل يحتفظ فقط بالقيم العامة، وتبقى أسرار Management API وMsgPlus وقاعدة البيانات على الخادم.

استخدم `await auth0.getTokenSilently()` للطلبات العادية وأرسل `Authorization: Bearer <API_ACCESS_TOKEN>`. يُستخدم ID Token لحالة جلسة OIDC في SDK. استخدم `GET /v1/me` لقراءة حساب Min-Ela المحلي. عالج أخطاء callback وتسجيل الدخول في الواجهة دون طباعة الرموز أو التوكنات. [Auth0 SPA SDK](https://auth0.com/docs/libraries/auth0-single-page-app-sdk)

## التسجيل وتوثيق البريد والهاتف

بعد callback، اطلب `POST /v1/auth/registration-status` بجسم فارغ، أو مرّر `phone` لفحص إثبات سابق.

| الحالة                        | الإجراء                                                                                                                                                 |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `EMAIL_VERIFICATION_REQUIRED` | اعرض تعليمات توثيق البريد لدى Auth0 وفق إعدادات المستأجر. بعد الإكمال أعد طلب الحالة. يعيد الخادم قراءة حالة التوثيق؛ حالة العرض في SDK وحدها غير كافية |
| `PHONE_VERIFICATION_REQUIRED` | أرسل OTP للتسجيل ثم تحقّق من الرمز باستعمال الرقم نفسه                                                                                                   |
| `READY_TO_PROVISION`          | أرسل الاسم الأول والأخير والهاتف المثبت إلى `POST /v1/auth/provision` مع مفتاح طلب محفوظ                                                                |
| `COMPLETED`                   | اقرأ `GET /v1/me` و`GET /v1/me/permissions`                                                                                                             |

يُرسل توثيق البريد عبر إعدادات Auth0. مشروع Backend لا يعرّض مساراً لإرسال رابط توثيق البريد. بعد نجاح provisioning تقرأ الواجهة الملف المحلي وتستخدم `PATCH /v1/me` لتعديل الأسماء. تتبع الواجهة منح الدور من مسار permissions، ويبقى قرار السماح لدى الخادم. [توثيق البريد في Auth0](https://auth0.com/docs/manage-users/user-accounts/verify-emails) · [عقود API](FRONTEND_INTEGRATION.md#العمليات-الفعلية)

## Refresh Token Rotation

فعّل Refresh Token grant وRotation لتطبيق SPA، واسمح بـOffline Access للـAPI في Auth0. يطلب SPA SDK الصلاحية اللازمة عند `useRefreshTokens: true` ويتولّى تبادل Refresh Token وإدارته. مع التخزين في الذاكرة، قد يحتاج المستخدم إلى تسجيل دخول بعد إعادة تحميل الصفحة أو انتهاء الجلسة. في المثال يُعالج ذلك بالعودة إلى Universal Login عند `login_required` أو فقدان Refresh Token. لا تمرّر Refresh Token إلى Min-Ela، ولا تضع التوكنات في URL أو التخزين الدائم أو سجل الطلبات.

اختبر أن توكنات التجديد تحمل مطالبة الاتصال المطلوبة في المستأجر. يمكن لتوكن مجدّد مستوفٍ للأهلية بدء محاولة اجتماعية جديدة أو تنفيذ العمليات العادية. تُطلب مصادقة كلمة مرور تفاعلية جديدة عند الحاجة إلى إثباتها. [دوران Refresh Token](https://auth0.com/docs/secure/tokens/refresh-tokens/refresh-token-rotation) · [Auth0 وتوكنات SPA](https://support.auth0.com/center/s/article/How-to-Use-Refresh-Tokens-in-a-SPA)

## Password Reauthentication

لطلب كتابة بريد حساب كلمة المرور أو تغيير هاتفه، أعد الدخول عبر Universal Login باستخدام اتصال قاعدة البيانات و`max_age: 0` ونفس `audience`. عالج callback ثم خذ توكن وصول الاستجابة التفاعلية من ذاكرة SDK قبل بدء OTP. يمكن استخدام `getTokenSilently({ cacheMode: 'cache-only' })` لقراءة التوكن من الذاكرة في هذه الخطوة. إذا غاب توكن صالح للمحاولة أو أعاد الخادم `RECENT_AUTHENTICATION_REQUIRED`، اطلب تسجيل دخول تفاعلياً جديداً. الخادم يتحقق من مطالبة Auth0 الموقّعة لإثبات كلمة المرور ويطبق نافذة 600 ثانية أو انتهاء التوكن. `iat` و`auth_time` من الواجهة لا يمنحان صلاحية كتابة. [Auth0 max_age](https://auth0.com/docs/authenticate/login/max-age-reauthentication)

## تغيير الهاتف وSocial Contact Step-up

1. لحساب كلمة المرور، احصل على إثبات المصادقة الحديثة أولاً. لحساب Google أو Apple المؤهل، ابدأ بوجود توكن صالح وSocial Step-up مفعّل.
2. أرسل `newPhone` إلى `/v1/me/phone/current/send-otp`. يحفظ Frontend الـ`operationId` والتوكن اللذين بدأت بهما العملية. يُرسل الرمز إلى الهاتف المسجّل محلياً.
3. أرسل رمز الهاتف الحالي إلى `/v1/me/phone/current/verify-otp`، ثم اطلب إرسال رمز الهاتف المقترح عبر `/v1/me/phone/send-otp`. طبّق فاصل الإرسال من الاستجابة.
4. تحقّق من رمز الهاتف المقترح عبر `/v1/me/phone/verify-otp`، ثم أكّد التغيير عبر `/v1/me/phone/change` بالمفتاح المحفوظ لهذه المحاولة.
5. اقرأ القيمة النهائية من `GET /v1/me`. تحدي OTP مدته 300 ثانية. الإثبات الاجتماعي يبقى صالحاً 600 ثانية من نجاح التحقق كحد أقصى أو حتى انتهاء التوكن. إثبات الهاتف الحالي يجيز التحقق الإضافي لهذه العملية، وإثبات الرقم المقترح يؤكد الاستلام عليه.

## Email Sync

- أرسل `{}` إلى `/v1/me/contacts/sync` لقراءة البريد الموثّق من Auth0 ومزامنته. إذا تطابق البريد يعيد الخادم `unchanged`. تغيير بريد حساب كلمة المرور يتطلب المصادقة الحديثة.
- في Google، عند تفعيل الميزة وظهور بريد صالح جديد، يطلب الخادم إثبات الهاتف الحالي. ابدأ عبر `/v1/me/contacts/email/send-otp`، ثم أكّد عبر sync بجسم `{ operationId, code }` و`Idempotency-Key` والتوكن نفسه. يقرأ الخادم العنوان المستهدف من Auth0 ويتحقق منه مجدداً قبل التحديث. اقرأ `GET /v1/me` بعد نجاح التغيير.
- كتابة بريد Apple مغلقة. يمكن للواجهة إبقاء مزامنة بلا تغيير. Phone Recovery وAccount Linking مؤجلتان إلى Post-MVP. [قرار IAM-14](docs/design-reference/IAM_Decision_Register.md)

## صلاحية التوكن ومحاولات الاتصال

ثبّت توكن الوصول نفسه في ذاكرة المحاولة من أول إرسال إلى آخر تأكيد في تغيير الهاتف ومزامنة Google. مرّره صراحة لطلبات العملية. تجنّب دورة `getTokenSilently()` في وسيط HTTP لكل خطوة من تلك المحاولة، فقد يستبدل التوكن. تنتهي محاولة الاتصال إذا تغيّر التوكن أو انتهت صلاحيته أو تغيّر إصدار الحساب أو الهدف. امسح `operationId` والرمز وابدأ محاولة جديدة. إعادة إرسال OTP داخل محاولة صالحة تستخدم المعرّف نفسه.

للعمليات العادية يمكن تجديد التوكن عبر SDK مرة واحدة عند انتهاء الصلاحية ثم متابعة الطلب المناسب. التسجيل لا يربط خطوات OTP ببصمة توكن واحدة. يمكن استئنافه بهوية Auth0 المؤهلة نفسها ورقم الهاتف وإثبات التسجيل الصالح. يمنع Backend توكن الـAPI الأقدم من 900 ثانية حتى إن كان `exp` أبعد، لذا اضبط مدة API ضمن هذا الحد. عند نتيجة تأكيد غير معلومة، حافظ على المفتاح والطلب كما هما وافحص الحساب قبل بدء محاولة أخرى. [سياسة إعادة المحاولة](API_ERROR_CODES.md)

## Feature Flags في الواجهة

| الإعداد الخادمي                       | سلوك الواجهة عند التعطيل                                                                                                                  |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `AUTH0_RECENT_AUTHENTICATION_ENABLED` | أغلق كتابة البريد وتغيير الهاتف لحساب كلمة المرور. عالج `RECENT_AUTHENTICATION_UNAVAILABLE` واعرض إمكانية المحاولة لاحقاً بعد تفعيل الميزة |
| `SOCIAL_CONTACT_STEP_UP_ENABLED`      | أغلق تغيير الهاتف لـGoogle وApple وكتابة Google. عالج `SOCIAL_CONTACT_STEP_UP_UNAVAILABLE`                                                |
| `GOOGLE_EMAIL_SYNC_ENABLED`           | أغلق بدء وتأكيد كتابة بريد Google وعالج `SOCIAL_EMAIL_SYNC_UNAVAILABLE`. مزامنة بلا تغيير تظل متاحة                                       |

تُسلّم حالة التفعيل العامة إلى الواجهة لكل بيئة. API لا يعرّض مساراً لاستكشاف هذه القيم. يظل رد الخادم المرجع عند اختلاف إعداد الواجهة أو تغير الأهلية. تُجرى اختبارات Staging قبل أي تفعيل إنتاجي للمسارين الاجتماعيين. [Live Testing](test/README.md#live-testing-social-contact-step-up)
