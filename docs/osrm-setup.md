# Min-Ila — OSRM Setup (Development & Integration)

## الهدف والحالة الحالية

OSRM خدمة HTTP مستقلة عن NestJS لحساب المسافة عبر شبكة الطرق (بالمتر) والمدة التقديرية (بالثانية). يكفي تشغيلها على جهاز مطور واحد أو سيرفر مشترك آمن. لا يتطلب Backend تثبيت Docker على كل جهاز.

- نجحت اختبارات `RoutingService` التسعة باستخدام Vitest وMock.
- لم يُختبر محرك OSRM الفعلي أو دقة شبكة الطرق بعد.
- لا توجد تعديلات على ERD أو Migrations، ولا نضيف API عمومية للتوجيه.
- البيانات المحاكية للاختبارات فقط، ولا تُستخدم لتسعير الطلبات الحقيقية.

## 1. المتطلبات

نفّذ الأوامر التالية في **PowerShell** على جهاز يدعم Docker Desktop (Linux containers) ويعمل فيه Docker فعلياً. الأوامر ليست مخصصة لجهاز Windows 10 1709 غير المدعوم.

```powershell
docker version
docker info
```

سيعمل NestJS بالطريقة الحالية. لن ننقل PostgreSQL أو NestJS إلى Docker في هذه الخطوة.

## 2. تحميل بيانات طرق سوريا

المصدر: [Geofabrik / Syria](https://download.geofabrik.de/asia/syria/). الملف المطلوب هو `syria-latest.osm.pbf`. لا تستخدم ملف HDX GeoJSON بدلاً منه؛ الأول لشبكة الطرق والثاني لحدود المناطق.

نضع البيانات في مجلد مستقل **خارج مستودع Git**. الملفات الناتجة كبيرة وقابلة لإعادة التجهيز.

```powershell
$dataDir = Join-Path $env:USERPROFILE "min-ila-osrm"
New-Item -ItemType Directory -Force -Path $dataDir | Out-Null
Set-Location $dataDir

Invoke-WebRequest -UseBasicParsing -Uri "https://download.geofabrik.de/asia/syria-latest.osm.pbf" -OutFile "syria-latest.osm.pbf"
Get-Item "syria-latest.osm.pbf"
Get-FileHash "syria-latest.osm.pbf" -Algorithm SHA256
```

إذا تعذر التحميل، افتح صفحة المصدر وحمّل الملف نفسه وضعه في المجلد المذكور. احتفظ بنسخة الملف الأصلي وتاريخ إصدار البيانات من صفحة Geofabrik وتاريخ التحميل وSHA256 لضمان إمكانية إعادة نفس التجربة.

## 3. تجهيز محرك OSRM مرة واحدة

نعتمد MLD (Multi-Level Dijkstra) مع profile السيارة للـ MVP. نثبّت نسخة الصورة لتفادي اختلاف ملفات التشغيل بين إصدارات OSRM. الوسم أدناه موجود في [السجل الرسمي](https://github.com/project-osrm/osrm-backend/pkgs/container/osrm-backend) وقت إعداد هذا الدليل.

```powershell
$image = "ghcr.io/project-osrm/osrm-backend:v26.11.0-debian"
docker pull $image
if ($LASTEXITCODE -ne 0) { throw "Docker image pull failed" }
docker image inspect $image --format '{{index .RepoDigests 0}}'

docker run --rm -t --mount "type=bind,source=$dataDir,target=/data" $image osrm-extract -p /opt/car.lua /data/syria-latest.osm.pbf
if ($LASTEXITCODE -ne 0) { throw "Extract failed" }

docker run --rm -t --mount "type=bind,source=$dataDir,target=/data" $image osrm-partition /data/syria-latest.osrm
if ($LASTEXITCODE -ne 0) { throw "Partition failed" }

docker run --rm -t --mount "type=bind,source=$dataDir,target=/data" $image osrm-customize /data/syria-latest.osrm
if ($LASTEXITCODE -ne 0) { throw "Customize failed" }
```

- Extract: بناء شبكة الطرق من بيانات OSM باستخدام car profile.
- Partition: تقسيم الشبكة لتجهيز MLD.
- Customize: تجهيز أوزان التوجيه.
- احتفظ بجميع ملفات `syria-latest.osrm*` الناتجة، ولا تنقل ملفاً واحداً بمعزل عن البقية.
- لا تكمل على خطأ. راجع مخرجات الأمر والذاكرة ومساحة القرص ونسخة الصورة.

## 4. تشغيل السيرفر

شغّل الحاوية على المنفذ 5000 للنظام المحلي فقط، مع تحميل بيانات التوجيه للقراءة.

```powershell
docker run -d --name min-ila-osrm --restart unless-stopped -p 127.0.0.1:5000:5000 --mount "type=bind,source=$dataDir,target=/data,readonly" $image osrm-routed --algorithm mld /data/syria-latest.osrm
docker ps
docker logs --tail 50 min-ila-osrm
```

أوامر الاستخدام اليومي (لا حاجة لإعادة تجهيز البيانات عند كل تشغيل):

```powershell
docker stop min-ila-osrm
docker start min-ila-osrm
docker logs --tail 50 min-ila-osrm
```

إذا كانت حاوية بالاسم نفسه موجودة، استخدم start بعد التحقق منها بدلاً من إعادة run. إذا كان المنفذ 5000 مستخدماً، اختر منفذاً محلياً آخر ثم حدّث OSRM_BASE_URL بما يناسبه.

## 5. اختبار OSRM الفعلي

اختبر المحرك مباشرةً من نفس الجهاز قبل ربطه بـ NestJS. الإحداثيات التالية مثال اختباري في دمشق، وليست عناوين عملاء. استبدلها بنقطتين معروفتين على طرق صالحة إذا كانت غير قابلة للتوجيه.

```powershell
$url = "http://127.0.0.1:5000/route/v1/driving/36.2765,33.5138;36.2901,33.5212?overview=false&steps=false&alternatives=false&radiuses=200;200"
$result = Invoke-RestMethod -Uri $url -Method Get -TimeoutSec 15
$result.code
$result.routes[0] | Select-Object distance,duration
```

المتوقع في حالة نجاح المسار: `code = Ok`، ومسافة ومدة رقميتان غير سالبتين. القيمة الفعلية تعتمد على البيانات والـ profile. ترتيب الإحداثيات في OSRM هو longitude,latitude وليس العكس.

اختبر داخل منطقة، بين منطقتين، وبين محافظتين ضمن سوريا، ونقطة لا تجد طريقاً ضمن 200 متر. قارن النتائج بمواقع وطرق فعلية معروفة، وتحقق من جودة المسارات قبل استخدامها للتسعير. car profile لا يضمن ملاءمة الطريق لشاحنة نقل كبيرة أو مراعاة الإغلاقات غير المسجلة أو الظروف الأمنية الحالية.

## 6. ربط NestJS

في ملف `.env` المحلي للجهاز الذي يعمل عليه OSRM، أو لدى مطور يستخدم نفقاً محلياً:

```env
OSRM_BASE_URL=http://127.0.0.1:5000
```

بعد توفر سيرفر مشترك، يوضع عنوانه الداخلي الفعلي أو عنوان HTTPS المحمي بدلاً من localhost. لا تضع عنواناً وهمياً في إعدادات التشغيل.

إذا كان المطورون يعملون من أجهزة منفصلة، لا يشير localhost لديهم إلى جهاز زميلهم. يتم توفير الاتصال عبر شبكة خاصة أو نفق SSH مصرح به أو VPN؛ هذا الجزء يحتاج تنسيقاً مع مسؤول الاستضافة. لا تفتح منفذ 5000 للإنترنت مباشرة ولا تعتمد على public demo في التسعير. في النشر المشترك يحتاج المنفذ أو الوكيل إلى حماية ومراقبة وضوابط وصول حسب بنية الفريق.

الواجهة الداخلية التي تستخدمها الموديولات بعد الاتفاق:

```typescript
routingService.getRoute(
  { latitude: pickup.latitude, longitude: pickup.longitude },
  { latitude: delivery.latitude, longitude: delivery.longitude },
);
// Promise<{ distanceMeters: number; durationSeconds: number }>
```

- يتم التحقق من صحة العنوان وملكيته والتغطية بشكل مستقل قبل طلب التسعير.
- لا يؤكد نجاح route وجود تغطية. ولا يؤكد نجاح GeoJSON وجود route.
- Geography تُعيد المسافة بالمتر، وPricing مسؤول عن تحويل الوحدات وتطبيق قواعد التسعير وقرار zone عند وجود منطقتين مختلفتين.
- يُصدَّر RoutingService من GeographyModule عند الاتفاق مع Pricing على عقد التكامل. لا يُعاد تعريف الخدمة داخل Pricing.
- لا تقبل Orders سعراً نهائياً مبنياً على مسافة لم يتحقق منها الخادم. تُحفظ نتائج التسعير والعناوين التاريخية وفق العقد المتفق عليه.

## 7. أخطاء الخدمة واختبار التكامل

| حالة | سلوك RoutingService |
|---|---|
| إحداثيات خارج المجال أو غير رقمية | 400 INVALID_COORDINATES، دون اتصال |
| NoRoute أو NoSegment | 422 ROUTE_NOT_FOUND |
| Timeout أو فشل اتصال أو HTTP 429/5xx | إعادة محاولة ضمن الحد المسموح |
| فشل مستمر أو استجابة غير صحيحة | 503 ROUTING_UNAVAILABLE داخلياً |

Timeout لكل محاولة 5 ثوانٍ، محاولتان إجمالاً، وفاصل 250ms عند الخطأ العابر. لا نعيد محاولة 4xx الدائم. لا نستخدم المسافة الجوية أو مسافة ثابتة أو نتيجة Mock في التشغيل الحقيقي.

ملاحظة: فلتر الأخطاء المشترك يخفي تفاصيل أخطاء 5xx من العميل حالياً، مع الحفاظ على الحالة HTTP. أي تغيير لعقد الخطأ العام يحتاج تنسيقاً مع مسؤول Common/Orders/Pricing.

بعد ربط Pricing وOrders، نختبر المسار بنجاح من خلال API الفعلي المعتمد، ثم نتأكد من فشل التسعير المعتمد على المسافة عند إيقاف OSRM في بيئة اختبار معزولة. لا نضيف endpoint مؤقتاً في الإنتاج.

لتشغيل اختبارات الوحدة الحالية:
```cmd
npx vitest run project/src/geography/services/routing.service.spec.ts
```

## 8. التشغيل والصيانة

- احتفظ بتاريخ البيانات، إصدار الصورة وdigest وSHA256 للملف الأصلي.
- اقترح تحديثاً دورياً شهرياً مبدئياً، وأقرب عند تغييرات طرق مؤثرة، حسب احتياجات الفريق. يتم تحميل وتجهيز الإصدار الجديد في مجلد منفصل، ثم تشغيله تجريبياً قبل التحويل إليه. احتفظ بالنسخة السابقة للتراجع.
- لا تعدّل ملفات OSRM المستخدمة بواسطة حاوية تعمل. راقب CPU/RAM ومساحة القرص والـ latency ومعدلات 422 و503 والـ retries وحالة الحاوية. احذر من تسجيل إحداثيات العملاء في سجلات عناوين HTTP.
- راجع القيود الفعلية لمسارات مركبات النقل قبل الإطلاق.
- لا تضف بيانات الطريق الخام أو مخرجات التحضير إلى Git، ولا تنسخ بيانات العناوين الخاصة إلى خدمة عامة.
- Attribution: © OpenStreetMap contributors — [ODbL / copyright](https://www.openstreetmap.org/copyright). البيانات المستخرجة من Geofabrik. يجب الالتزام بشروط الترخيص والإسناد عند عرض أو توزيع البيانات ومشتقاتها، وإبقاء إسناد بيانات حدود المناطق (HDX) مستقلاً.

## المصادر

- [OSRM Quick Start](https://github.com/Project-OSRM/osrm-backend#quick-start)
- [OSRM 26.11.0](https://github.com/Project-OSRM/osrm-backend/releases/tag/v26.11.0)
- [OSRM HTTP API](https://github.com/Project-OSRM/osrm-backend/blob/master/docs/http.md)
- [Geofabrik Syria](https://download.geofabrik.de/asia/syria/)
- [Docker port publishing](https://docs.docker.com/engine/network/port-publishing/)
- [OpenStreetMap copyright and license](https://www.openstreetmap.org/copyright)

تمت مراجعة الأوامر وفق التوثيق الرسمي. التنفيذ الحقيقي لم يتم بعد على جهاز يدعم Docker، وبالتالي تبقى نتائج تجهيز البيانات والمسارات واستهلاك الموارد بحاجة إلى تحقق عملي.
