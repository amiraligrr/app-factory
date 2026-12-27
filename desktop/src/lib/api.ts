export class ApiError extends Error {
  status: number;
  code: string;
  constructor(message: string, status: number, code = 'error') {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

interface RuntimeConfig { baseUrl: string; token: string }

let runtimePromise: Promise<RuntimeConfig> | null = null;

async function runtime(): Promise<RuntimeConfig> {
  if (runtimePromise) return runtimePromise;
  runtimePromise = (async () => {
    const webMode = import.meta.env.VITE_APPFACTORY_WEB === '1';
    const envBase = webMode ? '' : ((import.meta.env.VITE_APPFACTORY_API as string | undefined) || 'http://127.0.0.1:4781');
    if (typeof window !== 'undefined' && window.__TAURI_INTERNALS__) {
      try {
        const { invoke } = await import('@tauri-apps/api/core');
        const cfg = await invoke<{ port: number; host: string; token: string }>('get_runtime_config');
        return { baseUrl: `http://${cfg.host}:${cfg.port}`, token: cfg.token };
      } catch (err) {
        throw new ApiError(`Cannot read AppFactory runtime configuration: ${(err as Error).message}. Start the core with start.sh.`, 0, 'runtime_missing');
      }
    }
    if (webMode) return { baseUrl: '', token: 'gateway-injects-token' };
    const token = (import.meta.env.VITE_APPFACTORY_TOKEN as string | undefined) || (typeof __APPFACTORY_DEV_TOKEN__ !== 'undefined' ? __APPFACTORY_DEV_TOKEN__ : '');
    return { baseUrl: envBase, token };
  })();
  return runtimePromise;
}

async function request<T>(path: string, opts: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const { baseUrl, token } = await runtime();
  if (!token) throw new ApiError('Local API token is missing. Open the desktop app or run start.sh, then reload.', 0, 'token_missing');
  let response: Response;
  try {
    response = await fetch(`${baseUrl}/api${path}`, {
      method: opts.method || 'GET',
      headers: {
        'x-appfactory-token': token,
        ...(opts.body === undefined ? {} : { 'content-type': 'application/json' }),
        accept: 'application/json',
      },
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
      signal: opts.signal,
    });
  } catch (err) {
    if ((err as Error).name === 'AbortError') throw err;
    throw new ApiError('Cannot reach the AppFactory core on 127.0.0.1. Is it running?', 0, 'network');
  }
  const text = await response.text();
  let data: unknown = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
  if (!response.ok) {
    const body = data as { error?: { message?: string; code?: string } };
    throw new ApiError(body?.error?.message || `Request failed (${response.status})`, response.status, body?.error?.code || 'error');
  }
  return data as T;
}

export const api = {
  get: <T>(path: string, signal?: AbortSignal) => request<T>(path, { signal }),
  post: <T>(path: string, body?: unknown, signal?: AbortSignal) => request<T>(path, { method: 'POST', body, signal }),
  put: <T>(path: string, body?: unknown) => request<T>(path, { method: 'PUT', body }),
  patch: <T>(path: string, body?: unknown) => request<T>(path, { method: 'PATCH', body }),
  del: <T>(path: string) => request<T>(path, { method: 'DELETE' }),
};

export async function fetchText(path: string): Promise<string> {
  const { baseUrl, token } = await runtime();
  const response = await fetch(`${baseUrl}/api${path}`, { headers: { 'x-appfactory-token': token, accept: 'text/markdown' } });
  if (!response.ok) throw new ApiError(`Report request failed (${response.status})`, response.status);
  return response.text();
}

export interface StreamHandle { close: () => void }

export async function openEventStream(onEvent: (event: string, data: unknown) => void, onError?: (error: Error) => void): Promise<StreamHandle> {
  const { baseUrl, token } = await runtime();
  const controller = new AbortController();
  const response = await fetch(`${baseUrl}/api/events`, {
    headers: { 'x-appfactory-token': token, accept: 'text/event-stream' },
    signal: controller.signal,
  });
  if (!response.ok || !response.body) throw new ApiError('Live event stream unavailable', response.status);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  void (async () => {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split('\n\n');
        buffer = frames.pop() || '';
        for (const frame of frames) {
          let event = 'message';
          let data = '';
          for (const line of frame.split('\n')) {
            if (line.startsWith('event:')) event = line.slice(6).trim();
            else if (line.startsWith('data:')) data += line.slice(5).trim();
          }
          if (data) {
            try { onEvent(event, JSON.parse(data)); } catch { /* ignore malformed frame */ }
          }
        }
      }
    } catch (err) {
      if ((err as Error).name !== 'AbortError') onError?.(err as Error);
    }
  })();
  return { close: () => controller.abort() };
}

export async function fetchBlob(path: string): Promise<Blob> {
  const { baseUrl, token } = await runtime();
  const response = await fetch(`${baseUrl}/api${path}`, { headers: { 'x-appfactory-token': token } });
  if (!response.ok) throw new ApiError('Asset request failed', response.status);
  return response.blob();
}

export async function downloadFile(path: string, filename: string): Promise<void> {
  const blob = await fetchBlob(path);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export async function downloadBuildApk(buildId: string, filename = 'appfactory.apk'): Promise<void> {
  const { baseUrl, token } = await runtime();
  const response = await fetch(`${baseUrl}/api/builds/${encodeURIComponent(buildId)}/apk`, { headers: { 'x-appfactory-token': token } });
  if (!response.ok) throw new ApiError('APK download failed', response.status);
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
