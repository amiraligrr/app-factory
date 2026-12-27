import { useEffect, useState } from 'react';
import {
  Activity, CheckCircle2, ChevronRight, Globe2, KeyRound, Loader2, Lock, Network,
  Radar, RefreshCw, ShieldCheck, Store, TriangleAlert, Wifi, XCircle,
} from 'lucide-react';
import type { AppConfig, DetectedProxy, LeakTest, ProxyHealth } from '../lib/types';
import { api } from '../lib/api';
import { formatDate, formatMb } from '../lib/format';
import { usePolling } from '../lib/hooks';
import { useToast } from '../lib/toast';
import { Badge, GlassCard, MetricBar, SectionHeader, Spinner, StatusDot } from '../components/ui';

interface NetworkPayload {
  config: AppConfig['network'];
  health: ProxyHealth | null;
  psiphonProcess: boolean;
}
interface ConfigPayload { config: AppConfig }

export default function NetworkPage() {
  const toast = useToast();
  const { data, error, loading, refresh } = usePolling<NetworkPayload>(() => api.get('/network'), 9000);
  const { data: configData } = usePolling<ConfigPayload>(() => api.get('/config'), 30_000);
  const [form, setForm] = useState({ protocol: 'http' as 'http' | 'socks5', host: '127.0.0.1', port: 8081, username: '', password: '', storePolicy: 'direct' as 'direct' | 'proxy', timeoutMs: 20000, healthIntervalMs: 120000, proxyRequired: true });
  const [initialized, setInitialized] = useState(false);
  const [detected, setDetected] = useState<DetectedProxy[]>([]);
  const [leak, setLeak] = useState<LeakTest | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    if (!configData || initialized) return;
    const n = configData.config.network;
    setForm(f => ({ ...f, protocol: n.protocol, host: n.host, port: n.port, storePolicy: n.storePolicy, timeoutMs: n.timeoutMs, healthIntervalMs: n.healthIntervalMs, proxyRequired: n.proxyRequired }));
    setInitialized(true);
  }, [configData, initialized]);

  const health = data?.health;

  const save = async () => {
    setBusy('save');
    try {
      const secrets: Record<string, string> = {};
      if (form.username.trim()) secrets.proxyUsername = form.username.trim();
      if (form.password.trim()) secrets.proxyPassword = form.password.trim();
      await api.put('/config', {
        network: { protocol: form.protocol, host: form.host.trim(), port: form.port, storePolicy: form.storePolicy, timeoutMs: form.timeoutMs, healthIntervalMs: form.healthIntervalMs, proxyRequired: form.proxyRequired },
        ...(Object.keys(secrets).length ? { secrets } : {}),
      });
      setForm(f => ({ ...f, username: '', password: '' }));
      toast.push('Network policy saved. Health checks restarted.', 'success');
      await refresh();
    } catch (err) {
      toast.push((err as Error).message, 'error');
    } finally { setBusy(null); }
  };

  const test = async () => {
    setBusy('test');
    try {
      const result = await api.post<{ health: ProxyHealth }>('/network/test');
      toast.push(result.health.ok ? `Proxy healthy: ${result.health.latencyMs} ms · exit ${result.health.exitIp}` : `Proxy failed: ${result.health.error}`, result.health.ok ? 'success' : 'error');
      await refresh();
    } catch (err) { toast.push((err as Error).message, 'error'); } finally { setBusy(null); }
  };

  const detect = async () => {
    setBusy('detect');
    try {
      const result = await api.post<{ candidates: DetectedProxy[]; psiphonProcess: boolean }>('/network/detect');
      setDetected(result.candidates);
      toast.push(result.candidates.length ? `${result.candidates.length} working proxy endpoint(s) detected.` : 'No working proxy endpoint detected.', result.candidates.length ? 'success' : 'error');
    } catch (err) { toast.push((err as Error).message, 'error'); } finally { setBusy(null); }
  };

  const runLeak = async () => {
    setBusy('leak');
    setLeak(null);
    try {
      const result = await api.post<LeakTest>('/network/leak-test');
      setLeak(result);
      toast.push(result.passed ? 'Leak test passed: proxy-only requests fail closed.' : 'Leak test needs attention. Read the details.', result.passed ? 'success' : 'error');
    } catch (err) { toast.push((err as Error).message, 'error'); } finally { setBusy(null); }
  };

  const useDetected = (candidate: DetectedProxy) => {
    setForm(f => ({ ...f, protocol: candidate.protocol, host: candidate.host, port: candidate.port }));
    toast.push(`Selected ${candidate.protocol}://${candidate.host}:${candidate.port}. Save to apply.`, 'info');
  };

  return (
    <div className="page network-page">
      <div className="page-head">
        <div>
          <div className="eyebrow"><span className="eyebrow-line" /> PSIPHON EGRESS CONTROL</div>
          <h2 className="page-hero-title">شبکه</h2>
          <p className="page-hero-sub">یک سیاست متمرکز پروکسی، بدون fallback مستقیم پنهانی. نصب موجود سایفون فقط شناسایی می‌شود و هرگز تغییر نمی‌کند.</p>
        </div>
        <div className={`network-health-pill ${health?.ok ? 'online' : ''}`}>
          <StatusDot tone={health?.ok ? 'ok' : 'danger'} pulse={health?.ok} />
          {health?.ok ? 'پروکسی سالم' : health ? 'پروکسی در دسترس نیست' : 'در حال بررسی'}
        </div>
      </div>

      <div className="network-hero-grid">
        <GlassCard className="proxy-orb-card" glow>
          <div className={`proxy-orb ${health?.ok ? 'is-online' : 'is-offline'}`}>
            <div className="proxy-orb-inner"><Globe2 size={34} /></div>
            <span className="proxy-orbit orbit-a" /><span className="proxy-orbit orbit-b" />
          </div>
          <div className="proxy-orb-copy">
            <div className="eyebrow">نود خروجی</div>
            <h2>{health?.exitIp || 'تأییدنشده'}</h2>
            <p>{data ? `${data.config.protocol.toUpperCase()} ${data.config.host}:${data.config.port}` : 'loading configuration'}</p>
            <div className="proxy-stats">
              <div><span>تأخیر</span><strong>{health?.latencyMs ?? '—'} میلی‌ثانیه</strong></div>
              <div><span>آخرین بررسی</span><strong>{health ? formatDate(health.checkedAt) : 'هرگز'}</strong></div>
              <div><span>خطاها</span><strong>{health?.consecutiveFailures ?? 0}</strong></div>
            </div>
          </div>
          <div className="proxy-orb-actions">
            <button className="btn btn-primary btn-sm" onClick={() => void test()} disabled={busy !== null}>{busy === 'test' ? <Loader2 size={14} className="spin" /> : <Activity size={14} />} Test</button>
            <button className="btn btn-ghost btn-sm" onClick={() => void detect()} disabled={busy !== null}>{busy === 'detect' ? <Loader2 size={14} className="spin" /> : <Radar size={14} />} Detect</button>
          </div>
          {health?.error && <div className="inline-warning small"><TriangleAlert size={14} /> {health.error}</div>}
        </GlassCard>

        <GlassCard className="network-policy-card">
          <SectionHeader eyebrow="سیاست ترافیک" title="به‌صورت پیش‌فرض fail-closed" action={<Badge tone="purple">اجباری</Badge>} />
          <div className="policy-rows">
            <div className="policy-row"><span className="policy-icon"><ShieldCheck size={16} /></span><div><strong>مقاصد فقط-پروکسی</strong><p>جستجو، Reddit، Hacker News، Product Hunt، گوگل، تلگرام، سلامت OpenCode و پژوهش عمومی وب.</p></div><Badge tone="ok">proxy</Badge></div>
            <div className="policy-row"><span className="policy-icon"><Store size={16} /></span><div><strong>مایکت و کافه‌بازار</strong><p>سیاست مستقیم یا پروکسی قابل تنظیم است. حالت فعلی: <b>{data?.config.storePolicy === 'direct' ? 'مستقیم' : data?.config.storePolicy === 'proxy' ? 'پروکسی' : '—'}</b>.</p></div><Badge tone="neutral">{data?.config.storePolicy === 'direct' ? 'مستقیم' : data?.config.storePolicy === 'proxy' ? 'پروکسی' : '—'}</Badge></div>
            <div className="policy-row"><span className="policy-icon"><Wifi size={16} /></span><div><strong>عملیات محلی</strong><p>SQLite، رابط، OpenCode روی localhost و تشخیص سلامت هرگز از دستگاه خارج نمی‌شوند.</p></div><Badge tone="info">محلی</Badge></div>
          </div>
          <div className="security-note"><Lock size={14} /> برنامه هرگز جدول مسیریابی سیستم را تغییر نمی‌دهد و ترافیک نامرتبط را رهگیری نمی‌کند. URLهای فروشگاه استثناهای صریح‌اند، نه fallback پنهانی.</div>
        </GlassCard>
      </div>

      <div className="network-columns">
        <GlassCard className="network-config-card">
          <SectionHeader eyebrow="تنظیمات پروکسی" title="اتصال" subtitle="از یک نقطهٔ محلی HTTP یا SOCKS5 سایفون استفاده کن." />
          <div className="form-grid">
            <label className="field"><span>پروتکل</span>
              <select value={form.protocol} onChange={e => setForm(f => ({ ...f, protocol: e.target.value as 'http' | 'socks5' }))}>
                <option value="http">HTTP</option><option value="socks5">SOCKS5</option>
              </select>
            </label>
            <label className="field"><span>هاست</span><input value={form.host} onChange={e => setForm(f => ({ ...f, host: e.target.value }))} placeholder="127.0.0.1" /></label>
            <label className="field"><span>پورت</span><input type="number" min={1} max={65535} value={form.port} onChange={e => setForm(f => ({ ...f, port: Number(e.target.value) }))} /></label>
            <label className="field"><span>سیاست فروشگاه</span><select value={form.storePolicy} onChange={e => setForm(f => ({ ...f, storePolicy: e.target.value as 'direct' | 'proxy' }))}><option value="direct">مستقیم</option><option value="proxy">پروکسی</option></select></label>
            <label className="field"><span>نام کاربری پروکسی</span><div className="input-with-icon"><KeyRound size={14} /><input value={form.username} onChange={e => setForm(f => ({ ...f, username: e.target.value }))} placeholder={data?.config.hasAuth ? 'تنظیم‌شده — جایگزین کن' : 'optional'} autoComplete="off" /></div></label>
            <label className="field"><span>رمز پروکسی</span><div className="input-with-icon"><Lock size={14} /><input type="password" value={form.password} onChange={e => setForm(f => ({ ...f, password: e.target.value }))} placeholder="اختیاری" autoComplete="off" /></div></label>
            <label className="field"><span>مهلت درخواست (میلی‌ثانیه)</span><input type="number" min={1000} max={120000} step={1000} value={form.timeoutMs} onChange={e => setForm(f => ({ ...f, timeoutMs: Number(e.target.value) }))} /></label>
            <label className="field"><span>فاصلهٔ بررسی سلامت (میلی‌ثانیه)</span><input type="number" min={15000} max={3600000} step={5000} value={form.healthIntervalMs} onChange={e => setForm(f => ({ ...f, healthIntervalMs: Number(e.target.value) }))} /></label>
            <div className="field toggle-field"><span>الزام پروکسی</span><label className="switch-row"><input type="checkbox" checked={form.proxyRequired} onChange={e => setForm(f => ({ ...f, proxyRequired: e.target.checked }))} /><span className="switch" /><span>{form.proxyRequired ? 'بستن در خطا' : 'حالت تشخیصی'}</span></label></div>
          </div>
          <div className="form-actions">
            <button className="btn btn-primary" onClick={() => void save()} disabled={busy !== null}>{busy === 'save' ? <Loader2 size={15} className="spin" /> : <ShieldCheck size={15} />} Save policy</button>
            <button className="btn btn-ghost" onClick={() => void test()} disabled={busy !== null}><RefreshCw size={15} /> تست مجدد</button>
          </div>
          <div className="security-note"><Lock size={14} /> اطلاعات ورود با AES-256-GCM رمزنگاری می‌شود و هرگز لاگ یا به رابط برگردانده نمی‌شود.</div>
        </GlassCard>

        <div className="network-side">
          <GlassCard className="rail-card">
            <SectionHeader eyebrow="نقاط یافت‌شده" title="کشف سایفون" action={<Badge tone={data?.psiphonProcess ? 'ok' : 'warn'}>{data?.psiphonProcess ? 'پروسه پیدا شد' : 'پروسه نیست'}</Badge>} />
            {detected.length ? (
              <div className="detected-list">
                {detected.map(item => (
                  <button className="detected-row" key={`${item.protocol}-${item.port}`} onClick={() => useDetected(item)}>
                    <span className="detected-proto">{item.protocol}</span>
                    <span className="detected-addr">{item.host}:{item.port}</span>
                    <span className="detected-latency">{item.latencyMs} ms</span>
                    <ChevronRight size={14} />
                  </button>
                ))}
              </div>
            ) : (
              <div className="rail-empty">برای بررسی نقاط محلی سایفون، تشخیص را اجرا کن. هیچ چیزی خودکار تغییر نمی‌کند.</div>
            )}
          </GlassCard>

          <GlassCard className="rail-card leak-card">
            <SectionHeader eyebrow="امنیت" title="تست نشتی" action={<ShieldCheck size={17} className="muted-icon" />} />
            <p className="rail-copy">IP خروجی پروکسی و مستقیم را مقایسه می‌کند و با یک پروکسی مرده ثابت می‌کند fallback مستقیم پنهانی وجود ندارد.</p>
            <button className="btn btn-ghost btn-sm" onClick={() => void runLeak()} disabled={busy !== null}>{busy === 'leak' ? <Loader2 size={14} className="spin" /> : <ShieldCheck size={14} />} Run fail-closed test</button>
            {leak && (
              <div className={`leak-result ${leak.passed ? 'passed' : 'failed'}`}>
                <div className="leak-head">{leak.passed ? <CheckCircle2 size={17} /> : <XCircle size={17} />}<strong>{leak.passed ? 'پاس' : 'نیاز به بررسی'}</strong></div>
                <div className="leak-grid">
                  <div><span>IP پروکسی</span><strong className="mono">{leak.proxiedExitIp || '—'}</strong></div>
                  <div><span>IP مستقیم</span><strong className="mono">{leak.directExitIp || '—'}</strong></div>
                  <div><span>متفاوت</span><strong>{leak.distinctExitIps === null ? 'نامشخص' : leak.distinctExitIps ? 'بله' : 'نه'}</strong></div>
                  <div><span>بسته در خطا</span><strong>{leak.noSilentFallback ? 'بله' : 'نه'}</strong></div>
                </div>
                {leak.notes.map((note, i) => <p className="leak-note" key={i}>{note}</p>)}
              </div>
            )}
          </GlassCard>
        </div>
      </div>

      {loading && !data && <div className="page-loading"><Spinner /></div>}
      {error && <div className="inline-error">{error}</div>}
    </div>
  );
}

