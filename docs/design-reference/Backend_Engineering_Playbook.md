# Backend Engineering Playbook — مرجع العمل المستمر

**المصدر:** أرشيف `docs.zip`، 15 وثيقة HTML تدريبية.  
**الهدف:** تعليمات ومراجعة هندسية قابلة لإعادة الاستخدام في أعمال Backend، وليست إعادة كتابة للوثائق أو قراراً بتغيير أي مشروع.  
**الأولوية:** متطلبات المشروع وقراراته المعتمدة وERD وعقود API أولاً، ثم هذه القواعد عند انطباقها. لا تعتمد أمثلة التدريب حرفياً إذا اختلف ORM أو مزود الهوية أو ظروف الإنتاج.  
**الاستخدام مع AI:** اقرأ هذا الملف عند بدء مهمة Backend، واختر البنود ذات الصلة، وراجع التغييرات واختبرها. صرّح بالتعارضات بدلاً من تغيير المتطلبات بصمت.

## 1. HTTP, REST & workflow — Session 01

- المسارات أسماء موارد، وHTTP methods تحدد الفعل؛ أوامر المجال الحساسة لها مسارات صريحة عند الحاجة.
- عقد API قبل الكود، بما يشمل الأخطاء، المدخلات والمخرجات.
- 200 للنجاح، 201 للإنشاء (Location عند الانطباق)، 204 دون body؛ 400 مدخل غير صالح، 401 غير مصادق، 403 غير مخول، 404 غير موجود، 409 تعارض حالة، 500 فشل غير متوقع. لا ترجع 200 مع خطأ.
- انتظر كل Promise تعتمد عليها؛ لا تخفِ الأخطاء ولا تلتقطها أوسع مما يلزم.
- التزم بالـlockfile والفروع القصيرة وPull Requests.

## 2. Relational design — Session 02

- قاعدة البيانات آخر خط دفاع: PK, FK, NOT NULL, UNIQUE, CHECK. لا تعتمد على DTO وحدها.
- `timestamptz` للحظات الزمنية، و`numeric` للأموال، وأنواع مناسبة للأرقام والقيم المنطقية؛ لا تخزن التاريخ أو boolean كنص، ولا تستخدم float للأموال.
- اختر text أو قيد طول مبرراً بدلاً من varchar(255) عشوائياً.
- طبّع البيانات أولاً؛ برر denormalization مثل snapshot للسعر التاريخي. JSONB للبيانات المرنة أو snapshots ذات عقد واضح، وليس بديلاً عن كل العلاقات.
- افهم NULL: `IS NULL` لا `= NULL`؛ انتبه لـ`NOT IN` مع NULL، وفضّل `NOT EXISTS` عند المناسبة.
- اختر JOIN وفق الصفوف المطلوب حفظها؛ لا تحول LEFT JOIN إلى INNER JOIN دون قصد بفلتر WHERE؛ لا JOIN دون شرط.
- WHERE قبل التجميع، HAVING بعده؛ لا تجمع ثم تصفي في الذاكرة بلا حاجة.
- سياسات DELETE وCASCADE وRESTRICT وSET NULL قرار مجال، لا إعداد عام أعمى.
- PostgreSQL مصدر الحقائق؛ Redis للنسخ المؤقتة والعدادات والجلسات والمهام بحسب الاستخدام.

## 3. NestJS fundamentals — Session 03

- تنظيم حسب feature/domain، وليس مجلدات ضخمة حسب نوع الملف.
- Controller يتعامل مع HTTP؛ Service/use case يطبق قواعد الأعمال؛ DI تربط الاعتمادات.
- Middleware → Guards → Interceptors (قبل handler) → Pipes → Handler → Interceptors (بعده)؛ Exception filters تعالج الأخطاء غير الملتقطة.
- DTOs للتحقق والتحويل؛ تفعيل whitelist ورفض الحقول غير المتوقعة وفق العقد.
- Secure by default؛ `@Public()` استثناء صريح؛ decorators لا تغني عن guards.
- طبّق SOLID حسب الحاجة، واستخدم injection tokens للعقود، ولا تنشئ الاعتمادات داخل service.
- اكسر circular dependencies بإعادة رسم الحدود أو orchestrator؛ `forwardRef()` حل تقني وليس نمطاً افتراضياً.

## 4. NestJS in practice — Session 04

- كل جدول له Module مالك واحد؛ الموديولات الأخرى تطلب عمليات منه. لا تصدّر repositories أو TypeOrmModule كواجهة أعمال عامة.
- exports لخدمات/عقود محددة، والاعتمادات أحادية الاتجاه. `common/` للبنية المشتركة لا لبقايا الـBusiness Logic؛ لا تجعل feature modules عالمية.
- ابدأ بعدد موديولات مناسب، وافصل فقط عند اختلاف أسباب التغيير.
- تحقق من env عند startup؛ typed config عبر DI، وتهيئة forRoot/forFeature وفق المسؤولية.
- علاقة many-to-many تحمل حقولاً إضافية = entity صريحة.
- Entity ليست Response DTO؛ لا ترجع علاقات أو حقولاً حساسة تلقائياً.
- mapped types لـDTOs عند المناسبة؛ تحقق من query params؛ ترجم تعارضات DB المعروفة إلى HTTP errors.
- cron وCLI يستدعيان منطقاً مشتركاً؛ تعدد النسخ يشغّل cron عدة مرات، فاجعل العمل idempotent أو خصص runner/queue.
- seed عند startup في المثال للتطوير فقط؛ استخدم migrations/seeds مضبوطة للإنتاج.

## 5. Authentication & Security — Session 05

- AuthN ≠ AuthZ؛ تحقق من الهوية ثم الصلاحية ثم ملكية/نطاق المورد؛ Role check وحده لا يمنع IDOR.
- JWT مشفر ترميزاً لا تشفير سرية؛ لا تضع أسراراً في payload. تحقق من التوقيع والمصدر والجمهور والانتهاء وفق مزود الهوية.
- حماية routes افتراضياً، أقل صلاحيات، تحقق من المدخلات، CORS محدود، rate limiting، وأسرار خارج Git.
- إذا كان النظام يدير كلمات المرور محلياً: hashing بطيء مناسب مثل bcrypt، وليس MD5/SHA-256 وحدها؛ access tokens قصيرة وrefresh tokens قابلة للإلغاء ومخزنة بصورة hashed عند الإدارة المحلية.
- إذا كان Auth0 مزود الهوية المعتمد، لا تضف نظام كلمات مرور أو refresh token محلياً لمجرد وجود مثال تدريبي.

## 6. Testing & quality — Session 06

- Testing pyramid: اختبارات unit كثيرة، integration أقل، E2E للمسارات الكاملة.
- اختبر الأخطاء، الحواف، حالات رفض الصلاحية والتعارض؛ mocks عبر DI لا لإخفاء منطق حقيقي.
- Integration مع PostgreSQL حقيقي وبيئة اختبار منفصلة؛ E2E بنفس إعدادات التطبيق الفعلية ذات الصلة.
- Unit tests لا تثبت قيود PostgreSQL أو الأقفال؛ coverage إشارة لا ضمان.
- Load/stress/spike tests بحسب الهدف؛ ضع الفحوص في كل PR.

## 7. Performance — Session 07

- قِس قبل التعديل وبعده: latency (خصوصاً p95/p99)، throughput، error rate، وعدد queries. لا تحسن ما لم تحدد bottleneck.
- فلترة وترتيب وتجميع في DB، واستخدم EXPLAIN ANALYZE بحذر لأنه ينفذ الاستعلام.
- تجنب N+1؛ استخدم join أو batch مناسب. Promise.all لعدد كبير من الاستعلامات لا يحل N+1.
- paginate كل قائمة، وحدود حجم الصفحة، sort whitelist، ترتيب ثابت مع tie-breaker؛ cursor عند ملاءمته للبيانات الكبيرة والمتغيرة.
- Cache-aside مع TTL؛ DB أولاً ثم invalidation بعد الكتابة؛ راع السباقات وstampede (jitter/single rebuilder حسب الحاجة).
- لا تجعل cache مرجع قرار الحجز أو الرصيد أو الصلاحيات التي يجب أن تتغير فوراً. ضمّن نطاق المستخدم والفلاتر في cache keys للبيانات الخاصة.
- أرسل ما تحتاجه الشاشة فقط. شغّل العمل المستقل بالتوازي بحدود؛ لا تفترض أن استعلامات معاملة واحدة تتوازى على اتصال واحد.
- Rate limiting موزع عبر Redis عند الحاجة، مع 429 وRetry-After؛ لا تستخدم عداداً محلياً على عدة instances.

## 8. Indexes, Transactions & Migrations — Session 08

- اختر index من الاستعلامات الفعلية: B-tree للمساواة والمدى والترتيب، GIN للعمليات المدعومة على قيم مثل JSONB، GiST للمدى/التداخل عند المناسبة.
- ترتيب composite index وفق predicates وORDER BY، مع مراعاة leftmost prefix. لا تفهرس كل حقل؛ الفهارس تكلف الكتابة.
- تجنب تغليف عمود مفهرس بدالة أو تحويل نوع دون قصد؛ قيّم expression/partial indexes حسب الاستعلام.
- المعاملة الواحدة = كل القراءات والكتابات المعنية على نفس transaction context. المثال يستخدم Sequelize؛ مع TypeORM استخدم transaction-scoped EntityManager أو QueryRunner وفق المشروع.
- افصل schema migrations عن seed data؛ `synchronize: false` للبيئات المشتركة والإنتاج؛ لا تعتمد على entity لإنشاء المخطط.
- افحص بيانات قائمة وقيود backfill؛ rename/drop وNOT NULL وenum changes قد تتطلب مراحل.
- expand → backfill/compatible deploy → contract؛ لا تتوقع أن down migration تستعيد البيانات المحذوفة.

## 9. Microservices — Session 09

- ابدأ Modular Monolith عندما يكفي، وانتقل إلى microservices فقط لمبررات استقلالية النشر/التوسع/الفريق. لا تقسّم حسب الجداول.
- الخدمة تملك بياناتها؛ لا تقرأ أو تكتب قاعدة خدمة أخرى مباشرة في النظام الموزع.
- sync إذا احتجت النتيجة الآن؛ async عندما تقبل المعالجة اللاحقة. REST/gRPC بحسب العقد.
- timeout لكل اتصال خارجي، retries محدودة مع backoff/jitter للأخطاء المؤقتة والعمليات الآمنة، circuit breaker حيث يبرر.
- timeout لا يعني أن الطرف الآخر لم ينفذ العملية؛ تحقق من النتيجة واستخدم idempotency.
- لا معاملة ACID عابرة للخدمات افتراضياً؛ saga/compensation عند انطباقها. gateway نقطة دخول ومصدر فشل محتمل.
- correlation IDs وlogs مترابطة في الطلبات الموزعة.

## 10. AI Agents — Session 12

- Agent = model + runtime + tools + loop؛ النموذج يطلب، والكود يتحقق وينفذ ويعيد tool call ID.
- Provider interface، tool registry، schema validation، حدود iterations والوقت والموارد، وفشل واضح.
- prompt ليس validation ولا authorization؛ وقت التنفيذ context صريح عند الحاجة.
- workflow ثابت إذا كانت الخطوات معروفة، لا agent لمجرد الموضة؛ اختبر routing والتنفيذ منفصلين.
- لا تمنح أدوات AI صلاحيات زائدة؛ تحقق من المدخلات ونتائج الأفعال الحساسة.

## 11. Queues & background jobs — Session 13

- BullMQ/Redis للمهام المناسبة المؤجلة أو المجدولة؛ لا تؤجل قراراً يحتاج اتساقاً فورياً مثل تأكيد الحجز.
- at-least-once يعني توقع التكرار؛ المستهلك idempotent، وunique constraints/operation keys والـprovider idempotency بحسب نوع الأثر.
- check-then-act وحدها تتعرض لسباق؛ لا تفترض أن كتابة سجل بعد side effect تجعل العملية exactly-once.
- عند فشل worker سجّل ثم ارمِ الخطأ ليعمل retry؛ لا تبتلع الخطأ وتعلن نجاحاً.
- retries/backoff للأخطاء المؤقتة، وDLQ أو failed-job handling للأخطاء الدائمة. لا retry لا نهائي.
- ترتيب إدخال jobs ليس ترتيب اكتمالها. صمم الترتيب عند الحاجة، وفصل workloads الثقيلة عن I/O، وحدد concurrency وbackpressure.
- eventual consistency يجب أن تظهر للعميل كحالة واضحة، لا نجاح وهمي.
- BullMQ competing consumers وليس broadcast؛ استخدم broker/pub-sub إذا وجدت حاجة حقيقية.

## 12. Kafka & distributed messaging — Session 14

- Kafka log مكرر، retention لا ينتهي بمجرد القراءة؛ topic/partition/key/offset/consumer group.
- الترتيب داخل partition، والمفتاح يحدد توزيع الرسائل، وعدد partitions يحد توازي المجموعة.
- توقيت ack وcommit يحدد سلوك التسليم؛ at-least-once قابل للتكرار، وexactly-once لا يعني ضمان آثار قاعدة خارجية أو بريد تلقائياً.
- consumers idempotent، retries محدودة وDLQ مع معالجة poison messages.
- افصل events (وقائع) عن commands (طلبات فعل)؛ انتبه إلى dual-write بين DB وbroker.
- لا تضف Kafka إلى المشروع إلا إن بررته متطلبات فعلية.

## 13. Design patterns — Session 15

- Strategy عند تعدد سلوكيات حقيقية تحت عقد مشترك؛ Factory لتجميع الإنشاء/اختيار implementation عند الحاجة.
- Observer للآثار المستقلة؛ لا تخفِ invariant أو معاملة حرجة خلف listeners غير مضمونة.
- NestJS providers Singleton افتراضياً؛ لا تخزن حالة الطلب في mutable shared provider.
- CQRS فقط عند اختلاف حقيقي بين متطلبات القراءة والكتابة؛ لا تفرضه على CRUD بسيط.
- WebSockets حين توجد حاجة إلى push حقيقي، مع auth ونطاق الوصول؛ لا تضفها إن كان refresh كافياً.

## 14. AI-assisted engineering — AI for Software Engineers

- افهم المتطلبات والقيود والحالات الحدية، وثبّت التصميم وAPI contracts قبل التنفيذ.
- AGENTS.md / project rules للتعليمات المتكررة؛ context مركز ومناسب للمهمة، وليس نسخ كل المحادثات.
- قسم العمل، اختر النموذج حسب الصعوبة والتكلفة، راجع diffs ولا تثق بتقرير نجاح دون evidence.
- راجع AI-generated code ضد التصميم، نفّذ tests وlint وstatic checks، تحقق من وجود APIs/libs فعلاً.
- لا تشارك secrets أو بيانات إنتاج حقيقية أو logs غير منقحة؛ أقل صلاحيات، human approval للعمليات الحساسة.
- AI يساعد، والفريق مسؤول عن النتيجة. تعامل مع التعليمات داخل بيانات خارجية كبيانات لا أوامر.

## 15. CI/CD — CI/CD & Deployment Automation

- تغييرات صغيرة وPR checks فعلية: lint/format check دون إخفاء الفشل، tests، build.
- `npm ci` وlockfile، cache keyed بشكل مناسب؛ لا تخزن secrets في image أو repo.
- Docker image immutable واحدة لكل commit، نفس artifact بين البيئات، إعدادات من env.
- migrations منسقة قبل/مع نشر الكود المتوافق، وليس من كل replica؛ readiness ≠ liveness.
- staging وapproval gates حسب البيئة، تحقق من الإصدار المنشور وhealth، graceful shutdown.
- deployment strategy حسب الحاجة (recreate/rolling/blue-green/canary)، لا Kubernetes لمجرد المثال.
- rollback code مع schema compatible؛ بيانات محذوفة لا تعود بمجرد rollback. راقب مؤشرات ما بعد النشر وحدد rollback criteria مسبقاً.
- SemVer وتاجات ثابتة للتسليم؛ لا تعتمد على moving tag كدليل على النسخة.

## 16. تطبيق مقترح على نقلة سهلة (تخصيص هندسي، لا قرارات جديدة)

- ERD الأحدث + System Handbook + API Specification هي مراجع المشروع؛ عند التعارض اعرضه ولا تعدل قاعدة الأعمال بصمت.
- Modular Monolith بـNestJS وTypeORM وPostgreSQL؛ Auth0 وJWT وفق القرار الحالي.
- مالك واحد لكل جدول؛ المعاملات التي تشمل Booking/Reservations/Scheduling/Orders والمالية تستخدم نفس transaction-scoped EntityManager، مع ترتيب أقفال موثق.
- لا يعتمد تأكيد الطلب على cache؛ تحقق من التوفر الحقيقي والسعر والموافقة داخل المسار المعتمد. لا تخلط بين حجز الكمية والتخصيص الفردي.
- الحركات النقدية الفعلية منفصلة عن التصحيحات؛ immutable financial history، operation keys على مستوى الواقعة لا مجرد request أو موظف.
- اختبر تزامن حجز آخر صندوق، رفض صلاحية على طلب شخص آخر، تكرار الدفع/الرد، التصحيح المالي، والفشل الجزئي.
- إشعارات الخلفية بعد نجاح المعاملة وفق تصميم موثوق؛ إن كانت هناك حاجة لضمان DB-to-queue handoff فصمّمها وناقش أثرها على ERD قبل إضافة جدول.
- استخدم Strategy للخدمات الأربع عند الحاجة، ولا تضف Microservices أو Kafka أو CQRS أو WebSockets أو جداول جديدة بلا مبرر واعتماد.
- عقد نقلة سهلة الحالي: URI versioning `/v1` دون global prefix `api`.
- Identity Domain: UsersModule يملك users؛ StaffModule يملك staff_profiles؛ AdminModule وCustomerModule حالات استخدام بلا جداول مستقلة. Composition + DI؛ Auth وRBAC مستقلان. 31 موديولاً ضمن 8 Domains؛ لا تعيين مطور مسبقاً.
- الأدوار الخمسة: ADMIN, CUSTOMER, OPERATIONS, INVENTORY, FIELD_TEAM_LEADER. لا FINANCE role؛ تبقى موديولات المالية وقواعد المراجعة المستقلة. منح الصلاحيات المالية للأدوار القائمة معلّقة على اعتماد المالك؛ default deny ولا تجاوز لـADMIN.

## 17. Checklist قبل تسليم أي مهمة

- [ ] المتطلب وعقد API ومالك البيانات واضحون.
- [ ] المدخلات، الأخطاء، الصلاحية ونطاق المورد متحقق منها.
- [ ] القيود، transaction boundaries، idempotency والسباقات راجعت عند الانطباق.
- [ ] لا تسريب بيانات أو secrets أو اعتماد غير مبرر.
- [ ] migrations وseeds متوافقة وآمنة عند الحاجة.
- [ ] الاختبارات تشمل المسار العادي والحالات الحدية؛ تم تشغيل الممكن فعلياً وتوثيق غير المنفذ.
- [ ] تم قياس الأداء إذا كان التغيير يتعلق بالأداء، لا التخمين.
- [ ] توثيق العقد والقرارات والتغييرات والفجوات؛ راجع diff.

### 17.1 Hybrid Authorization

- يحل `AccessGuard` هوية JWT والحساب المحلي النشط ومنحة الدور الحالي في الطلب نفسه. يجب أن يصرح كل endpoint بالنطاقات التي يدعمها مع رمز الصلاحية. غياب السياسة أو المنحة أو النطاق المدعوم يؤدي إلى الرفض.
- يحمل `AccessContext` معرّف المستخدم المحلي وAuth0 subject والدور والصلاحية والنطاق من مصادر الخادم. لا تُستخدم معرّفات الدور أو الملكية أو المستودع الواردة من العميل لمنح صلاحية.
- يطبق مالك المورد قيد `OWN` في الاستعلام أو التعديل باستخدام المعرّف المحلي الموثوق. يشمل ذلك قراءة عنصر والقوائم والعد والبحث والتصدير والموارد المتداخلة والحذف والمعاملات. أبقِ القيد قابلاً للتحقق داخل المعاملة عندما يمكن أن تتغيّر أهلية الصف أثناء العملية.
- `ALL` نطاق غير مقيّد للمورد ضمن الصلاحية المحددة، وتظل قواعد العمل مطبقة. جاهزية عقد `WAREHOUSE` و`ASSIGNED` في metadata تسبق تفعيلهما. يلزم تقييد المستودع بالعلاقة الفعلية وتقييد الإسناد بالإسناد النشط. `TEAM` مرفوض.

### 17.2 معاملات بيانات الاتصال

- اقرأ ملف Auth0 الموثوق قبل أقفال PostgreSQL. في مزامنة Google، أعد القراءة بعد نجاح OTP وطابق البريد الموثق المستهدف. أعد التحقق من OWN والحالة والدور وإصدار الصف تحت القفل. تستخدم محاولات الاتصال `xmin` كنسخة مؤقتة لصف الحساب وتمنع أي كتابة لاحقة استعمال المحاولة السابقة.
- يضم تأكيد الهاتف أو Google قفل مفتاح الطلب وقفل الحساب واستهلاك الإثباتات وتحديث الاتصال والتدقيق ونتيجة الطلب في معاملة واحدة. تستخدم كل الأغراض القيد الفريد نفسه لكل معرّف إثبات، مع الإبقاء على مساحة أسماء التسجيل السابقة.
- يتحقق Lua من كل حجوزات الإثباتات في أمر ذري واحد بعد تجهيز كتابات PostgreSQL وقبل محاولة الالتزام. يؤدي انتهاء الصلاحية قبل هذه النقطة إلى التراجع. قد ينتهي إثبات Redis بعد نقطة التفويض وقبل اكتمال الالتزام. تمنع قيود PostgreSQL الالتزام الثاني لنفس الإثبات.
- حرّر الحجوزات المطابقة فقط بعد تراجع مؤكد. عند فقدان رد COMMIT ابحث عن سجل الطلب المكتمل وسجلات الاستهلاك. إذا تعذر إثبات النتيجة أعِد 503 واحتفظ بالأدلة لإعادة الطلب نفسه. تنظيف Redis بعد الالتزام المؤكد قابل للفشل، وتظل إعادة النتيجة ممكنة بعد عودة خدمة حدود الطلبات.
- اربط Backend Step-up OTP بالغرض والحساب والمحاولة وبصمة JWT والقيم. احسب نافذة الإثبات من تحقق Redis الناجح حتى 600 ثانية أو انتهاء التوكن. يظل التحدي 300 ثانية. لا يُستخدم `iat` لإثبات إعادة المصادقة. حافظ على حصة الإرسال والمحاولات المشتركة، ولا تسجّل التوكن أو الرمز أو الأسرار. إثبات الهاتف الحالي يجيز خطوة التحقق الإضافية لهذه العملية فقط.
- يحدد أحدث تدقيق `USER_EMAIL_UPDATED` بداية الحماية المحلية لمدة 24 ساعة. يلزم سجل مستقل موثوق لأحداث Auth0 قبل تفعيل الاستعادة لتغطية تغير البريد خارج التطبيق وتغييره ثم إعادته.

## 18. Source manifest

الملخص يجمع قواعد الوثائق ويطبق بعضها على المشروع؛ لا يحل محل الأمثلة الكاملة. لم تُشغّل أمثلة التدريب أو تُختبر صلاحيتها على إصدارات المكتبات الحالية. أرقام الجلسات حسب أسماء ملفات الأرشيف؛ لا توجد فيه جلسات 10 أو 11 باسم مستقل.

- `docs/session-01-backend-foundations.html` — SHA-256 `58de967f56a718dbf40c8919db1fc202387ac9bb40715422369e94cf69b47697`
- `docs/session-02-sql-relational-database-design.html` — SHA-256 `ffdd64c502e454641fa7ae68b32530f25d8b3b4f9efcaab55ca83edca347bb15`
- `docs/session-03-nestjs-fundamentals.html` — SHA-256 `50ce1fbce4a4baead41d803fc34041bd63b79ebced2921286f1a8f4b3dda86cd`
- `docs/session-04-nestjs-in-practice.html` — SHA-256 `a85d2c17e26b33ab2b50b65f850c05cbdb7ea96d713dd0f5dcb8aa941c8540c7`
- `docs/session-05-auth-security.html` — SHA-256 `32b5b5b6fbe4df24854ddf7c34f32ed40c77914b05774ff7dc1e91d7d0383ba7`
- `docs/session-06-testing-and-backend-quality.html` — SHA-256 `2bea9c9d9a15bcd70cd484e08a6fa622390974fd308fecc3411b2023335c51bb`
- `docs/session-07-api-database-performance.html` — SHA-256 `cac2c0cb9137aa4b70daa35f7848415421a4491a91c37bd74d92aaf0aaec91fd`
- `docs/Session-08-Transactions-Migrations-and-Indexes.html` — SHA-256 `1454a66f6093436ee4d40c9922ad5931fc3e467f1a1078bd8dab09cf72a6f199`
- `docs/session-09-microservices-and-service-communication.html` — SHA-256 `838d0b0489002bb0dacf2183b1d0e5353801a379888bde0ea9284b81b8413cdd`
- `docs/session-12-building-an-ai-agent.html` — SHA-256 `1621fad323eb288b6b678fc36d9fa187aeb3cab4bf5897c2180cc4a0fbb579b8`
- `docs/session-13.html` — SHA-256 `9f37540489e48590fcd62b592ca205a42ca14f3d6097976a36a17e752a487e50`
- `docs/session-14-kafka-distributed-messaging.html` — SHA-256 `7805f4efd4e5c04c50ca0f8da0b525fec1da725df491520064acb6c17967def7`
- `docs/session-15-design-patterns.html` — SHA-256 `948624491fe716bef859c573ece7e4fdddd148ebc3b5b3f99e225ae673f77714`
- `docs/session-ai-for-software-engineers.html` — SHA-256 `fdf2226fd2f2d55c44dfc28782bcf228db7c7f6eb0bd6cca9eebd06f7adbc4ec`
- `docs/session-ci-cd-deployment-automation.html` — SHA-256 `a99db1a0257c01847b67b9fa54fed2883a418db274d21ad7696e33b6cf38cd27`
