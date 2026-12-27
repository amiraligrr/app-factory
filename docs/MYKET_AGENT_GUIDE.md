# راهنمای ایجنت هوشمند انتشار در پنل توسعه‌دهندگان مایکت

> نسخهٔ مستند: ۲۰۲۶-۱۲-۲۷ — همهٔ مراحل زیر روی حساب واقعی پنل مایکت تست و تأیید شده است.
> این سند برای پیاده‌سازی یک ایجنت خودکار (Playwright + Node.js) نوشته شده است.

---

## ۱) معماری کلی و نکات امنیتی

پنل `https://developer.myket.ir` یک اپلیکیشن Angular است که با REST APIهای same-origin کار می‌کند:

- API اصلی: `https://developer.myket.ir/api/...`
- API آپلود فایل/تصویر (Raven): `https://developer.myket.ir/raven/...`
- احراز هویت: کوکی‌های نشست + هدر `X-XSRF-TOKEN` + هدرهای `Origin` و `Referer`

### امنیت
- رمز عبور را در کد یا فایل ذخیره نکنید؛ از متغیر محیطی یا مدیر رمز استفاده کنید.
- نشست را در یک Persistent Profile یا Cookie Jar با دسترسی `chmod 600` نگه دارید.
- هرگز Cookie، `myketAccessToken`، `XSRF-TOKEN` یا رمز را در لاگ چاپ نکنید.
- اگر پنل کد تأیید (OTP) خواست، ایجنت باید متوقف شود و از مالک بخواهد کد را وارد کند؛ دور زدن OTP را پیاده نکنید.
- قبل از هر عملیات ایجاد/ارسال، وضعیت فعلی اپ را بخوانید تا عملیات تکراری انجام نشود (Idempotency).

### مسیر اجرای پیشنهادی
1. Playwright با Chromium سیستمی (`/snap/bin/chromium`) و `--no-sandbox` برای ورود و دریافت کوکی‌ها.
2. استخراج کوکی‌ها با `context.cookies('https://developer.myket.ir')` و ذخیره در Cookie Jar امن.
3. انجام کل کارهای API و آپلودها با `fetch` نیتیو Node.js (سریع‌تر و پایدارتر از مرورگر؛ مخصوصاً برای TUS).
4. در صورت منقضی‌شدن نشست، دوباره با مرورگر لاگین کنید.

---

## ۲) ورود به پنل و ساخت Cookie Jar

### جریان UI ورود (تأییدشده)
1. `GET https://developer.myket.ir/fa/`
2. فیلد ایمیل (`input[type=email]` یا اولین `input`) را پر کنید و دکمهٔ «ادامه» را بزنید.
3. منتظر `input[type=password]` بمانید، رمز را وارد کنید و «ادامه/ورود» را بزنید.
4. اگر متن صفحه شامل «کد تایید / کد تأیید / رمز یکبار مصرف / OTP» بود، توقف و درخواست کد از مالک.
5. ورود موفق: URL به `/fa/dashboard` می‌رسد و دکمهٔ `#userMenuBtn` ایمیل کاربر را نشان می‌دهد.

نمونهٔ Playwright:

```js
const context = await chromium.launchPersistentContext('/tmp/opencode/myket-agent-profile', {
  headless: true,
  executablePath: '/snap/bin/chromium',
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
  viewport: { width: 1366, height: 950 },
  locale: 'fa-IR',
});
const page = context.pages()[0] || await context.newPage();
await page.goto('https://developer.myket.ir/fa/', { waitUntil: 'domcontentloaded' });
await page.locator('input[type="email"], input').first().fill(email);
await page.getByRole('button', { name: /ادامه|ورود/ }).first().click();
await page.waitForTimeout(3500);
await page.locator('input[type="password"]').first().fill(password);
await page.getByRole('button', { name: /ادامه|ورود/ }).first().click();
await page.waitForTimeout(5000);
const cookies = await context.cookies('https://developer.myket.ir');
fs.writeFileSync('/tmp/opencode/myket/cookies.json', JSON.stringify(cookies), { mode: 0o600 });
```

### استفاده از کوکی‌ها در Node fetch
کوکی‌های مهم: `myketAccessToken` (HttpOnly)، `XSRF-TOKEN` (قابل خواندن)، `accountId`، `secureId`.

```js
const cookieHeader = cookies.map(c => `${c.name}=${c.value}`).join('; ');
const xsrf = decodeURIComponent(cookies.find(c => c.name === 'XSRF-TOKEN')?.value || '');
const headers = {
  cookie: cookieHeader,
  'x-xsrf-token': xsrf,
  origin: 'https://developer.myket.ir',
  referer: 'https://developer.myket.ir/fa/applications',
  accept: 'application/json, text/plain, */*',
};
```

- فرمت پاسخ خطا: `{ code, messageCode, translatedMessage }`
- خطای `403 ApplicationNotAvailableToAccount` یعنی پکیج در این حساب نیست یا نشست معتبر نیست.

---

## ۳) شناسهٔ بسته (Package Name) و رزرو آن

### قوانین شناسه
الگوی معتبر (از ولیدیتور خود پنل):
```regex
^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z][a-zA-Z0-9_]*)+(?![\s\S])
```
- حداقل دو بخش با نقطه؛ هر بخش با حرف شروع شود؛ حروف کوچک/بزرگ مهم است.
- باید دقیقاً با `applicationId` داخل APK یکی باشد.

### بررسی تکراری‌بودن
```http
GET /api/applications/{packageName}/exist?lang=fa
```
پاسخ:
```json
{"isRepeated": false, "isOwnedByDeveloper": false, "message": "", "showTicketLink": true}
```

### رزرو شناسه (بدون APK)
```http
POST /api/applications?lang=fa
Content-Type: application/json

{"apkLink": null, "packageName": "ir.example.myapp"}
```
- پاسخ موفق: `{"code":200,"messageCode":"Successful","data":"ir.example.myapp"}`
- خطای تکراری: `messageCode: "ApplicationAlreadyExists"`
- **هشدار خود پنل:** «رزرو شناسه» فقط برای تست پرداخت پیش از انتشار توصیه می‌شود. برای انتشار واقعی، بهتر است ابتدا APK را آپلود کنید و با `apkLink` اپ را بسازید تا نسخهٔ پیش‌نویس هم ساخته شود.

پس از رزرو، وضعیت اپ `ReservedPackageName` است؛ این وضعیت تا بعد از «ارسال برای بررسی» هم ممکن است باقی بماند و به‌تنهایی نشانهٔ خطا نیست.

---

## ۴) آپلود APK (پروتکل TUS) و ساخت اپ

آپلود APK یک TUS resumable upload است:

### مرحلهٔ ساخت آپلود
```http
POST https://developer.myket.ir/raven/developers/apk
Tus-Resumable: 1.0.0
Upload-Length: <byte size>
Upload-Metadata: filename <base64(fileName)>,filetype <base64("application/vnd.android.package-archive")>
X-XSRF-TOKEN: <xsrf>
Cookie: <cookies>
```
پاسخ `201 Created` با هدر `Location: /raven/developers/apk/<uuid>`.

### مرحلهٔ ارسال تکه‌ها (PATCH)
- اندازهٔ تکهٔ خود پنل: `256000` بایت.
- برای هر تکه:
```http
PATCH https://developer.myket.ir/raven/developers/apk/<uuid>
Tus-Resumable: 1.0.0
Upload-Offset: <offset>
Content-Type: application/offset+octet-stream
X-XSRF-TOKEN: <xsrf>
Cookie: <cookies>

<bytes>
```
- پاسخ `204 No Content` با هدر `Upload-Offset` جدید.
- در **آخرین PATCH** هدر `Location` برمی‌گردد که آدرس نهایی فایل است:
  `https://resource.myket.ir/Uploads/<uuid>/<uuid>.apk`
- در خطاهای `409/423/5xx` یا خطای شبکه، با همان `Upload-Offset` دوباره تلاش کنید (رفتار retry خود پنل).

نمونهٔ تابع کامل در `docs/examples/myket/myket-lib.js` (`tusUpload`) موجود است. زمان واقعی آپلود ۸.۵ مگابایت: حدود ۲.۳ ثانیه.

### ساخت اپ با APK
```http
POST /api/applications?lang=fa
Content-Type: application/json

{"apkLink": "<Location نهایی TUS>", "packageName": null}
```
- پاسخ موفق: `data` برابر `packageName` استخراج‌شده از APK.
- اپ با وضعیت `ReservedPackageName` و یک Release پیش‌نویس (`editState: "JustCreated"`) ساخته می‌شود.
- برای بررسی Release: `GET /api/applications/{pkg}/releases/last?lang=fa`
- در صورت وجود اپ قبلی، پنل `ApplicationAlreadyExists` برمی‌گرداند؛ ابتدا `/exist` را چک کنید.

---

## ۵) آیکون و اطلاعات پایه

### آپلود تصویر (آیکون/اسکرین‌شات)
```http
POST https://developer.myket.ir/raven/api/images
Content-Type: multipart/form-data
X-XSRF-TOKEN: <xsrf>
Cookie: <cookies>

files[]=<binary image/png>
```
پاسخ:
```json
{"files":[{"url":"https://resource.myket.ir/Uploads/<uuid>/<uuid>.png", ...}]}
```
- نام فیلد دقیقاً `files[]` است (فرم `FormData` در Node: `form.append('files[]', new Blob([buf], {type:'image/png'}), 'icon.png')`).

### دسته‌بندی‌ها
```http
GET /api/categories?lang=fa
```
نمونهٔ شناسه‌های مهم:
| categoryId | نام |
|---|---|
| 4 | عکس و فیلم |
| 14 | ابزارهای کاربردی |
| 17 | کسب و کار |
| 20 | امور مالی |
| 6 | سیر و سفر |
| 11 | سرگرمی |
| 23 | سبک زندگی |
| 24 | آموزشی |
| 33 | پزشکی و سلامت |

### ذخیرهٔ اطلاعات پایه
```http
PUT /api/applications/{packageName}/?lang=fa
Content-Type: application/json

{
  "categoryId": 4,
  "iconLink": "https://resource.myket.ir/Uploads/.../icon.png",
  "translationInfos": [
    {"language": "Fa", "title": "نام فارسی", "description": "توضیحات فارسی..."},
    {"language": "En", "title": "English Title", "description": ""}
  ],
  "creatorEmail": "creator@example.com",
  "creatorSite": "https://amiraligrr.ir",
  "creatorPhone": "",
  "appStores": [{"storeId": 1, "price": 0}]
}
```
قوانین مهم فرم:
- `icon`، `category`، `fa_title` اجباری؛ `en_title` اجباری و بهتر است فقط حروف لاتین/فاصله باشد (از علائمی مثل `&` پرهیز کنید؛ مثال تأییدشده: `Sabk Saz` و `Travel Map and Journal`).
- `fa_description` و `en_description` هر کدام حداکثر ۱۰٬۰۰۰ کاراکتر؛ حداقل یکی باید پر باشد.
- آیکون: نسبت ۱:۱، ابعاد حداکثر ۳۰۰۰×۳۰۰۰ پیکسل.
- عنوان فارسی طولانی هم پذیرفته شد (مثلاً ۵۷ کاراکتر)، اما عنوان‌های کوتاه‌تر برای نمایش بهتر توصیه می‌شود.
- اپ‌های رایگان: `appStores: [{"storeId":1,"price":0}]` (پس از رایگان‌شدن امکان پولی‌کردن نیست).
- بعد از ذخیره، سرور `iconLink` را به CDN خودش (`https://assets.myket.ir/icons/...`) تبدیل می‌کند.
- توضیحات می‌تواند Markdown ساده داشته باشد؛ برای نمایش تمیزتر `**` و `#` را حذف کردیم و متن فارسی با ایموجی را نگه داشتیم.

---

## ۶) آپلود اسکرین‌شات‌ها

### شرایط پذیرش تصاویر
- حداقل ۳ تصویر
- نسبت ابعاد ۱۶:۹ یا ۹:۱۶ (مثلاً ۱۰۸۰×۱۹۲۰)
- حداکثر ابعاد ۳۰۰۰×۳۰۰۰ پیکسل
- حداکثر حجم هر تصویر ۳ مگابایت

### جریان
1. هر تصویر را با `/raven/api/images` آپلود کنید و URL بگیرید.
2. یکجا ثبت کنید:
```http
POST /api/applications/{packageName}/resources/screenshot?lang=fa
Content-Type: application/json

{
  "reorder": false,
  "items": [
    {"id": null, "resourceLink": "https://resource.myket.ir/Uploads/.../01.png", "action": "Add"},
    {"id": null, "resourceLink": "https://resource.myket.ir/Uploads/.../02.png", "action": "Add"}
  ]
}
```
- پاسخ موفق: `{"code":200,"messageCode":"Succeed","translatedMessage":"فایل با موفقیت به برنامه اضافه شد."}`
- ۱۰ اسکرین‌شات ۱۰۸۰×۱۹۲۰ با موفقیت پذیرفته شد.
- برای ویرایش/حذف/ترتیب‌دهی موجود: `GET /api/applications/{pkg}/resources?lang=fa` (فیلدهای `resourceId`، `resourcePath`، `resourceType: "ScreenShot"`)، سپس در همان endpoint با `action: "Delete"/"Edit"` و `reorder: true` و `id` موجود.
- ویدئو (اختیاری): `POST /api/applications/{pkg}/resources` با `{"resourceLink":"https://www.aparat.com/v/...","resourceType":"Video"}`.

---

## ۷) بررسی نهایی و ارسال برای انتشار

### گیت تأیید آمادگی
```http
GET /api/applications/{packageName}/can-send?lang=fa
```
پاسخ آماده:
```json
{"canSend": true, "errors": []}
```
خطاهای رایج:
- `HasNoAppMetaData`: اطلاعات پایه ناقص است
- `MissingMinimumScreenshot`: کمتر از ۳ اسکرین‌شات
- `HasNoRelease`: APK/نسخه ثبت نشده
- `MissingFinancialProfile` / `MissingProfile`: پروفایل تکمیل نیست

### ارسال نهایی
```http
PUT /api/applications/{packageName}/confirm?lang=fa
Content-Type: application/json

{"isManualPublish": false, "message": "", "attachments": []}
```
- `isManualPublish: false` یعنی بعد از تأیید، انتشار خودکار انجام شود؛ `true` یعنی انتشار دستی بعد از تأیید.
- `message` و `attachments` اختیاری‌اند (برای توضیح به بازبین).
- پاسخ موفق: `{"code":200,"messageCode":"Successful","translatedMessage":"عملیات با موفقیت انجام شد."}`
- پس از ارسال: `appState: "New"`، `editState: "WaitingForApproval"`، `totalState: "HasWaiting"` و وضعیت Release برابر «در حال بررسی توسط ادمین» می‌شود.
- زمان بررسی طبق پنل حداکثر ۳ روز کاری است؛ دوباره submit نکنید. برای پیگیری از همان `GET /api/applications/{pkg}/?lang=fa` و `/releases/last` استفاده کنید.

---

## ۸) کلید عمومی پرداخت درون‌برنامه‌ای و ساخت محصولات

### گرفتن کلید عمومی (Public Key)
⚠️ در `GET /api/applications/{pkg}/?lang=fa` بدون پارامتر `fields`، فیلد `publicKey` برنمی‌گردد. باید صریحاً درخواست شود:
```http
GET /api/applications/{pkg}/?fields=publicKey,defaultStoreInfo,hasInApp&lang=fa
```
یا در لیست:
```http
GET /api/applications?offset=0&limit=50&fields=applications(packageName,publicKey,appState),totalCount&lang=fa
```
- مقدار برگشتی یک کلید عمومی RSA 1024 بیتی به فرمت Base64 است (شروع با `MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQ...` و پایان `IDAQAB`).
- همین کلید در دکمهٔ «کلید عمومی» صفحهٔ محصولات درون‌برنامه‌ای پنل هم نمایش داده می‌شود.
- برای استفاده در اندروید، همان رشتهٔ Base64 (یا تبدیل به PEM با سطرهای ۶۴ کاراکتری و هدر `-----BEGIN PUBLIC KEY-----`) را در کد/سرور قرار دهید.
- کلید بلافاصله پس از ساخت اپ (حتی در وضعیت ReservedPackageName) در API موجود است.

### ساخت محصول درون‌برنامه‌ای (تک‌محصول)
```http
POST /api/applications/{packageName}/skus?lang=fa
Content-Type: application/json

{
  "skuStores": [{"storeId": 1, "price": 50000}],
  "skuTranslationInfo": [
    {"language": "Fa", "title": "نسخهٔ حرفه‌ای", "description": ""},
    {"language": "En", "title": "", "description": ""}
  ],
  "skuId": "pro_version",
  "type": "Product",
  "isActive": true
}
```
قوانین فرم (از سورس پنل):
- `skuId`: اجباری، یکتا (به حروف کوچک/بزرگ حساس)، الگو: `^[_a-zA-Z0-9][_a-zA-Z0-9\.\-]*$`
- `title`: اجباری، حداکثر ۵۰ کاراکتر
- `price`: عدد صحیح ریال، حداقل ۱٬۰۰۰ و مضرب ۱۰ (`/^\d*0$/`)؛ حداکثر عملی ۲٬۰۰۰٬۰۰۰٬۰۰۰ ریال
- `type`: برای محصول یک‌بارمصرف `"Product"` (نوع دیگر `"Subscription"` با فیلدهای اشتراک است)
- `isActive`: بولین

سایر endpointهای محصولات (session auth):
| عملیات | متد و مسیر |
|---|---|
| لیست محصولات | `GET /api/applications/{pkg}/skus?limit=20&offset=0&searchQuery=&justActive=false&skuId=&lang=fa` |
| جزئیات یک محصول | `GET /api/applications/{pkg}/skus/{skuId}?lang=fa` |
| ویرایش محصول | `PUT /api/applications/{pkg}/skus/{skuId}?lang=fa` |
| فعال/غیرفعال | `POST /api/applications/{pkg}/skus/{skuId}/toggle-state?lang=fa` با بدنه `{}` |
| بررسی یکتایی SKU | `GET /api/applications/{pkg}/skus/{skuId}/exist?lang=fa` |
| افزودن دسته‌ای | `POST /api/applications/{pkg}/skus/batch?lang=fa` |

نمونهٔ بدنهٔ ویرایش (از کد پنل): `{...sku, skuStores:[{storeId:1,price:...}], skuTranslationInfo:[{language:"Fa",title:"...",description:""},{language:"En",title:"",description:""}]}`.

### توکن اختصاصی برنامه و Partner API
- توکن برنامه از صفحهٔ `/fa/tokens?filter=packageName=<pkg>&tab=private` قابل ساخت است (دکمهٔ «توکن اختصاصی برنامه» در صفحهٔ محصولات).
- با توکن، Partner API رسمی مایکت با هدر `X-Access-Token` در دسترس است؛ مثلاً:
  - `GET /api/partners/applications/{pkg}/products?limit=1000&offset=0`
  - `POST /api/partners/applications/{pkg}/products/batch` با آرایه‌ای از `{skuId, farsiTitle, price}`
  - `PUT /api/partners/applications/{pkg}/products/{skuId}` با `{farsiTitle, price, isActive}`
  - انتشار نسخه: `PUT /api/partners/applications/{pkg}/release-bundle` و سپس آپلود و `commit`
- برای ساخت اپ جدید و گرفتن Public Key همچنان باید از نشست پنل (Cookie) استفاده کرد؛ Partner API این کارها را پوشش نمی‌دهد.

---

## ۹) نکات تجربی و دام‌ها (مهم)

1. **TUS در Chromium اسنپ:** آپلود مستقیم TUS از Chromium نصب‌شده با snap ممکن است PATCHها را ناقص/قطع کند. راه‌حل تأییدشده: TUS را با `fetch` نیتیو Node.js انجام دهید (کد در `docs/examples/myket/myket-lib.js`). برای Kubernetes/سرور مشابه هم قابل استفاده است.
2. **فایل‌های `/tmp` و snap:** Chromium اسنپ ممکن است فایل‌های `/tmp` را برای `setInputFiles` نبیند (حجم ۰). مسیر APK/تصاویر را از `~/Desktop/...` بدهید یا آپلود را با Node fetch انجام دهید.
3. **قفل Profile:** اگر دو پردازش هم‌زمان از یک Persistent Profile استفاده کنند، خطای `ProcessSingleton` می‌گیرید. برای هر ایجنت/پردازش یک پروفایل جدا بگذارید یا قبل از اجرا پردازش قبلی را ببندید.
4. **وضعیت‌ها:** `ReservedPackageName` تا لحظهٔ `confirm` هم می‌ماند؛ ملاک آمادگی `canSend: true` و وجود Release است. بعد از `confirm` وضعیت به `New / WaitingForApproval` تغییر می‌کند.
5. **Idempotency:** قبل از `POST /applications` حتماً `/exist` را چک کنید؛ قبل از آپلود اسکرین‌شات `/resources` را بخوانید؛ قبل از `confirm` `can-send` را چک کنید و اگر اپ در `WaitingForApproval` است دوباره ارسال نکنید.
6. **اعتبارسنجی محلی قبل از ارسال:** با `aapt2 dump badging app-release.apk` پکیج‌نیم و `targetSdkVersion` را چک کنید (مایکت Target SDK 34+ می‌خواهد؛ اپ‌های ما 35/37 بودند). ابعاد/حجم اسکرین‌شات‌ها را قبل از آپلود چک کنید.
7. **خطای 403:** اگر روی اپ تازه‌ساخته‌شده `ApplicationNotAvailableToAccount` گرفتید، یعنی یا اپ ساخته نشده یا با حساب دیگری ساخته شده؛ Cookie/حساب را بررسی کنید.
8. **توضیحات:** متن‌های قالب‌محور تکراری (مثل بخش‌های عمومی «خانه/ثبت/ویرایش») کیفیت پایین محسوب می‌شوند؛ در صورت امکان توضیحات را اختصاصی و مطابق قابلیت‌های واقعی اپ بنویسید. حداکثر ۱۰٬۰۰۰ کاراکتر.
9. **اسکرین‌شات تکراری:** فایل‌های تکراری (مثل `01.png` و `01-phone-home.png` یکسان) را دوباره آپلود نکنید؛ حداقل ۳ تصویر واقعاً متمایز و گویا از قابلیت‌های اصلی اپ بگذارید.
10. **کلید عمومی:** فراموش نکنید `fields=publicKey` را در Query بفرستید؛ در غیر این صورت پاسخ خالی است.
11. **محصولات درون‌برنامه‌ای:** قیمت باید مضرب ۱۰ و حداقل ۱۰۰۰ ریال باشد؛ SKU را قبل از ساخت در اپ پیاده‌سازی کرده باشید و برای تست خرید، اپ را در حالت رزرو/انتشار مناسب قرار دهید. ساخت SKU واقعی روی اپی که قابلیت خرید ندارد توصیه نمی‌شود.
12. **لاگ و گزارش:** در هر مرحله `stage` را ذخیره کنید (login/reserve/apk-upload/create/basic-info/screenshots/can-send/confirm/public-key/sku) تا عیب‌یابی و ادامهٔ کار از نقطهٔ شکست ممکن باشد.

---

## ۱۰) پروتکل خلاصه برای AI دیگر (قابل کپی)

```text
تو یک ایجنت انتشار مایکت هستی. برای هر اپ در پوشهٔ AppFactoryApps که در پنل نیست:
1) با Playwright (پروفایل جدا، Chromium /snap/bin/chromium) وارد developer.myket.ir شو؛ اگر OTP خواست توقف کن.
2) کوکی‌ها (myketAccessToken, XSRF-TOKEN) را بردار و با Node fetch + هدرهای Cookie/X-XSRF-TOKEN/Origin/Referer کار کن.
3) GET /api/applications/{pkg}/exist را چک کن؛ اگر false بود:
   - APK را با TUS به https://developer.myket.ir/raven/developers/apk آپلود کن (chunk=256000، Upload-Metadata با filename/filetype base64؛ Location نهایی PATCH آخر = apkLink).
   - POST /api/applications {apkLink, packageName:null} تا اپ و Release پیش‌نویس ساخته شود.
   (یا برای رزرو: POST /api/applications {apkLink:null, packageName})
4) آیکون را با POST multipart به /raven/api/images (فیلد files[]) آپلود کن و GET /api/categories را برای categoryId بگیر؛ سپس PUT /api/applications/{pkg}/?lang=fa با categoryId، iconLink، translationInfos Fa/En، creatorEmail/creatorSite/creatorPhone و appStores:[{storeId:1,price:0}].
5) هر اسکرین‌شات (حداقل ۳، 9:16 یا 16:9، حداکثر 3000px و 3MB) را با /raven/api/images آپلود کن و با POST /api/applications/{pkg}/resources/screenshot?lang=fa بدنه {reorder:false,items:[{id:null,resourceLink,action:"Add"}]} ثبت کن.
6) GET /api/applications/{pkg}/can-send?lang=fa تا canSend:true؛ سپس PUT /api/applications/{pkg}/confirm?lang=fa با {isManualPublish:false,message:"",attachments:[]}.
7) کلید عمومی را از GET /api/applications/{pkg}/?fields=publicKey,defaultStoreInfo,hasInApp&lang=fa بگیر.
8) برای محصول درون‌برنامه‌ای: POST /api/applications/{pkg}/skus?lang=fa با {skuStores:[{storeId:1,price}],skuTranslationInfo:[Fa title,En ""],skuId,type:"Product",isActive:true} (skuId یکتا با الگوی [_a-zA-Z0-9][_a-zA-Z0-9.\-]*، عنوان≤50، قیمت≥1000 و مضرب 10).
9) هرگز رمز/کوکی را لاگ نکن؛ قبل از ساخت/ارسال وضعیت را چک کن؛ در خطا 409/423/5xx آپلود TUS را با همان offset تکرار کن.
```

---

## ۱۱) فایل‌های مرجع
- نمونهٔ کد کارکردی: `docs/examples/myket/myket-lib.js` (ورود با کوکی، API، آپلود تصویر، TUS)
- نمونهٔ منطق انتشار: `docs/examples/myket/publish-lib.js`
- گزارش انتشار و کلیدهای عمومی: `docs/MYKET_PUBLISH_REPORT.md` و `docs/myket-publish-report.json`
