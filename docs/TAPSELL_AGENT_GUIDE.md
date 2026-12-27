# راهنمای ایجنت تپسل (پنل ناشرین) + راه‌اندازی تبلیغ‌گاه‌ها و SDK

> نسخهٔ مستند: ۲۰۲۶-۱۲-۲۷ — همهٔ مراحل روی حساب واقعی تست شده است.
> این سند مکمل `MYKET_AGENT_GUIDE.md` است و برای پیاده‌سازی ایجنت خودکار تپسل و اتصال SDK اندروید نوشته شده است.

---

## ۱) نکتهٔ مهم: پنل واقعی کجاست؟

- پنل ناشرین تپسل الان **`https://app.tapsell.ir`** است (SPA جدید Angular، نسخهٔ `1.117.2`).
- `https://dashboard.tapsell.ir` دیگر کار نمی‌کند (در زمان تست: TLS نامعتبر/404 از ingress). لینک‌های قدیمی داخل صفحهٔ accounts به dashboard اشاره می‌کنند؛ از آن‌ها استفاده نکنید.
- برای ورود، **از خود `https://app.tapsell.ir/` شروع کنید** تا به `https://accounts.tapsell.ir/?redirect=https%3A%2F%2Fapp.tapsell.ir%2F` هدایت شوید. اگر مستقیم `accounts.tapsell.ir/login` را باز کنید، بعد از ورود به dashboard خراب هدایت می‌شوید.
- حساب کاربری از طریق SSO مشترک (`accounts.tapsell.ir` + iframe `auth-client.tapsell.ir`) احراز هویت می‌شود و توکن به‌صورت `Authorization: Bearer <token>` در درخواست‌های `panel-api-mediation.tapsell.ir` استفاده می‌شود.

## ۲) ورود و کپچا (ARCaptcha)

- بعد از submit فرم ایمیل/رمز، پازل کشیدنی **ARCaptcha** («با کشیدن فلش پازل رو درست کن») نمایش داده می‌شود.
- **این کپچا را دور نزنید / به‌صورت خودکار حل نکنید.** راهکار درست و پایدار:
  1. یک بار مرورگر را **headed** (`headless: false`) روی نمایشگر کاربر باز کنید (پروفایل پایدار مثل `/tmp/opencode/tapsell-agent-me`).
  2. ایمیل/رمز را از متغیر محیطی پر کنید و دکمهٔ ورود را بزنید.
  3. از کاربر بخواهید خودش فلش پازل را بکشد و ورود را کامل کند.
  4. اسکریپت تا رسیدن به `https://app.tapsell.ir/...` صبر کند، سپس `context.storageState()` و کوکی‌ها را با `chmod 600` ذخیره کند و مرورگر را ببندد.
  5. از این به بعد همان پروفایل/state برای کارهای خودکار کافی است (SSO توکن را در iframe/localStorage همگام می‌کند).
- نمونهٔ کارکردی: `docs/examples/tapsell/human-login.js`.
- در محیط این دستگاه، headed با `/snap/bin/chromium` روی `DISPLAY=:0` / Wayland کار کرد. برای تست‌های بعدی headless با همان Persistent Profile کار می‌کند.

### گرفتن Bearer Token برای API
توکن در localStorage معمولی دیده نمی‌شود (SSO آن را در حافظه/IndexedDB همگام می‌کند). ساده‌ترین راه قابل اتکا:
- در Playwright یک بار `https://app.tapsell.ir/apps` را باز کنید و هدر `Authorization` درخواست‌های `panel-api-mediation.tapsell.ir` را با `page.on('request')` بگیرید (فقط در حافظهٔ پردازش؛ هرگز لاگ/ذخیره نکنید).
- با همان `Bearer ...` می‌توانید مستقیم با `fetch` نیتیو Node.js به APIها درخواست بزنید (نمونه: `docs/examples/tapsell/tapsell-api.js`).

> هشدار امنیتی: `appKey` (کلید تپسل) در APK قرار می‌گیرد اما توکن Bearer نشست شماست؛ توکن/کوکی/رمز را در فایل یا لاگ ذخیره نکنید.

---

## ۳) APIهای تأییدشدهٔ پنل ناشرین

Base API: `https://panel-api-mediation.tapsell.ir`
هدرها: `Authorization: Bearer <token>`، `Accept: application/json`، برای POST/PUT `Content-Type: application/json`.
پاسخ‌ها معمولاً JSON مستقیم هستند (بدون wrapper).

### ۳.۱ لیست اپ‌ها
```http
GET /user/api/v2/app?startDate=2026-12-20T20:30:00.000Z&endDate=2026-12-27T20:29:59.999Z&page=0&size=100
```
- `startDate` و `endDate` لازم‌اند (ISO).
- ساختار پاسخ: `{ content: [ { info: { id, name, packageName, logoUrl, status, adNetworkStatus, sdkVersion }, stats: {...} } ] }`.

### ۳.۲ آپلود لوگوی اپ
```http
POST https://webapi-v2.tapsell.ir/web/user/file/
Authorization: Bearer <token>
Content-Type: multipart/form-data

file=<binary image/png|image/jpeg>
category=APP_LOGO
```
- پاسخ: `{"url":"https://cdn.mediaffic.ir/tapsell-app/panel/app_logo/.../xxx.png"}`
- محدودیت‌ها (از کد پنل): فقط `image/jpeg` یا `image/png`، حجم حداکثر **۵۰ کیلوبایت**. برای آیکون‌های ۵۱۲×۵۱۲ با `PIL` کوانتایز/بهینه کنید (یا ۲۵۶×۲۵۶). نمونه‌ها در `docs/examples/tapsell/icons/`.
- نکته: آپلود با `fetch` نیتیو Node (FormData + Blob) ساده‌ترین راه است؛ چون Chromium اسنپ در این دستگاه نمی‌تواند فایل‌های میزبان را از طریق FileReader بخواند (`FileReader` خطای دسترسی می‌دهد). اگر مجبور به استفاده از UI هستید، فایل را در حافظه با `new File([bytes], ...)` و `DataTransfer` داخل صفحه بسازید و به input بدهید.

### ۳.۳ ساخت اپ
```http
POST /user/api/v2/app
Content-Type: application/json

{
  "logoUrl": "https://cdn.mediaffic.ir/tapsell-app/panel/app_logo/.../xxx.png",
  "name": "نام اپ",
  "packageName": "ir.example.app",
  "platform": "Android",
  "zones": []
}
```
- پاسخ: `{"name":"...","id":"<uuid>"}`
- `platform` یکی از: `Android`، `Unity`، `ReactNative`، `Flutter`، `Cordova`، `B4A`، `IOS`.
- ساخت اپ در این پنل نیاز به وجود اپ در کافه‌بازار/گوگل‌پلی ندارد (فرم هم همین را می‌گوید)؛ اما اگر پکیج در کافه‌بازار باشد، فرم UI نام/آیکون را خودکار پیشنهاد می‌دهد.
- بعد از ساخت، اپ معمولاً بلافاصله `ACTIVE` است.

### ۳.۴ جزئیات اپ + کلید تپسل (appKey) + لیست زون‌ها
```http
GET /user/api/v2/app/{appId}
```
پاسخ شامل:
```json
{
  "id": "uuid",
  "name": "نام اپ",
  "packageName": "ir.example.app",
  "platform": "Android",
  "logoUrl": "...",
  "secretKey": "<کلید ۷۰ کاراکتری تپسل / appKey>",
  "zones": [
    {"id":"...", "name":"بنر استاندارد", "status":"ACTIVE", "type":"STANDARD_BANNER"}
  ]
}
```
- `secretKey` همان «کلید تپسل» است که در SDK/Manifest استفاده می‌شود و در صفحهٔ جزئیات اپ پنل هم نمایش داده می‌شود.
- ویرایش اپ: `PUT /user/api/v2/app/{appId}` با بدنهٔ `{logoUrl, name, packageName, platform}`.

### ۳.۵ ساخت تبلیغ‌گاه (Zone)
```http
POST /user/api/v2/zone
Content-Type: application/json

{
  "appId": "<uuid>",
  "zones": [
    {"name": "بنر استاندارد", "mediaTypes": ["BANNER"], "type": "BANNER"},
    {"name": "بنر همسان", "mediaTypes": ["BANNER"], "type": "NATIVE"},
    {"name": "ویدیو جایزه‌ای", "mediaTypes": ["VIDEO"], "type": "REWARDED"}
  ]
}
```
- پاسخ نمونه: `["6b30f42c...", "...", "..."]` (آرایهٔ Zone IDها به همان ترتیب). می‌توانید چند زون را در یک درخواست بسازید.
- جدول کامل انواع زون (از منبع پنل):

| نوع در پنل | `type` ارسالی | `mediaTypes` | نوع برگشتی در جزئیات اپ | کاربرد |
|---|---|---|---|---|
| ویدیو جایزه‌ای (Reward based) | `REWARDED` | `["VIDEO"]` | `REWARDED_VIDEO` | پاداش اختیاری به کاربر |
| آنی ویدئو (Interstitial video) | `INTERSTITIAL` | `["VIDEO"]` | `INTERSTITIAL_VIDEO` | تمام‌صفحه بین جریان‌ها |
| ویدیو پیش‌نمایشی (Pre-roll) | `PRE_ROLL` | `["VIDEO"]` | `PRE_ROLL_VIDEO` | ویدیو قبل از محتوا |
| ویدیو همسان (Native video) | `NATIVE` | `["VIDEO"]` | `NATIVE_VIDEO` | ویدیو در فید |
| بنر استاندارد (Standard banner) | `BANNER` | `["BANNER"]` | `STANDARD_BANNER` | بنر پایین/بالای صفحه |
| بنر آنی (Interstitial banner) | `INTERSTITIAL` | `["BANNER"]` | `INTERSTITIAL_BANNER` | بنر تمام‌صفحه |
| بنر همسان (Native banner) | `NATIVE` | `["BANNER"]` | `NATIVE_BANNER` | کارت تبلیغاتی در فید |

- لیست زون‌ها: `GET /user/api/v2/zone/{appId}?startDate=<ms>&endDate=<ms>&page=0&size=15` (بدون `startDate`/`endDate` خطای 400 می‌دهد). برای دیدن سریع زون‌ها می‌توانید از `GET /user/api/v2/app/{appId}` استفاده کنید.
- ویرایش زون: `PUT /user/api/v2/zone/{zoneId}?appId={appId}` با بدنهٔ JSON.
- تغییر وضعیت زون: `PUT /user/api/v2/zone/{zoneId}/status?appId={appId}` با بدنهٔ JSON (فعال/غیرفعال/حالت تست؛ از UI پنل هم قابل انجام است).
- حالت تست هر زون (Test Mode) برای توسعه استفاده می‌شود؛ قبل از انتشار نهایی در استور خاموشش کنید.

---

## ۴) راه‌حل پیاده‌سازی تبلیغات در اپ‌های اندروید (Tapsell Mediation SDK)

> مرجع: مستندات رسمی `https://developer.tapsell.ir/fa/docs/sdk/` (نسخهٔ ۱.۳ در زمان نوشتن دیگر به‌روزرسانی نمی‌شود؛ نسخهٔ ۱.۴ بتا است. نسخهٔ سازگار را از جدول compatibility-matrix انتخاب کنید).
> قالب فعلی AppFactory فقط یک `TapsellAdSlot` نمایشی/placeholder دارد و SDK واقعی را صدا نمی‌زند؛ برای نمایش واقعی تبلیغ باید مراحل زیر در قالب/اپ اعمال شود.

### ۴.۱ مخزن و وابستگی‌ها
در `settings.gradle.kts`:
```kotlin
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        maven { url = uri("https://maven.tapsell.ir") }
        google()
        mavenCentral()
    }
}
```
در `app/build.gradle.kts`:
```kotlin
dependencies {
    implementation("ir.tapsell:tapsell:$tapsellVersion")
    implementation("ir.tapsell.mediation.adapter:legacy:$tapsellVersion")
}
```
- `tapsellVersion` را از مستندات رسمی همان نسخه بردارید.
- Manifest placeholder برای App Key (طبق مستندات):
```kotlin
android {
    defaultConfig {
        addManifestPlaceholders(mapOf("TapsellMediationAppKey" to BuildConfig.TAPSELL_APP_KEY))
    }
}
```
- مجوز Android 13+ در `AndroidManifest.xml`:
```xml
<uses-permission android:name="com.google.android.gms.permission.AD_ID" />
```
- مقداردهی اولیه (یک بار در Application/Activity اصلی) و رضایت کاربر:
```kotlin
import ir.tapsell.mediation.Tapsell

Tapsell.setInitializationListener {
    // initialization completed
}
Tapsell.setUserConsent(activity, true) // بر اساس رضایت کاربر/سیاست حریم خصوصی
```

### ۴.۲ اتصال به BuildConfigهای AppFactory
AppFactory این چهار فیلد را در `BuildConfig` تزریق می‌کند (اگر در `providerSecrets` موجود باشند):
- `BuildConfig.TAPSELL_APP_KEY`
- `BuildConfig.TAPSELL_BANNER_ZONE_ID`
- `BuildConfig.TAPSELL_NATIVE_ZONE_ID`
- `BuildConfig.TAPSELL_REWARDED_ZONE_ID`

برای این ۵ اپ، درخواست‌های AppFactory پاسخ داده شدند و این مقادیر در `providerSecrets` ذخیره‌اند. بنابراین **ساخت بعدی/نسخهٔ بعدی اپ** این فیلدها را خواهد داشت؛ اپ‌های قبلی که در استور منتشر شده‌اند تا وقتی با Build جدید (شامل SDK و کلیدها) به‌روزرسانی نشوند تبلیغ نشان نمی‌دهند.

### ۴.۳ بنر استاندارد (Standard Banner)
```kotlin
import ir.tapsell.mediation.Tapsell
import ir.tapsell.mediation.ad.AdStateListener
import ir.tapsell.mediation.ad.request.BannerSize
import ir.tapsell.mediation.ad.request.RequestResultListener
import ir.tapsell.mediation.ad.views.banner.BannerContainer

// در Layout: <ir.tapsell.mediation.ad.views.banner.BannerContainer ... />
Tapsell.requestBannerAd(
    BuildConfig.TAPSELL_BANNER_ZONE_ID,
    BannerSize.BANNER_320_50, // یا BANNER_ADAPTIVE
    object : RequestResultListener {
        override fun onSuccess(adId: String) {
            Tapsell.showBannerAd(
                adId,
                bannerContainer,           // BannerContainer
                activity,
                object : AdStateListener.Banner {
                    override fun onAdImpression() {}
                    override fun onAdClicked() {}
                    override fun onAdFailed(message: String) {}
                }
            )
        }
        override fun onFailure(message: String) { /* no fill */ }
    }
)
// در onDestroy: Tapsell.destroyBannerAd(adId)
```
در Jetpack Compose می‌توانید `BannerContainer` را با `AndroidView` میزبان کنید و چرخهٔ request/show/destroy را با `DisposableEffect` مدیریت کنید.

### ۴.۴ ویدیو جایزه‌ای (Rewarded)
```kotlin
Tapsell.requestRewardedAd(BuildConfig.TAPSELL_REWARDED_ZONE_ID, object : RequestResultListener {
    override fun onSuccess(adId: String) { pendingRewardedAdId = adId }
    override fun onFailure(message: String) { /* no fill */ }
})

// وقتی کاربر دکمهٔ دریافت جایزه/قابلیت را زد:
Tapsell.showRewardedAd(
    pendingRewardedAdId,
    activity,
    object : AdStateListener.Rewarded {
        override fun onAdImpression() {}
        override fun onAdClicked() {}
        override fun onRewarded() { /* اعطای جایزه واقعی */ }
        override fun onAdClosed(completionState: AdShowCompletionState) { pendingRewardedAdId = null }
        override fun onAdFailed(message: String) {}
    }
)
```
- `onRewarded()` فقط بعد از تماشای کامل و تأیید SDK صدا زده می‌شود؛ منطق جایزه را به آن گره بزنید.
- جایزه باید واقعی و متناسب باشد و هرگز قابلیت اصلی آفلاین اپ را قفل نکنید (سیاست‌های تپسل و تجربهٔ کاربر).

### ۴.۵ بنر همسان (Native Banner)
- در Layout یک `NativeAdViewContainer` با ویوهای `ImageView` (لوگو)، `TextView` (عنوان/توضیح/اسپانسری)، `Button` (CTA) و `FrameLayout` (مدیا) بسازید و با `NativeAdView.Builder(...)` به هم وصل کنید؛ سپس:
```kotlin
Tapsell.requestNativeAd(BuildConfig.TAPSELL_NATIVE_ZONE_ID, object : RequestResultListener {
    override fun onSuccess(adId: String) {
        // NativeAdView.Builder(container).withTitle(...).withLogo(...)...build()
        // Tapsell.showNativeAd(adId, nativeAdView, activity, listener)
    }
    override fun onFailure(message: String) {}
})
```
- برای شروع سریع‌تر، می‌توانید اول فقط بنر استاندارد + ویدیو جایزه‌ای را فعال کنید و بنر همسان را بعداً با یک لِی‌اوت اختصاصی اضافه کنید (Zone ID آن ساخته شده و آماده است).

### ۴.۶ چیدمان تبلیغ‌گاه‌ها در این ۵ اپ (پیشنهاد)
| اپ | بنر استاندارد | بنر همسان | ویدیو جایزه‌ای |
|---|---|---|---|
| سبک ساز | پایین صفحهٔ خانه/نتیجه فشرده‌سازی | بین آیتم‌های تاریخچه یا کارت پیش‌تنظیم‌ها | باز کردن پردازش گروهی بیشتر/حذف محدودیت تعداد در هر نوبت |
| سندنویس | پایین ویرایشگر/لیست اسناد | بین کارت‌های اسناد | خروجی بدون واترمارک/قابلیت قالب پیشرفته |
| نقشه و دفتر سفر | پایین صفحهٔ نقشه/دفتر | بین نقاط دیدنی یا سفرها | دانلود بستهٔ شهر بعدی / گزارش کامل |
| خرج سفر | پایین لیست هزینه‌ها | بین سفرها/رویدادها | خروجی PDF/CSV بدون محدودیت یا گزارش کامل |
| همراه دارو | پایین صفحهٔ اصلی | بین کارت‌های دارو/گزارش | کارت خلاصهٔ کامل یا پشتیبان‌گیری ابری اختیاری |

اصول: روی اسپلش/صفحهٔ بارگذاری تبلیغ نگذارید؛ تبلیغ نباید دکمهٔ اصلی یا محتوای اپ را بپوشاند؛ فاصلهٔ نمایش‌ها را رعایت کنید؛ متن‌ها/دکمه‌ها با RTL هماهنگ باشند.

---

## ۵) پروتکل خلاصه برای AI دیگر (قابل کپی)

```text
تو ایجنت انتشار تپسل هستی. پنل واقعی: https://app.tapsell.ir (نه dashboard.tapsell.ir که خراب است).
1) ورود: Playwright headed با پروفایل جدا، باز کردن https://app.tapsell.ir/ تا ریدایرکت به accounts.tapsell.ir/?redirect=...؛ ایمیل/رمز را پر کن و از کاربر بخواه پازل ARCaptcha را خودش بکشد (کپچا را دور نزن). بعد از رسیدن به /dashboard یا /apps، storageState و کوکی‌ها را با chmod 600 ذخیره کن.
2) توکن: با headless و همان پروفایل صفحه /apps را باز کن و هدر Authorization (Bearer) درخواست‌های panel-api-mediation.tapsell.ir را در حافظه بگیر (لاگ نکن).
3) لیست اپ‌ها: GET https://panel-api-mediation.tapsell.ir/user/api/v2/app?startDate=...&endDate=...&page=0&size=100
4) لوگو: POST https://webapi-v2.tapsell.ir/web/user/file/ (multipart: file + category=APP_LOGO) — فقط png/jpeg و حداکثر 50KB؛ خروجی url.
5) ساخت اپ: POST /user/api/v2/app با {logoUrl,name,packageName,platform:"Android",zones:[]} → id
6) ساخت زون‌ها: POST /user/api/v2/zone با {appId,zones:[{name,mediaTypes:["BANNER"],type:"BANNER"},{name,mediaTypes:["BANNER"],type:"NATIVE"},{name,mediaTypes:["VIDEO"],type:"REWARDED"}]}
7) جزئیات و کلیدها: GET /user/api/v2/app/{id} → secretKey (appKey) + zones (id/type/status)
8) نتایج را در AppFactory به‌صورت providerSecrets[pkg:tapsell] = {appKey,bannerZoneId,nativeZoneId,rewardedZoneId} ثبت کن تا BuildConfig تزریق شود.
9) SDK: طبق مستندات developer.tapsell.ir/fa/docs/sdk (maven.tapsell.ir، ir.tapsell:tapsell، AD_ID، Tapsell.setInitializationListener) بنر/نیتیو/ریوارد را با Zone IDها پیاده کن. قالب فعلی TapsellAdSlot فقط placeholder است.
```

---

## ۶) فایل‌های مرجع
- گزارش اپ‌ها، کلیدها و Zone IDها: `docs/TAPSELL_PUBLISH_REPORT.md` و `docs/tapsell-report.json`
- اسکریپت‌های نمونه: `docs/examples/tapsell/`
  - `human-login.js` — ورود با حل دستی پازل
  - `tapsell-api.js` — گرفتن توکن در حافظه + فراخوانی API
  - `add-app.js` — افزودن اپ از UI (با ترفند DataTransfer برای آیکون)
  - `batch-add.js` — افزودن گروهی اپ‌ها + ساخت زون‌ها با API
  - `icons/` — آیکون‌های فشرده‌شدهٔ زیر ۵۰KB
