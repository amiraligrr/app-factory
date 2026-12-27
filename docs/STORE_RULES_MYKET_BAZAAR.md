# Store rules playbook — Myket & Cafe Bazaar (injected into every build prompt)

- **No other-market install intents**: Myket rejects APKs containing Bazaar/Play store intent-filters, package checks or install prompts. Keep only the ARION OAuth callback scheme.
- **No deceptive claims**: never fake installs, ratings, reviews, "best/#1" or medical/legal guarantees. Store copy and in-app text must match real features.
- **Privacy & permissions**: offline-first, no hidden tracking. Request only permissions required by the core feature (no background location, SMS, call log, contacts unless essential and explained). Never show words like monitoring/tracking/analytics to end users.
- **Payments**: in-app purchases and subscriptions must use the official Myket/Bazaar billing SDK. No external payment links, card forms, crypto, or bypassing store commission. Never promise rewards for ratings.
- **Ads**: clearly labeled, non-blocking, never deceptive or full-screen on launch. Use ARION ad slot / approved ad network with safe defaults when keys are not configured.
- **Content**: no adult, gambling, crypto-mining, piracy, malware, fake system alerts or impersonation of other brands/logos.
- **Technical**: RTL Persian, target modern SDK, adaptive launcher icon, no crashes/ANR, no dead buttons, works without login, safe delete confirmation, persists user data.
- **Store listing**: accurate Persian description with emojis, real screenshots (9:16, no lockscreen/system dialogs), short app title (2–4 words), correct category and content rating.
- **Credential requests**: if the app needs Tapsell keys, Myket billing RSA/token or an external API key, queue a questionnaire in AppFactory → «کلیدها و درخواست‌ها» and continue with safe offline defaults.
