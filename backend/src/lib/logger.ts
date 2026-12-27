import fs from 'node:fs';
import path from 'node:path';
import { paths } from '../config/index.js';

type Level = 'debug' | 'info' | 'warn' | 'error';

const MAX_BYTES = 5 * 1024 * 1024;
const KEEP = 2;
const LEVEL_ORDER: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const minLevel: Level = (process.env.APPFACTORY_LOG_LEVEL as Level) || 'info';

const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/https:\/\/api\.telegram\.org\/bot[^/\s]+/gi, 'https://api.telegram.org/bot[REDACTED]'],
  [/\b\d{6,12}:[A-Za-z0-9_-]{20,}\b/g, '[REDACTED_TELEGRAM_TOKEN]'],
  [/\bsk-[A-Za-z0-9_-]{16,}\b/g, '[REDACTED_API_KEY]'],
  [/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[REDACTED]'],
  [/(password["'\s:=]+)[^\s"',}]{4,}/gi, '$1[REDACTED]'],
  [/(token["'\s:=]+)[^\s"',}]{8,}/gi, '$1[REDACTED]'],
  [/(authorization["'\s:=]+)[^\s"',}]{8,}/gi, '$1[REDACTED]'],
];

export function redact(input: string): string {
  let out = input;
  for (const [re, replacement] of SECRET_PATTERNS) out = out.replace(re, replacement);
  return out;
}

function serialize(value: unknown): string {
  if (typeof value === 'string') return redact(value);
  try { return redact(JSON.stringify(value)); } catch { return '[unserializable]'; }
}

function rotateIfNeeded(file: string) {
  try {
    const stat = fs.statSync(file);
    if (stat.size < MAX_BYTES) return;
    for (let i = KEEP - 1; i >= 1; i--) {
      const from = `${file}.${i}`;
      const to = `${file}.${i + 1}`;
      if (fs.existsSync(from)) fs.renameSync(from, to);
    }
    fs.renameSync(file, `${file}.1`);
  } catch { /* not exists */ }
}

class Logger {
  private file = path.join(paths.logsDir, 'appfactory.log');
  private listeners = new Set<(line: string) => void>();

  constructor() {
    try { fs.mkdirSync(paths.logsDir, { recursive: true, mode: 0o700 }); } catch { /* ignore */ }
  }

  subscribe(listener: (line: string) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  log(level: Level, message: string, meta?: unknown): void {
    if (LEVEL_ORDER[level] < LEVEL_ORDER[minLevel]) return;
    const entry = {
      ts: new Date().toISOString(),
      level,
      msg: redact(message),
      ...(meta === undefined ? {} : { meta: serialize(meta) }),
    };
    const line = JSON.stringify(entry);
    // eslint-disable-next-line no-console
    (level === 'error' ? console.error : console.log)(line);
    try {
      rotateIfNeeded(this.file);
      fs.appendFileSync(this.file, line + '\n', { mode: 0o600 });
    } catch { /* logging must never crash the app */ }
    for (const listener of this.listeners) {
      try { listener(line); } catch { /* ignore */ }
    }
  }

  debug(message: string, meta?: unknown) { this.log('debug', message, meta); }
  info(message: string, meta?: unknown) { this.log('info', message, meta); }
  warn(message: string, meta?: unknown) { this.log('warn', message, meta); }
  error(message: string, meta?: unknown) { this.log('error', message, meta); }
  child(_scope: string) { return this; }
  tail(limit = 120): string[] {
    try {
      const content = fs.readFileSync(this.file, 'utf8').trim().split('\n');
      return content.slice(-limit);
    } catch { return []; }
  }
}

export const logger = new Logger();
