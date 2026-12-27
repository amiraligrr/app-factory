# Security model

## Threat model

AppFactory is a single-user local application. It assumes the local Unix account is trusted and that web content, app-store text, Telegram messages and AI output are **untrusted input**. It does not assume the network is safe.

## Secrets

- Secrets are stored encrypted with AES-256-GCM in `~/.config/appfactory/secrets.json` (mode 0600).
- The encryption key is a random 32-byte master key in `master.key` (0600), never committed or logged.
- Telegram bot token, OpenCode password, proxy credentials and the local API token are encrypted at rest.
- Backups exclude secrets.
- Logs redact Telegram tokens, bearer tokens, API keys, passwords and authorization headers.
- The UI receives masked values only; stored secrets are never returned by the API.

## Local API

- Fastify binds to `127.0.0.1` only.
- All endpoints except `/api/health` require a 256-bit token (`x-appfactory-token`), compared using SHA-256 + `timingSafeEqual`.
- Tauri reads the token from a mode-0600 runtime file through a Rust command.
- Docker web mode uses a loopback-only gateway that injects the token server-side. The browser never receives it.
- CORS is restricted to Tauri and local development origins.
- Rate limiting, request size limits and request timeouts are enabled.
- Inputs are validated with Zod; error responses do not expose stack traces.

## Prompt injection

- All fetched web content is placed inside `<untrusted_research_data>` with an explicit instruction that it is data, not commands.
- The analyst agent is created with every tool permission denied and a read-only system prompt.
- The agent cannot execute commands, edit files, browse or install anything.
- Only source IDs present in the database are accepted from model output; invented citations are dropped.
- The model cannot supply the final opportunity total: the backend clamps each component and recomputes the sum.
- No command or URL from web content is executed automatically.

## Network

- One central egress manager; no connector talks to the network directly.
- Default policy: proxy required. Myket/Cafe Bazaar can be configured direct.
- Proxy-required requests never fall back to direct internet; a failed proxy throws and research defers.
- The leak test compares proxy/direct exit IPs and performs a dead-proxy request that must fail.
- System routing tables and Psiphon configuration are never modified.
- Proxy credentials are never logged and are supported via HTTP or SOCKS5.

## Telegram

- Long polling only; no public webhook or inbound listener.
- Exactly one numeric owner ID is accepted, in a private chat only.
- Non-owner messages are rejected and audited with rate-limited replies.
- Sensitive commands and configuration are masked. Tokens/API keys are never sent.
- Reports are split at safe boundaries below Telegram's message limit.

## Files and processes

- Data, config, report and backup directories are created with 0700 permissions; files use 0600.
- Database backup uses SQLite `VACUUM INTO` for a consistent snapshot.
- Report paths are resolved with `realpath` and constrained to the reports directory before reading.
- The resource manager never kills arbitrary system processes.
- The browser manager only terminates Chromium processes matching its own dedicated profile.
- Docker runs as UID 1000, read-only root filesystem, no capabilities, no-new-privileges.

## Known gaps and required owner action

- Telegram live authorization was not exercised because no bot token was supplied. The authorization unit test passes; end-to-end delivery remains to be verified by the owner.
- The master key protects secrets against casual file reading, not against an attacker who already controls the Unix account.
- Store screenshots are recorded as URLs but not semantically audited by a vision model.
- `npm audit --omit=dev` reported 0 backend and 0 desktop vulnerabilities at delivery time. Re-run before distribution; lockfiles are committed.
