# IAM Decision Register

## IAM-14 — Social Contact Step-up OTP

**الحالة** معتمد للتنفيذ ضمن Customer IAM في MVP. يبدأ التفعيل معطّلاً حتى التحقق التشغيلي. قرار المالك يستبدل Auth0 Step-up MFA للعمليات الاجتماعية بـBackend Step-up OTP. يستمر استخدام Auth0 Free وManagement API بصلاحية `read:users` مع Action الاتصال الحالية.

| حساب العميل | تغيير الهاتف | مزامنة بريد تغيّر لدى المزود |
|---|---|---|
| Email & Password | مصادقة Auth0 الحديثة ثم إثباتا الهاتف الحالي والجديد | مصادقة Auth0 الحديثة والبريد الموثق |
| Google | OTP للهاتف الحالي ثم OTP للهاتف الجديد عند التفعيل | OTP مستقل للهاتف الحالي وبريد موثّق من Gmail أو Workspace بنطاق موثوق مطابق عند التفعيل |
| Apple | OTP للهاتف الحالي ثم OTP للهاتف الجديد عند التفعيل | مغلقة بسبب عدم انتظام تحديث عنوان Apple في Auth0 |

مزامنة البريد بلا تغيير متاحة للحساب المؤهل. Backend Step-up OTP ليس Auth0 MFA أو Provider Reauthentication. إثبات الهاتف الحالي يتحقق من امتلاك الهاتف المسجّل لهذه العملية، وإثبات الهاتف الجديد يتحقق من قدرة صاحبه على استلام الرسائل. تظل الهوية مرتبطة بـAuth0 subject.

تُربط الإثباتات بالغرض وإصدار الحساب والمحاولة وبصمة التوكن وقيم الاتصال. تحدي OTP مدته 300 ثانية. صلاحية الإثبات الاجتماعي أقصاها 600 ثانية من التحقق أو انتهاء التوكن. يضبط PostgreSQL الاستهلاك المفرد والتدقيق ونتيجة الطلب ضمن معاملة واحدة. تحتفظ Redis بإثبات قصير العمر يمكن حجزه ثم استهلاكه وفق نتيجة المعاملة.

يحافظ IAM-13 على اشتراط مطالبة الاتصال الموقّعة في Production، ويظل مسار كلمة المرور خلف مفتاحه المستقل. يبدأ `SOCIAL_CONTACT_STEP_UP_ENABLED` و`GOOGLE_EMAIL_SYNC_ENABLED` بقيمة `false`. يعتمد تفعيل Google على تحديث Auth0 للبريد الموثق للـsubject نفسه في المستأجر المستهدف. يمكن أن يفوت ملف Auth0 الحالي تغييرات وسيطة بين قراءتين. [سياسة Auth0 لحقل Workspace](https://support.auth0.com/center/s/article/How-to-get-hd-claim-from-google-sign-in-to-verify-user-belongs-to-a-Google-Workspace-or-Cloud-Organization-account) · [سلوك بريد Apple في Auth0](https://support.auth0.com/center/s/article/Apple-emails-are-not-being-updated-in-Auth0)

## نطاق Post-MVP

Phone Recovery وAccount Linking وStaff Contact Management وStaff Account Recovery مؤجلة إلى Post-MVP. تبقى بقية قرارات IAM سارية وفق [دليل النظام](Min_Ela_System_Handbook.md#4-القرارات-الحاكمة-والتوفيق-بين-الإصدارات). لهذه المرحلة نطاق تنفيذ Customer IAM. [عقود الاتصال](Min_Ela_API_Specification_v1.md#32-contact-management) · [خطوات التحقق الحي](../../test/README.md#live-testing-social-contact-step-up)
