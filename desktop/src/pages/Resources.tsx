import { useEffect, useState } from 'react';
import {
  Activity, AlertTriangle, CheckCircle2, Cpu, HardDrive, Loader2, MemoryStick,
  ArrowLeftRight, RefreshCw, Server, ShieldCheck, SlidersHorizontal, Terminal, Globe2,
} from 'lucide-react';
import type { AppConfig, ResourceSnapshot } from '../lib/types';
import { api } from '../lib/api';
import { formatDate, formatMb } from '../lib/format';
import { usePolling } from '../lib/hooks';
import { useToast } from '../lib/toast';
import { Badge, GlassCard, MetricBar, SectionHeader, Spinner, StatusDot } from '../components/ui';

interface ConfigPayload { config: AppConfig }

export default function ResourcesPage() {
  const toast = useToast();
  const { data, error, loading, refresh } = usePolling<{ snapshot: ResourceSnapshot; browser: { available: boolean; running: boolean } }>(() => api.get('/resources'), 3000);
  const { data: configData } = usePolling<ConfigPayload>(() => api.get('/config'), 30_000);
  const [form, setForm] = useState({ warningAvailableMb: 1200, criticalAvailableMb: 500, recoveryAvailableMb: 1600, maxConcurrentResearch: 1, browserIdleShutdownMs: 600000 });
  const [initialized, setInitialized] = useState(false);
  const [busy, setBusy] = useState(false);
  const snapshot = data?.snapshot;

  useEffect(() => {
    if (!configData || initialized) return;
    const r = configData.config.resources;
    setForm({ warningAvailableMb: r.warningAvailableMb, criticalAvailableMb: r.criticalAvailableMb, recoveryAvailableMb: r.recoveryAvailableMb, maxConcurrentResearch: r.maxConcurrentResearch, browserIdleShutdownMs: r.browserIdleShutdownMs });
    setInitialized(true);
  }, [configData, initialized]);

  const save = async () => {
    setBusy(true);
    try {
      await api.put('/config', { resources: form });
      toast.push('Resource thresholds saved.', 'success');
      await refresh();
    } catch (err) { toast.push((err as Error).message, 'error'); } finally { setBusy(false); }
  };

  if (!snapshot) return <div className="page-loading">{error ? <div className="inline-error">{error}</div> : <Spinner label="Sampling resources" />}</div>;

  const ramPercent = Math.round((snapshot.usedMb / snapshot.totalMb) * 100);
  const tone = snapshot.level === 'critical' ? 'red' : snapshot.level === 'warning' ? 'amber' : 'green';

  return (
    <div className="page resources-page">
      <div className="page-head">
        <div>
          <div className="eyebrow"><span className="eyebrow-line" /> MEMORY-FIRST CONTROL</div>
          <h2 className="page-hero-title">منابع</h2>
          <p className="page-hero-sub">یک تسک سنگین، یک مرورگر و پردازش‌های محدود. آستانه‌ها از ماشین‌های ۴ گیگابایتی هم محافظت می‌کنند.</p>
        </div>
        <div className={`resource-level-pill level-${snapshot.level}`}>
          <StatusDot tone={snapshot.level === 'normal' ? 'ok' : snapshot.level === 'warning' ? 'warn' : 'danger'} pulse={snapshot.level !== 'normal'} />
          {snapshot.level === 'normal' ? 'عادی' : snapshot.level === 'warning' ? 'هشدار' : 'بحرانی'}
        </div>
      </div>

      <div className="resource-top-grid">
        <GlassCard className="gauge-card" glow>
          <div className="gauge-ring" style={{ ['--used' as string]: `${ramPercent * 3.6}deg` }}>
            <div className="gauge-inner">
              <MemoryStick size={20} />
              <strong>{ramPercent}%</strong>
              <span>رم مصرفی</span>
            </div>
          </div>
          <div className="gauge-copy">
            <div className="eyebrow">حافظه</div>
            <h2>{formatMb(snapshot.availableMb)} <span>آزاد</span></h2>
            <p>{formatMb(snapshot.usedMb)} مصرف از {formatMb(snapshot.totalMb)} · سواپ {snapshot.swapPercent}٪</p>
            <div className="gauge-mini"><MetricBar label="فضای آزاد" value={snapshot.availableMb} max={snapshot.totalMb} caption={formatMb(snapshot.availableMb)} tone={tone} /></div>
          </div>
        </GlassCard>

        <GlassCard className="gauge-card">
          <div className="mini-gauge">
            <div className="mini-gauge-head"><Cpu size={17} /><span>پردازنده</span><strong>{snapshot.cpuPercent}%</strong></div>
            <MetricBar label="پردازشگر" value={snapshot.cpuPercent} max={100} caption={`load ${snapshot.load1}`} tone="cyan" />
            <div className="mini-rows">
              <div><span>بار ۱ دقیقه</span><strong>{snapshot.load1}</strong></div>
              <div><span>بار ۵ دقیقه</span><strong>{snapshot.load5}</strong></div>
              <div><span>پردازش‌های ردیابی‌شده</span><strong>{snapshot.processCount}</strong></div>
            </div>
          </div>
        </GlassCard>

        <GlassCard className="gauge-card">
          <div className="mini-gauge">
            <div className="mini-gauge-head"><ArrowLeftRight size={17} /><span>سواپ</span><strong>{snapshot.swapPercent}%</strong></div>
            <MetricBar label="سواپ مصرفی" value={snapshot.swapUsedMb} max={snapshot.swapTotalMb || 1} caption={`${formatMb(snapshot.swapUsedMb)} / ${formatMb(snapshot.swapTotalMb)}`} tone={snapshot.swapPercent > 70 ? 'red' : 'purple'} />
            <div className="mini-rows">
              <div><span>آستانهٔ بحرانی</span><strong>{formatMb(snapshot.thresholds.criticalAvailableMb)}</strong></div>
              <div><span>آستانهٔ هشدار</span><strong>{formatMb(snapshot.thresholds.warningAvailableMb)}</strong></div>
              <div><span>آستانهٔ بازیابی</span><strong>{formatMb(snapshot.thresholds.recoveryAvailableMb)}</strong></div>
            </div>
          </div>
        </GlassCard>
      </div>

      <div className="resource-columns">
        <GlassCard className="process-card">
          <SectionHeader eyebrow="بودجهٔ پردازش" title="چه چیزی حافظه مصرف می‌کند" action={<Badge tone={snapshot.canScheduleHeavy ? 'ok' : 'warn'}>{snapshot.canScheduleHeavy ? 'تسک سنگین مجاز' : 'تسک سنگین به تعویق افتاد'}</Badge>} />
          <div className="process-table">
            <div className="process-row head"><span>گروه پردازش</span><span>حافظه</span><span>تعداد</span><span>نقش</span></div>
            <div className="process-row"><span><Server size={14} /> هستهٔ AppFactory</span><strong>{snapshot.ownRssMb} MB</strong><span>1</span><span className="muted">هسته + API</span></div>
            <div className="process-row"><span><Globe2 size={14} /> مرورگر پژوهش</span><strong>{snapshot.browser.rssMb} MB</strong><span>{snapshot.browser.count}</span><span className="muted">یک پروفایل</span></div>
            <div className="process-row"><span><Terminal size={14} /> OpenCode</span><strong>{snapshot.opencode.rssMb} MB</strong><span>{snapshot.opencode.count}</span><span className="muted">سرویس مشترک</span></div>
          </div>
          <div className="resource-note"><Activity size={14} /> هر {snapshot.thresholds.monitorIntervalMs / 1000} ثانیه · صف {snapshot.queueSize} · همزمانی {snapshot.concurrencyLimit} · خاموشی مرورگر بیکار {Math.round(snapshot.thresholds.browserIdleShutdownMs / 60000)} دقیقه</div>
          {snapshot.recommendations.length > 0 && (
            <div className="recommendation-list">
              {snapshot.recommendations.map((recommendation, i) => <div key={i} className="inline-warning small"><AlertTriangle size={13} /> {recommendation}</div>)}
            </div>
          )}
          <div className="resource-note subtle"><HardDrive size={14} /> این دستگاه {formatMb(snapshot.totalMb)} رم دارد. پیش‌فرض‌ها برای سیستم ۴ گیگابایتی امن‌اند.</div>
        </GlassCard>

        <GlassCard className="resource-config-card">
          <SectionHeader eyebrow="محافظ‌ها" title="آستانه‌های حافظه" subtitle="هیسترزیس از توقف/ادامهٔ سریع و نوسانی جلوگیری می‌کند." action={<SlidersHorizontal size={17} className="muted-icon" />} />
          <div className="form-grid">
            <label className="field"><span>هشدار زیر (MB)</span><input type="number" min={100} value={form.warningAvailableMb} onChange={e => setForm(f => ({ ...f, warningAvailableMb: Number(e.target.value) }))} /></label>
            <label className="field"><span>بحرانی زیر (MB)</span><input type="number" min={50} value={form.criticalAvailableMb} onChange={e => setForm(f => ({ ...f, criticalAvailableMb: Number(e.target.value) }))} /></label>
            <label className="field"><span>بازیابی بالای (MB)</span><input type="number" min={100} value={form.recoveryAvailableMb} onChange={e => setForm(f => ({ ...f, recoveryAvailableMb: Number(e.target.value) }))} /></label>
            <label className="field"><span>حد همزمانی</span><input type="number" min={1} max={3} value={form.maxConcurrentResearch} onChange={e => setForm(f => ({ ...f, maxConcurrentResearch: Number(e.target.value) }))} /></label>
            <label className="field field-full"><span>خاموشی مرورگر بیکار (دقیقه)</span><input type="number" min={1} max={60} value={Math.round(form.browserIdleShutdownMs / 60000)} onChange={e => setForm(f => ({ ...f, browserIdleShutdownMs: Number(e.target.value) * 60000 }))} /></label>
          </div>
          <div className="form-actions">
            <button className="btn btn-primary" onClick={() => void save()} disabled={busy}>{busy ? <Loader2 size={15} className="spin" /> : <ShieldCheck size={15} />} Save guardrails</button>
            <button className="btn btn-ghost" onClick={() => void refresh()}><RefreshCw size={15} /> تازه‌سازی</button>
          </div>
          <div className="threshold-explain">
            <div><strong>عادی</strong><p>تسک سنگین جدید مجاز است.</p></div>
            <div><strong>هشدار</strong><p>فعالیت پس‌زمینه کم می‌شود؛ کار سنگین منتظر فضای کافی می‌ماند.</p></div>
            <div><strong>بحرانی</strong><p>زمان‌بندی سنگین جدید بسته می‌شود و پژوهش فعال در نقطهٔ امن متوقف می‌شود.</p></div>
          </div>
          <div className="security-note"><CheckCircle2 size={14} /> مدیر منابع هرگز پردازش ناشناخته را نمی‌کشد و فرض نمی‌کند سواپ سیستم اشباع‌شده را پایدار می‌کند.</div>
        </GlassCard>
      </div>

      <div className="measurement-strip glass-card">
        <div><span>آخرین نمونه</span><strong>{formatDate(snapshot.timestamp)}</strong></div>
        <div><span>حافظهٔ AppFactory</span><strong>{snapshot.ownRssMb} MB</strong></div>
        <div><span>حافظهٔ مرورگر</span><strong>{snapshot.browser.rssMb} MB</strong></div>
        <div><span>حافظهٔ OpenCode</span><strong>{snapshot.opencode.rssMb} MB</strong></div>
        <div><span>اندازهٔ صف</span><strong>{snapshot.queueSize}</strong></div>
      </div>
      {loading && !data && <Spinner />}
      {error && <div className="inline-error">{error}</div>}
    </div>
  );
}

