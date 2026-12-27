# ARION Integration Guide & Rulebook for AppFactory

This document is the complete connection guide and strict rulebook for the
AppFactory ↔ ARION ecosystem. It covers how AppFactory registers generated
Android apps in ARION, what is injected into every APK, what the coding agent
must preserve, how apps with their own server/backend integrate, and how to
verify everything end to end.

> Related canonical references:
> - ARION → Apps → application → **AI integration instructions** (`GET /api/v1/apps/{id}/ai-instructions`)
> - ARION repo: `docs/AI_IMPLEMENTATION.md`, `docs/SDK_DOCUMENTATION.md`,
>   `docs/IDENTITY_AND_SSO.md`, `docs/INTEGRATION_RULES.md`, `docs/openapi.yaml`
> - AppFactory template: `templates/android/` (includes `app/libs/arion-sdk.aar`)

---

## 1. Non-negotiable rules (read first)

1. **Secrets never enter an APK or a build workspace.**
   - AppFactory stores the single ARION owner username/password AES-256-GCM
     encrypted in `~/.config/appfactory/secrets.json` (mode 0600).
   - Only the ARION **public client key** (`arion_pk_…`), App ID (`app_…`),
     API base URL, OAuth redirect URI, and public OAuth `client_id`
     (`arion_app_<app_id>`) are injected into generated apps.
   - Never write owner credentials, owner cookies/CSRF tokens, database
     passwords, `.env` values, or OAuth client secrets into source, resources,
     BuildConfig, logs, APK metadata, Telegram messages, or exported app docs.
2. **Three strict auth domains never mix.**
   - Owner: `arion_session` cookie + `X-CSRF-Token` → `/auth/*`, `/apps/*`,
     `/schemas/*`, `/identity/*`, etc. Used **only by AppFactory's backend**.
   - App client: `X-ARION-Key: arion_pk_…` → `/sdk/*` only. Used by every
     connected app.
   - End user: `arion_user_session` cookie + CSRF or OAuth bearer token,
     issued through **Login with ARION**.
3. **Every generated app is an ARION app.**
   - A unique ARION app is created/reused per Android `packageName` (one app
     per package). No duplicate apps per rebuild.
   - The build fails clearly if `arion.enabled=true` and auto-registration is
     enabled but ARION registration cannot complete.
4. **OAuth is Authorization Code + PKCE S256 only.**
   - All Android clients are public clients. **No client secret exists in any
     APK or SDK.**
   - Default redirect URI is exactly
     `arion-<lowercase-packageName>://oauth/callback`.
   - Manifest must declare `launchMode="singleTask"` and the exact
     `VIEW`/`DEFAULT`/`BROWSABLE` intent-filter. `MainActivity` must forward
     `onCreate` and `onNewIntent` intents to `ARIONIdentity.handleRedirect(intent)`.
   - Never build a custom ARION phone/password form. Never bypass PKCE, never
     accept arbitrary redirect URIs, never use implicit flow.
5. **Daily app opens and sessions are mandatory.**
   - Android SDK: keep `autoTrackAppOpen = true` and
     `autoTrackSessions = true`. The SDK automatically emits `app_open`,
     `app_close`, `session_start`, `session_end`. Never disable these and never
     emit manual duplicate `app_open` events.
   - Apps with their own server/backend/sub-admin panel: keep your own logs,
     **and additionally** forward daily `app_open` to ARION using
     `POST /api/v1/sdk/app-open` (idempotent by `event_id`) or
     `POST /api/v1/sdk/events`. ARION Analytics calculates daily app opens and
     active users from these events.
6. **Key actions must be recorded as validated records.**
   - AppFactory provisions the `app_action` schema with fields:
     `action` (required string, indexed, ≤64), `target` (optional string,
     ≤120), `metadata` (optional JSON).
   - Key user actions call
     `ARION.record("app_action", mapOf("action" to "...", "target" to "...", "metadata" to mapOf(...)))`
     inside `runCatching`. Never block or crash the UI when ARION is offline.
   - Never invent new schema names/fields that are not published in ARION.
7. **Branding text is exact.**
   - Every app must expose **`Powered by ARION`** using
     `ARIONBrandingView` in About/Settings, together with the exact acronym
     expansion **`ARION (Amiraligrr Resource & Intelligence Operations Network)`**.
   - Do not translate, shorten, or rewrite either string. Do not add extra
     attribution lines such as founder/company/made-by/AppFactory lines in the
     app UI.
8. **Offline-first and non-blocking.**
   - Every ARION SDK call is safe to fail. Generated apps must launch and work
     fully in airplane mode and without an ARION account.
   - Never call non-`/sdk/*` endpoints from an app; never report secrets or
     personal content in `ARION.reportError` context.
9. **Bans apply across all connected apps.**
   - ARION owner bans are global to the ARION account. Banned accounts must be
     blocked in every ARION-covered app, not merely logged out.
   - ARION login/API/OAuth rejects banned accounts with
     `403 account_banned` (including ban reason, permanent/timed expiry and
     support information). Apps must surface this clearly and not bypass it.
   - A dedicated ban page with reason, duration/expiry, and a support appeal
     form is provided by ARION's account web flow; apps with own auth should
     show the same ban state/message and support path.
10. **Own-server apps must support Login with ARION.**
    - In addition to any existing own auth, support ARION OAuth (PKCE S256,
      JWKS RS256 `id_token` verification, exact `redirect_uri`/`aud`/`nonce`),
      and link the installation (`POST /api/v1/sdk/identity/link` with the
      app key + bearer token) so events and records attribute to the ARION
      account.
    - Every generated AppFactory Android app keeps the SDK login flow and
      `ArionAccountCard` reachable.
11. **Theme is the shared Lucky Glass / Aurora Violet-Cyan system.**
    - Generated apps keep the template theme files untouched: dark default
      `#090B14`, surfaces `#171A2B`/`#202438`, ink `#F5F5FA`, muted `#9292AC`,
      accent `#A855F7`, cyan `#00D9FF`; independent light palette
      `#F7F8FC`/`#FFFFFF`/`#EEF0F8`, ink `#181827`, muted `#73738A`, accent
      `#8B5CF6`, cyan `#00BFEA`. Persist light/dark via `ThemePreference`.
12. **No owner signup / no SaaS multi-tenancy.**
    - ARION has exactly one private owner. Never add public owner registration,
      subscriptions, billing, or tenant features.

---

## 2. AppFactory configuration

Open AppFactory **Settings → اکوسیستم ARION** (or use `PUT /api/config`):

| Config / secret | Default | Purpose |
| --- | --- | --- |
| `arion.enabled` | `true` | Master switch for ARION registration/connection. |
| `arion.baseUrl` | `https://arion.amiraligrr.ir/api/v1` | ARION API base URL (owner API + SDK). |
| `arion.autoRegister` | `true` | Automatically create/reuse the ARION app before compiling. |
| `arion.autoSchema` | `true` | Ensure the `app_action` record schema exists/enabled. |
| `arion.defaultCategory` | `utility` | Fallback category when the planner gives no valid category. |
| secret `arionOwnerUsername` | — | ARION owner username (encrypted at rest). |
| secret `arionOwnerPassword` | — | ARION owner password (encrypted at rest). |

Verify credentials with **تست اتصال ARION** (`POST /api/arion/test`, optionally
with transient `{username,password,baseUrl}`; not persisted, never echoed).

Useful endpoints:

- `GET /api/arion/status` — config summary, credential presence, cached live
  connection test (no secrets/cookies returned).
- `POST /api/arion/test` — force a fresh owner login test; returns
  `{ok, baseUrl, authenticated, owner:{username,name}, appCount, error}`.
- `GET /api/diagnostics?quick=1` — includes an `arion` check (fails when
  credentials are missing while auto-register is on).

Native installs copy `templates/` next to the app (`$APP_HOME/templates/android`).
Docker installs copy them to `/app/templates/android`. After changing backend
code, rebuild/redeploy the AppFactory container/process so the running core uses
the new client and routes.

---

## 3. Build pipeline and auto-registration

When an owner approves an opportunity:

1. **Plan** — Product Planner produces a Persian spec including category,
   package name, screens and build prompt.
2. **Scaffold** — copies `templates/android` into
   `~/AppFactoryBuilds/<build-id>`, rewrites `com.example.myapplication` →
   generated package, app name/tagline, `minSdk`, and writes
   `opencode.json`, `BUILD_SPEC.md`, `BUILD_PROMPT.md`.
3. **Code** — coding agent implements the real product while preserving the
   ARION template wiring.
4. **Quality enforcement** — `integrationGaps()` checks hard requirements
   (initialization, auto app-open, intro/redirect, `ArionAccountCard`,
   `ArionSupportCard`, exact branding, maintenance/remote config, cloud sync
   helper, Lucky Glass theme/toggle, exact manifest scheme + `singleTask`,
   package/applicationId, event tracking, `app_action` record, INTERNET
   permission, SDK dependency). Missing items trigger one automatic quality fix
   prompt/round before continuing.
5. **Icon** — generated locally (no paid image API) and applied to launcher
   resources + `drawable-nodpi/app_logo.png`.
6. **ARION registration** (`ensureArionRegistration`):
   - Lists `/apps` and matches `package_name` (case-insensitive). Existing app
     is updated (`name`, `description`, `category`, `current_version`, icon)
     and reused; otherwise creates a new app.
   - Retrieves/reveals the public client key (`GET /apps/{id}/key`).
   - Fetches app detail and **ensures OAuth redirect URI** contains
     `arion-<package>://oauth/callback` (adds it via
     `PUT /identity/clients/{app_id}` if missing).
   - **Ensures required modules enabled**: `analytics`, `records`,
     `remote_config`, `branding`, `error_reports`, `cloud_sync` (re-enables if
     disabled so generated app wiring works).
   - **Ensures `app_action` schema** exists and is enabled; creates it if absent.
   - Writes `arion.json` in the workspace (includes public key; mode 0600) and
     patches BuildConfig:
     `ARION_API_KEY`, `ARION_APP_ID`, `ARION_BASE_URL`,
     `ARION_REDIRECT_URI`, `ARION_OAUTH_CLIENT_ID`.
   - Deterministically patches the manifest intent-filter scheme/host/path to
     match the registered redirect URI and enforces `singleTask`.
   - On resume, registration is repeated idempotently; if the public key
     changed, any cached APK checkpoint is discarded and recompiled.
7. **Build** — host build runner runs Gradle `assembleRelease`, signs, and
   repairs errors through the coding agent (up to `maxFixRounds`).
8. **Device test + export** — installs on device/emulator, captures
   screenshots, copies APK/screenshots/icon/descriptions, writes
   `metadata.json` (ARION metadata only, **no client key**) and
   `ARION_INTEGRATION.md` with app-specific identity/rules/checklist.
   `POST /api/apps/:buildId/arion/refresh` refreshes live connection status.

`arion.json` workspace contents (never export the client key into
`metadata.json`): appId, clientApiKey, baseUrl, redirectUri, packageName, name,
reused, schemaName, oauthClientId, enabledModules.

---

## 4. Generated app contract (template wiring)

The Android template in `templates/android` already contains all wiring. The
coding agent must not remove it.

### 4.1 Initialization — `AppFactoryApp.kt`

```kotlin
ARION.initialize(
    context = this,
    apiKey = BuildConfig.ARION_API_KEY,
    config = ARIONConfig(
        baseUrl = BuildConfig.ARION_BASE_URL,
        debugLogging = BuildConfig.DEBUG,
        autoTrackSessions = true,
        autoTrackAppOpen = true,
    ),
)
```

- Called exactly once in `Application.onCreate()`; skips when key is still the
  placeholder (`APPFACTORY_…`).
- Never throws; app works offline. Do not pass owner secrets.

### 4.2 Intro, theme, redirect — `MainActivity.kt`

- `ARIONIdentity.handleRedirect(intent)` in both `onCreate` and `onNewIntent`.
- `AppIntro(appName, tagline, onFinished)` overlay ~2.4s showing app icon/name,
  tagline, ARION logo, exact `Powered by ARION` and `ARION (Amiraligrr Resource & Intelligence Operations Network)`.
- `ThemePreference` persists `dark` (default true); `AppContent(dark, onToggleTheme)`.
- `MyApplicationTheme(darkTheme = dark)` uses Lucky Glass; RTL layout provided.

### 4.3 ARION ecosystem components (`ui/components/`)

- `ArionAccountCard(dark = dark)`:
  - Login with ARION via `ARIONIdentity.login(activity)` (PKCE S256 browser flow).
  - Displays avatar (best-effort download), display name, `@username`, points
    balance, admin badge (`isAdmin`) + **پنل مدیریت ARION** link
    (`/owner/`) only for admins, **پروندهٔ من در ARION** link (`/portal/`),
    logout (`ARIONIdentity.logout`), and `ArionBrand` (`ARIONBrandingView`
    `FULL`, exact `Powered by ARION` + `ARION (Amiraligrr Resource & Intelligence Operations Network)`).
  - Guests get the same login action; never a custom ARION password form.
- `ArionSupportCard(dark = dark)`:
  - Signed-in users submit tickets with `ARIONIdentity.submitSupportTicket(...)`
    (subject/description/priority), display ticket number, record app_action
    `support_ticket_submitted`, track `feature_used`; guests open `/portal/support/`.
- `ArionMaintenanceNotice()` — reads `ARION.config.isMaintenanceMode()` /
  `maintenanceMessage()` with safe defaults, refreshes config non-blocking.
- `ArionAdSlot(placement = "home_native")` — required on the home surface; renders
  when Remote Config routes placement to `arion`, records impression/click,
  silently continues if unavailable. **Tapsell placements remain Tapsell-only.**
- `ArionLinks` — portal/owner/support URLs derived from `ARION_BASE_URL`.
- `ArionCloudSync` — app-scoped local-first sync helper backed by
  `ARIONIdentity.syncCloud(payloadJson)`; only for signed-in users, never blocks
  local storage. Payload `{since, changes:[{collection,item_id,data,deleted,updated_at}]}`
  (ms timestamps, ≤100 changes, ≤64KB/item, ≤5000 items/user).
- `AppIntro.kt`, `Common.kt` (Lucky Glass components), `Theme*.kt`,
  `Color.kt`, `Type.kt`, `ThemePreference.kt`.

### 4.4 Events and records

- On screen changes: `ARION.screen("screen_name")` or `ARION.track("screen_view", ...)`.
- On meaningful actions: `ARION.track("feature_used", mapOf("feature" to "..."))`
  and other standard/custom `lower_snake_case` events.
- On key actions: `ARION.record("app_action", mapOf("action" to "...", "target" to "...", "metadata" to mapOf(...)))`
  inside `runCatching`. Use stable action names (`item_created`, `item_completed`,
  `theme_changed`, etc.).
- Daily `app_open`/session events are automatic from the SDK. Do not disable
  `autoTrackAppOpen`/`autoTrackSessions` and do not call `ARION.track("app_open")`
  manually in SDK apps (avoid double counting).

### 4.5 Manifest

```xml
<uses-permission android:name="android.permission.INTERNET" />
<uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />

<activity android:name=".MainActivity" android:launchMode="singleTask" ...>
  <intent-filter>
    <action android:name="android.intent.action.VIEW" />
    <category android:name="android.intent.category.DEFAULT" />
    <category android:name="android.intent.category.BROWSABLE" />
    <data android:scheme="arion-<lowercase.package.name>" android:host="oauth" android:path="/callback" />
  </intent-filter>
</activity>
```

The scheme must match `arion.redirect_uris` returned by `/sdk/connect` and
stored in ARION's OAuth client exactly.

### 4.6 Branding

- `Powered by ARION` + exact expansion `ARION (Amiraligrr Resource & Intelligence Operations Network)`
  in app UI/About/Settings/intro/footer (`ARIONBrandingView` provides exact wording).
- Do not add founder/company/made-by/made-with lines or Persian transliterations
  of the founder name anywhere in the app.
- AppFactory branding must not appear in generated app UI.
- Theme/Lucky Glass footer/exports may mention AppFactory only in developer
  documentation, not user-facing app surfaces.

---

## 5. ARION owner API used by AppFactory

All calls use the owner session cookie plus `X-CSRF-Token` for writes; login
cookies/CSRF stay in backend memory and never touch builds.

| Purpose | Endpoint |
| --- | --- |
| Owner login | `POST /auth/login` |
| Verify session/profile | `GET /auth/me` |
| List apps / find by package | `GET /apps` |
| Create app | `POST /apps` |
| Update app/icon/version | `PATCH /apps/{id}` |
| Read app detail (oauth/modules/verification) | `GET /apps/{id}` |
| Reveal public client key | `GET /apps/{id}/key` |
| Ensure OAuth redirect URIs | `PUT /identity/clients/{app_id}` |
| Read/enable modules | `GET /apps/{id}/modules`, `PUT /apps/{id}/modules` |
| List/create/enable record schema | `GET /schemas?app_id=…`, `POST /schemas`, `PUT /schemas/{id}` |

Backend `ArionClient`:
- Caches the owner session keyed by `baseUrl|username`; re-authenticates on
  `401`/`csrf_invalid` once.
- Retries idempotent GET requests once on network/transient failure.
- Recovers from a lost create response by re-listing the package and updating
  instead of duplicating.
- Never returns/logs cookies, CSRF tokens, or passwords; `testConnection`
  returns only safe owner metadata and app count.

App-side SDK endpoints only (never called from AppFactory backend except public
key flows): `/sdk/connect`, `/sdk/events`, `/sdk/app-open`, `/sdk/identify`,
`/sdk/schemas`, `/sdk/records`, `/sdk/our-apps`, `/sdk/ads`, `/sdk/config`,
`/sdk/errors`, `/sdk/identity/link`, `/sdk/identity/unlink`, `/sdk/sync`.
OAuth endpoints: `/.well-known/openid-configuration`, `/oauth/jwks`,
`/oauth/authorize`, `/oauth/consent`, `/oauth/token`, `/oauth/userinfo`,
`/oauth/revoke`, `/oauth/logout`.

---

## 6. Apps with their own backend, admin panel, or sub-admin

Keep your own logs and authentication if present, **but ARION requirements are
additional and mandatory**:

### 6.1 Daily app-open logging (idempotent)

For every app open (including web/own-server launches without the SDK):

```http
POST https://arion.amiraligrr.ir/api/v1/sdk/app-open
X-ARION-Key: arion_pk_…
Content-Type: application/json

{
  "installation_id": "stable-device-user-id",
  "event_id": "appopen-2026-12-23-unique-id",
  "occurred_at": "2026-12-23T12:00:00Z",
  "platform": "android",
  "app_version": "2.0.0",
  "session_id": "optional-session-id",
  "properties": { "source": "own-server" }
}
```

- `installation_id` must be stable and 6–80 chars of `A-Za-z0-9._:-`.
- `event_id` is the idempotency key; retries must reuse the same id.
- Batches: `POST /api/v1/sdk/events` with
  `events: [{id, name, timestamp, properties}]`; same key header.
- SDK apps already do this automatically via `autoTrackAppOpen=true` — do not
  duplicate from the app; own-server/mirror jobs may still forward opens.
- Sessions/play time: `session_start`/`session_end` (SDK auto, with
  `duration_ms`) and screen/feature/purchase events via `ARION.track` / `/sdk/events`.

### 6.2 App action history

- Publish/use a schema (AppFactory generated apps get `app_action`) and send
  `ARION.record(...)` / `POST /api/v1/sdk/records` for meaningful actions.
- Records are validated server-side; unknown fields/invalid types fail with
  `422 record_validation_failed`. Keep `installation_id` attached (SDK does it).

### 6.3 Login with ARION (required in addition to own auth)

1. Redirect URI is exactly `arion-<package>://oauth/callback` registered on the
   ARION OAuth public client (`client_id = arion_app_<app_id>`).
2. Generate PKCE verifier/challenge (S256), `state`, `nonce`; open
   `/oauth/authorize?response_type=code&client_id=…&redirect_uri=…&scope=openid%20profile…&state=…&nonce=…&code_challenge=…&code_challenge_method=S256`.
3. Exchange code at `POST /oauth/token` with `grant_type=authorization_code`,
   `code`, `redirect_uri`, `client_id`, `code_verifier` (form-encoded). No
   client secret.
4. Verify `id_token` RS256 signature against `/oauth/jwks` (`kid`), `iss`,
   `aud == client_id`, `exp`, `nonce`; store rotating refresh tokens securely.
5. Call `GET /oauth/userinfo` with bearer; then
   `POST /sdk/identity/link` with `X-ARION-Key` + bearer and
   `{installation_id}` to attribute events/records to the ARION account.
6. On logout: `POST /sdk/identity/unlink`, `POST /oauth/revoke` (refresh token
   family + access token), clear local tokens.
7. Handle `403 account_banned` / `invalid_grant` by showing ban state/support
   path and blocking access; never bypass ARION revocation.
8. Scopes: `openid` (required), `profile`, `profile:city`, `phone`. Only request
   what the app needs; `sub` is pairwise per app. Never show/collect ARION
   phone/password inside the app.

### 6.4 Bans and account status

- Owner bans in ARION are global to all ARION-covered apps.
- Banned users receive a dedicated ARION ban page with: banned-from-all-apps
  message, admin-written reason, permanent vs timed duration/expiry, and a
  support appeal form. Timed bans lift automatically.
- API/OAuth/login reject banned accounts (`403 account_banned` with
  `ban:{reason,permanent,banned_until,banned_at}` and support info).
- Apps should detect this and stop using cached tokens/state for the banned
  account; do not silently fall back to unauthenticated privileged behavior.

---

## 7. Build/export metadata

Every exported app folder `~/Desktop/AppFactoryApps/<app-name>/` contains:

```
app-release.apk
screenshots/01..N.png
app-icon.png
STORE_DESCRIPTION.md
DESCRIPTION.md
ARION_INTEGRATION.md   # app identity + strict rules + checklist (no key)
metadata.json          # build/device/ARION metadata (no secret/key)
```

`metadata.json.arion` fields:
`appId, baseUrl, connectionStatus, schemaName, packageName, redirectUri,
oauthClientId, firstConnectedAt, lastConnectedAt, sdkVersion, appVersion,
modulesVerified, reportedModules, verifiedModules, pendingModules`.

Statuses: `never` (registered, no SDK connection yet), `connected` (seen within
24h), `idle` (seen within 14d), `disconnected` (older/missing last seen).

---

## 8. Verification checklist

- [ ] `GET /api/arion/status` returns `connection.ok=true` and owner metadata.
- [ ] Settings → ARION test succeeds; credentials are stored encrypted; masked
      values only in UI/API.
- [ ] Build succeeds from approval through signed APK and device test.
- [ ] `templates/android` compiles (`assembleDebug`) with current SDK AAR.
- [ ] Generated app manifest has `arion-<package>://oauth/callback` and
      `singleTask`; MainActivity redirect handling present.
- [ ] BuildConfig in workspace has real `ARION_API_KEY`, `ARION_APP_ID`,
      `ARION_BASE_URL`, `ARION_REDIRECT_URI`, `ARION_OAUTH_CLIENT_ID`; APK
      contains no owner password/cookie/CSRF/client secret.
- [ ] ARION app exists with matching package/name/icon/version; modules
      analytics/records/ads/remote_config/branding/error_reports/cloud_sync enabled;
      OAuth redirect URI exact; `app_action` schema exists.
- [ ] Launching the app (online) shows ARION app connection `connected` and
      modules verified in `/apps/{id}`; `app_open`/`session_start` ingested.
- [ ] `app_action` records appear in ARION Record Explorer; `screen_view` /
      `feature_used` appear in analytics.
- [ ] Airplane-mode launch works without crash; local app data persists.
- [ ] Login with ARION opens browser, returns to app, links installation,
      shows account/avatar/admin/portal link; logout unlinks/revokes.
- [ ] Support card submits a ticket; branding shows exact `Powered by ARION` and `ARION (Amiraligrr Resource & Intelligence Operations Network)`.
- [ ] `ArionMaintenanceNotice` shows maintenance message when toggled remotely.
- [ ] Optional ARION ad slot only appears when routed to `arion`.
- [ ] Own-server apps: daily `app_open` mirrored via `/sdk/app-open` and OAuth
      verification/link implemented (no client secret).
- [ ] Exported folder has `ARION_INTEGRATION.md`, metadata without key/secrets.

---

## 9. Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| `ARION owner credentials are not configured` | Missing secrets | Settings → ARION: enter owner username/password, Save, Test. |
| `ARION owner login failed (401)` | Wrong owner username/password or locked attempts | Verify credentials; wait for login throttle window if needed. |
| Build fails at ARION registration | ARION unreachable/credentials invalid | Fix ARION status/diagnostics, then resume build from checkpoint. |
| App shows placeholder key / never connects | ARION disabled or `autoRegister=false` | Enable ARION auto-register, rebuild/resume so key is injected. |
| Login with ARION returns to browser | Manifest scheme/host/path mismatch or redirect not forwarded | Must be exact `arion-<package>://oauth/callback` + `singleTask` + `handleRedirect` in `onCreate`/`onNewIntent`. |
| OAuth `invalid_scope` | App allowed scopes missing / `openid` absent | Use default `openid profile`; adjust scopes in ARION `/owner/sso` if needed. |
| `403 module_disabled` | Required module disabled | AppFactory re-enables required modules on registration; verify modules in ARION app detail. |
| `422 record_validation_failed` | Wrong schema/fields | Call only published schemas; for generated apps use `app_action` fields exactly. |
| Analytics missing daily opens | `autoTrackAppOpen` disabled or own-server mirror missing | Keep SDK flags true; own-server sends `/sdk/app-open` with stable `installation_id` + idempotent `event_id`. |
| Banned user still sees local UI | App doesn't handle `403 account_banned` / stale tokens | Stop access, clear/ignore cached privileged state, show ban reason/expiry + support path. |
| App displays extra attribution/made-by lines | Agent added founder/AppFactory text | Remove; keep only exact `Powered by ARION` + `ARION (Amiraligrr Resource & Intelligence Operations Network)` with `ARIONBrandingView` in About/Settings. |

---

## 10. Change management

- Keep `backend/src/arion/client.ts`, `backend/src/build/service.ts`,
  `templates/android/`, desktop `Settings.tsx`/`Apps.tsx`, and this guide in
  sync when changing ARION integration behavior.
- Update ARION canonical docs (`IntegrationDocService.php`,
  `docs/AI_IMPLEMENTATION.md`, `docs/SDK_DOCUMENTATION.md`,
  `docs/INTEGRATION_RULES.md`) whenever integration rules change.
- Run at least:
  - `cd backend && npm run typecheck && npm run test:unit`
  - `cd desktop && npm run build`
  - template `assembleDebug` (or a sample generated build) with the current
    `arion-sdk.aar`.
