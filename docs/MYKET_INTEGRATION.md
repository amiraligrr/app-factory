# Myket Developer Integration (Official Partner API)

Research date: 2026-12-23 — sources: `https://myket.ir/docs/` and the live Myket Developer Panel (`https://developer.myket.ir`).

## What Myket officially supports (server-to-server)

Every endpoint below uses the **app-specific secret** `X-Access-Token` from the Myket Developer Panel → **Access Tokens** (`https://developer.myket.ir/fa/tokens`). The token must stay on a trusted server and must **never** be embedded in an APK or build workspace.

### 1. Publish a release (`release-bundle`)

Base: `https://developer.myket.ir/api/partners/applications/{PACKAGE_NAME}`

| Step | Method & path | Body / notes |
| --- | --- | --- |
| List bundles | `GET /release-bundle?status=&offset=&limit=` | status: `JustCreated`, `WaitingForApproval`, `Rejected`, `Approved`, `RolledBack`; limit 1–20 |
| Create/update bundle metadata | `PUT /release-bundle` | `{ "title": "...", "stagedRolloutPercent": 100, "translationInfos": [{ "description": "...", "language": "fa" }] }` |
| Upload APK | `PUT /release-bundle/upload` | `multipart/form-data` (max 500 MB); docs use an empty field name (`--form '=@app.apk'`) |
| Submit for review | `POST /release-bundle/commit` | `{ "isManualPublish": false, "message": "..." }` |
| Delete current bundle | `DELETE /release-bundle` | — |
| Cancel review | `DELETE /release-bundle/revert` | — |

`isManualPublish=false` publishes **after** Myket approval; `true` keeps it Ready-to-publish for manual release.

### 2. In-app products (`products`)

| Step | Method & path | Body / notes |
| --- | --- | --- |
| List | `GET /products?limit=1000&offset=0` | `limit ≤ 1000`, `offset` is page number |
| Create one | `POST /products` | `{ "skuId", "farsiTitle", "price", "isActive" }` |
| Batch create | `POST /products/batch` | Direct JSON array (1–200), **not** wrapped; atomic |
| Update | `PUT /products/{SKU_ID}` | Only changed fields |

Rules: SKU unique case-insensitively, case-sensitive at purchase time; `skuId ≤ 100`; `farsiTitle ≤ 150`; `price` in rials, integer between `1,000` and `2,000,000,000`; `isActive` defaults false on create. Subscriptions are **not** supported by Myket; only consumable / non-consumable.

### 3. Purchase verification & consumable support

- Verify: `POST /api/partners/applications/{PACKAGE_NAME}/purchases/products/{SKU_ID}/verify` with `{ "tokenId": "..." }`.
  Response includes `purchaseTime`, `purchaseState` (0 = success), `consumptionState` (0 = not consumed), `developerPayload`, `kind`.
- Consume (support/exception cases only): `PUT /api/partners/applications/{PACKAGE_NAME}/purchases/products/{SKU_ID}/tokens/{TOKEN}/consume`. Do not consume non-consumables.
- Client SDK: `ir.myket:billing:2.3` from `https://maven.myket.ir`, requires manifest placeholders `marketApplicationId=ir.mservices.market`, `marketBindAddress=ir.mservices.market.InAppBillingService.BIND`, `marketPermission=$marketApplicationId.BILLING`, `IAB_PUBLIC_KEY`, plus the per-app **billing public key** from the Developer Panel.

## What is NOT available through the official API

- **Creating or reserving a new app/package** in Myket (`Reserve identifier` / first APK upload) is a **Developer Panel UI** action. There is no documented public Partner API endpoint for it.
- **Reading the app-specific billing public key** is also panel-only.
- Owner login to the panel can require email/phone **2FA OTP**; the panel is an Angular SPA and not a public API.

Therefore a fully unattended "zero-to-live" flow needs one of:

1. Owner creates/reserves each app in the panel once and supplies its **X-Access-Token** + **billing public key** (then products, release upload, review submission, verification and monitoring are fully API-automatable); or
2. Logged-in owner browser session automation via Playwright/Chromium for the panel-only steps (with owner present for 2FA/OTP and final submission approval).

## AppFactory implementation (added)

Backend module: `backend/src/myket/client.ts` — encrypted per-package credentials and official API calls:

- `GET /api/myket/status` — capabilities, configured packages (never reveals tokens/keys), documented limitations.
- `PUT /api/myket/apps/:package` — save encrypted `accessToken` and/or `billingPublicKey`; optional `test:true` validates the token via products list.
- `GET /api/myket/apps/:package/products` — list products.
- `POST /api/myket/apps/:package/products/sync` — create/update products (`create` uses `/products/batch`, existing products use `PUT`; atomic validation before any call).
- `POST /api/myket/apps/:package/publish` — uploads release bundle metadata + APK and commits to review. **Requires explicit `approved: true`**; defaults to `isManualPublish = true` unless `myket.autoSubmitForReview` is enabled.
- `POST /api/myket/apps/:package/purchases/verify` — server-side purchase verification.

Credentials are stored encrypted in AppFactory `secrets.json` (`myketAppTokens`, `myketBillingKeys` maps) and are never written to build workspaces, APKs or Telegram.

## Publishing rules to respect

- All digital in-app payments on Myket must use Myket's payment channel; never direct users outside the app for digital goods.
- Free apps cannot later become paid; price parity across stores; provide a free portion of content.
- Review takes up to 3 business days; all apps require review. Final submit/release must have explicit owner approval.
- Tapsell remains independent of ARION internal ads; do not fake rewarded-video rewards.

## Next step needed from owner

Provide either the Myket panel login (and be available for the 2FA OTP) or, per app:

- package name
- `X-Access-Token` from `https://developer.myket.ir/fa/tokens`
- billing public key from the app page in the panel

Once provided, AppFactory can sync products, upload the release APK, submit it for review, and verify purchases automatically.
