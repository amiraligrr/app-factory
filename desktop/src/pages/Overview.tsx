import { useMemo, useState } from 'react';
import {
  Activity, ArrowRight, BrainCircuit, ChevronRight, Clock3, Cpu, Globe2, MemoryStick,
  Radio, Send, ShieldCheck, Sparkles, Trophy, Zap,
} from 'lucide-react';
import type { Candidate, Overview, PageKey } from '../lib/types';
import { api } from '../lib/api';
import { formatDate, formatMb, phaseFa, relativeTime } from '../lib/format';
import { useToast } from '../lib/toast';
import { ResearchControls } from '../components/ResearchControls';
import { OpportunityCard } from '../components/OpportunityCard';
import { Badge, EmptyState, GlassCard, MetricBar, SectionHeader, StatusDot, Spinner } from '../components/ui';

export default function OverviewPage({ data, loading, error, onNavigate, onOpenCandidate, refresh }: {
  data: Overview | null;
  loading: boolean;
  error: string | null;
  onNavigate: (page: PageKey) => void;
  onOpenCandidate: (candidate: Candidate) => void;
  refresh: () => void;
}) {
  const toast = useToast();
  const [starting, setStarting] = useState(false);
  const [ramOpen, setRamOpen] = useState(false);
  const [ramBusy, setRamBusy] = useState<string | null>(null);
  const [ramForm, setRamForm] = useState({ warning: 1400, critical: 800, builds: 3, browserMin: 10, autoScale: true });
  const greeting = useMemo(() => {
    const h = new Date().getHours();
    return h < 12 ? 'صبح بخیر' : h < 18 ? 'ظهر بخیر' : 'عصر بخیر';
  }, []);

  const openRamModal = () => {
    if (data) {
      setRamForm({
        warning: data.resource.thresholds.warningAvailableMb,
        critical: data.resource.thresholds.criticalAvailableMb,
        builds: data.autopilot?.maxConcurrentBuilds || data.system?.recommendedAgents || 2,
        browserMin: Math.max(1, Math.round(data.resource.thresholds.browserIdleShutdownMs / 60_000)),
        autoScale: data.autopilot?.autoScale !== false,
      });
    }
    setRamOpen(true);
  };
  const applyPreset = (mode: 'low' | 'balanced' | 'high') => {
    const base = { autoScale: false };
    if (mode === 'low') setRamForm({ ...base, warning: 1900, critical: 1200, builds: 1, browserMin: 2 });
    else if (mode === 'balanced') setRamForm({ ...base, warning: 1400, critical: 800, builds: 2, browserMin: 5 });
    else setRamForm({ ...base, warning: 1100, critical: 650, builds: 3, browserMin: 10 });
  };
  const applyAutoTune = async () => {
    setRamBusy('auto');
    try {
      const res = await api.post<{ profile?: { recommendedAgents?: number }; applied?: { effectiveAgents?: number } }>('/system/autotune');
      const agents = res.applied?.effectiveAgents || res.profile?.recommendedAgents || 2;
      toast.push(`بهینه‌سازی خودکار انجام شد: ${agents} ایجنت ساخت هم‌زمان بر اساس سخت‌افزار این سیستم.`, 'success');
      refresh();
    } catch (err) { toast.push((err as Error).message, 'error'); }
    finally { setRamBusy(null); }
  };
  const saveRamSettings = async () => {
    setRamBusy('save');
    try {
      await api.put('/config', {
        resources: {
          warningAvailableMb: ramForm.warning,
          criticalAvailableMb: Math.min(ramForm.critical, ramForm.warning - 100),
          recoveryAvailableMb: ramForm.warning + 600,
          browserIdleShutdownMs: Math.max(30_000, ramForm.browserMin * 60_000),
        },
        autopilot: { maxConcurrentBuilds: ramForm.builds, autoScale: ramForm.autoScale },
      });
      toast.push('تنظیمات مصرف رم ذخیره شد.', 'success');
      refresh();
    } catch (err) { toast.push((err as Error).message, 'error'); }
    finally { setRamBusy(null); }
  };
  const stopEverything = async () => {
    setRamBusy('stop');
    try {
      const res = await api.post<{ cancelledBuilds?: number }>('/control/stop-all');
      toast.push(`همهٔ کارها متوقف شد${res.cancelledBuilds ? ` (${res.cancelledBuilds} ساخت لغو شد)` : ''}.`, 'success');
      refresh();
    } catch (err) { toast.push((err as Error).message, 'error'); }
    finally { setRamBusy(null); }
  };
  const startEverything = async () => {
    setRamBusy('start');
    try {
      await api.post('/control/start');
      toast.push('AppFactory دوباره شروع کرد؛ چرخهٔ پژوهش و ساخت از سر گرفته می‌شود.', 'success');
      refresh();
    } catch (err) { toast.push((err as Error).message, 'error'); }
    finally { setRamBusy(null); }
  };
  const freeMemoryNow = async () => {
    setRamBusy('free');
    try {
      const res = await api.post<{ memory?: { stoppedEmulator?: boolean; killedAvds?: number; stoppedGradle?: number } }>('/control/free-memory');
      const m = res.memory;
      const parts: string[] = [];
      if (m?.stoppedEmulator) parts.push('امولاتور Genymotion بسته شد');
      if (m?.killedAvds) parts.push(`${m.killedAvds} امولاتور غیرمجاز AVD بسته شد`);
      if (m?.stoppedGradle) parts.push('دیمن‌های Gradle/Kotlin آزاد شدند');
      toast.push(parts.length ? `رم آزاد شد: ${parts.join('، ')}.` : 'پاکسازی رم انجام شد.', 'success');
      refresh();
    } catch (err) { toast.push((err as Error).message, 'error'); }
    finally { setRamBusy(null); }
  };
  const ensureOpencode = async () => {
    setRamBusy('oc');
    try {
      const res = await api.post<{ opencode?: { ok?: boolean; already?: boolean; started?: boolean; error?: string } }>('/control/ensure-opencode');
      toast.push(res.opencode?.ok ? (res.opencode.already ? 'OpenCode سالم است.' : 'OpenCode دوباره راه‌اندازی شد.') : `OpenCode بالا نیامد: ${res.opencode?.error || 'خطا'}`, res.opencode?.ok ? 'success' : 'error');
      refresh();
    } catch (err) { toast.push((err as Error).message, 'error'); }
    finally { setRamBusy(null); }
  };

  if (!data) {
    return <div className="page-loading">{error ? <div className="inline-error">{error}</div> : <Spinner label="Connecting to the core" />}</div>;
  }

  const { resource, research, network, telegram, model, opencode } = data;
  const ownerName = data.setup.ownerName?.trim() || 'مالک';
  const active = research && ['running', 'queued', 'paused'].includes(research.status);
  const counters = research?.counters || {};

  const startResearch = async () => {
    if (active) { onNavigate('hunter'); return; }
    setStarting(true);
    try {
      await api.post('/research/start', { request: 'Autonomous discovery of a validated mobile app opportunity' });
      toast.push('چرخهٔ پژوهش در صف قرار گرفت. شکارچی ایده شروع میکند.', 'success');
      refresh();
      onNavigate('hunter');
    } catch (err) {
      toast.push((err as Error).message, 'error');
    } finally { setStarting(false); }
  };

  return (
    <div className="page overview-page">
      <section className="hero glass-card">
        <div className="hero-glow hero-glow-a" />
        <div className="hero-glow hero-glow-b" />
        <div className="hero-copy">
          <div className="eyebrow"><span className="eyebrow-line" /> هوش خودمختار اپلیکیشن</div>
          <h2>{greeting}، {ownerName}.</h2>
          <p className="hero-lead">
            هستهٔ پژوهش تو {active ? 'در حال پردازش یک چرخهٔ زندهٔ شواهد است' : 'آماده و در انتظار است'}. یک مرورگر، یک تسک سنگین،
            صفر عدد ساختگی — هر فرصت به منبعی قابل بازکردن وصل است.
          </p>
          <div className="hero-actions">
            <button className={`btn btn-primary ${starting ? 'is-loading' : ''}`} onClick={() => void startResearch()} disabled={starting}>
              <Sparkles size={16} /> {active ? 'باز کردن پژوهش زنده' : starting ? 'در صف…' : 'شروع پژوهش'}
            </button>
            <button className="btn btn-ghost" onClick={() => onNavigate('opportunities')}>
              <Trophy size={16} /> فرصت‌ها <span className="btn-count">{data.stats.candidates}</span>
            </button>
            <button className="btn btn-ghost" onClick={openRamModal}><MemoryStick size={16} /> کنترل رم و توقف</button>
          </div>
          <div className="hero-footnote">
            <ShieldCheck size={14} /> خروجی اجباری از پروکسی با تأیید fail-closed
            <span className="dot-sep">·</span> مدل {model.provider}/{model.model}
          </div>
        </div>

        <div className="hero-orb-wrap" aria-hidden="true">
          <div className="hero-orb">
            <div className="orb-core"><BrainCircuit size={34} strokeWidth={1.4} /></div>
            <div className="orb-ring orb-ring-1" />
            <div className="orb-ring orb-ring-2" />
            <div className="orb-ring orb-ring-3" />
          </div>
          <div className="orb-caption">
            <span className="live-orb is-live" /> هسته {data.core.status === 'online' ? 'فعال' : data.core.status}
          </div>
          <div className="orb-stat">
            <span>میانگین امتیاز فرصت</span>
            <strong>{data.stats.avgScore}<small>/100</small></strong>
          </div>
        </div>
      </section>

      {data.autopilot && (
        <section className="glass-card" style={{ marginBottom: 16, padding: 18 }}>
          <div className="status-card-head" style={{ marginBottom: 8 }}>
            <span className="icon-tile tile-purple"><BrainCircuit size={18} /></span>
            <Badge tone={data.autopilot.enabled ? 'ok' : 'warn'}>{data.autopilot.enabled ? 'خلبان خودکار روشن' : 'خاموش'}</Badge>
            <Badge tone="purple">{data.autopilot.maxConcurrentBuilds} بازوی ساخت</Badge>
            {data.deploy && <Badge tone={data.deploy.hasPanelCredentials ? 'ok' : 'warn'}>بازوی مایکت {data.deploy.hasPanelCredentials ? 'آماده' : 'بدون ورود'}</Badge>}
            {data.evolution && <Badge tone={data.evolution.running ? 'info' : 'neutral'}>تکامل v{data.evolution.version || 0}</Badge>}
          </div>
          <p style={{ margin: '4px 0 10px', color: 'var(--text-soft)' }}>{data.autopilot.label}</p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
            {data.autopilot.currentResearch
              ? <span className="chip"><StatusDot tone="ok" pulse /><span>پژوهش: {data.autopilot.currentResearch.phase}</span></span>
              : <span className="chip"><StatusDot tone="neutral" /><span>پژوهش: در انتظار شروع</span></span>}
            {(data.autopilot.currentBuilds || []).map(build => (
              <span key={build.id} className="chip"><StatusDot tone="ok" pulse /><span>ساخت {build.appName} · {build.percent}٪</span></span>
            ))}
            {!(data.autopilot.currentBuilds || []).length && <span className="chip"><StatusDot tone="neutral" /><span>بازوهای ساخت: آزاد</span></span>}
            <button className="chip" onClick={() => onNavigate('requests')}><span>کلیدهای در انتظار: {data.requests?.pending || 0}</span></button>
            <button className="chip" onClick={() => onNavigate('evolution')}><span>تکامل خودکار</span></button>
          </div>
        </section>
      )}

      {data.core.paused && (
        <div className="inline-error" style={{ marginBottom: 14, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <span>⏸ همهٔ بازوهای AppFactory متوقف شده‌اند.</span>
          <button className="btn btn-primary btn-sm" onClick={() => void startEverything()} disabled={ramBusy !== null}>▶️ شروع مجدد</button>
        </div>
      )}
      {ramOpen && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(4,6,15,0.72)', backdropFilter: 'blur(10px)', zIndex: 200, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }} onClick={() => setRamOpen(false)}>
          <div className="glass-card" style={{ width: 'min(640px, 94vw)', maxHeight: '90vh', overflow: 'auto', padding: 24 }} onClick={ev => ev.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
              <h2 style={{ margin: 0, fontSize: 20 }}>کنترل مصرف رم و توقف کامل</h2>
              <button className="icon-button" onClick={() => setRamOpen(false)} aria-label="بستن">✕</button>
            </div>
            <p style={{ color: 'var(--muted)', fontSize: 13, lineHeight: 1.8, marginTop: 0 }}>
              تعیین کن AppFactory چقدر اجازه دارد از رم استفاده کند. وقتی رم آزاد کمتر از حد تعیین‌شده شود، ساخت‌های جدید محدود یا متوقف می‌شوند، مرورگر بیکار بسته می‌شود و امولاتور Genymotion آزاد می‌شود. با دکمهٔ «توقف کامل» همهٔ بازوها، پژوهش و ساخت‌ها فوراً متوقف می‌شوند.
            </p>
            <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 10, fontSize: 13 }}>
              <span className="chip">رم آزاد: {data.resource.availableMb} MB</span>
              <span className="chip">کل: {data.resource.totalMb} MB</span>
              <span className="chip">سواپ: {data.resource.swapPercent}٪</span>
              <span className="chip">OpenCode: {data.resource.opencode.rssMb} MB</span>
            </div>
            {data.system && (
              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginBottom: 12, fontSize: 12 }}>
                <span className="chip">سیستم: {data.system.osName} · {data.system.cpuThreads} رشته CPU · {(data.system.totalMemMb / 1024).toFixed(1)}GB رم</span>
                <span className="chip">پیشنهاد این سیستم: {data.system.recommendedAgents} ایجنت هم‌زمان</span>
                <span className="chip">حالت فعلی: {data.autopilot?.autoScale !== false ? 'خودکار بر اساس سخت‌افزار' : 'دستی'}</span>
              </div>
            )}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 16 }}>
              <button className="btn btn-primary btn-sm" onClick={() => void applyAutoTune()} disabled={ramBusy !== null}>{ramBusy === 'auto' ? '…' : `اعمال خودکار برای این سیستم (${data.system?.recommendedAgents || data.autopilot?.recommendedAgents || 2} ایجنت)`}</button>
              <button className="btn btn-ghost btn-sm" onClick={() => applyPreset('low')}>مصرف کم (۱ ساخت)</button>
              <button className="btn btn-ghost btn-sm" onClick={() => applyPreset('balanced')}>متعادل (۲ ساخت)</button>
              <button className="btn btn-ghost btn-sm" onClick={() => applyPreset('high')}>زیاد (۳ ساخت)</button>
            </div>
            <div className="form-grid">
              <label className="field field-full">
                <span>حداقل رم آزاد برای شروع کار سنگین: {ramForm.warning} MB</span>
                <input type="range" min={600} max={8000} step={100} value={ramForm.warning} onChange={e => setRamForm(f => ({ ...f, warning: Number(e.target.value), critical: Math.min(f.critical, Number(e.target.value) - 100) }))} />
              </label>
              <label className="field field-full">
                <span>آستانهٔ بحرانی توقف کامل ساخت: {ramForm.critical} MB</span>
                <input type="range" min={300} max={4000} step={100} value={ramForm.critical} onChange={e => setRamForm(f => ({ ...f, critical: Number(e.target.value) }))} />
              </label>
              <label className="field field-full" style={{ opacity: ramForm.autoScale ? 0.65 : 1 }}>
                <span>حداکثر ساخت همزمان: {ramForm.autoScale ? (data.system?.recommendedAgents || ramForm.builds) : ramForm.builds} {ramForm.autoScale ? '(خودکار)' : ''}</span>
                <input type="range" min={1} max={16} step={1} disabled={ramForm.autoScale} value={ramForm.autoScale ? (data.system?.recommendedAgents || ramForm.builds) : ramForm.builds} onChange={e => setRamForm(f => ({ ...f, builds: Number(e.target.value) }))} />
              </label>
              <label className="field field-full" style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
                <input type="checkbox" checked={ramForm.autoScale} onChange={e => setRamForm(f => ({ ...f, autoScale: e.target.checked, builds: e.target.checked ? (data.system?.recommendedAgents || f.builds) : f.builds }))} />
                <span>تنظیم خودکار تعداد ایجنت‌های ساخت بر اساس سخت‌افزار این سیستم (پیشنهاد: {data.system?.recommendedAgents || data.autopilot?.recommendedAgents || 2} ایجنت)</span>
              </label>
              <label className="field field-full">
                <span>بستن مرورگر بیکار بعد از: {ramForm.browserMin} دقیقه</span>
                <input type="range" min={1} max={30} step={1} value={ramForm.browserMin} onChange={e => setRamForm(f => ({ ...f, browserMin: Number(e.target.value) }))} />
              </label>
            </div>
            <div className="form-actions" style={{ marginTop: 14 }}>
              <button className="btn btn-primary btn-sm" onClick={() => void saveRamSettings()} disabled={ramBusy !== null}>{ramBusy === 'save' ? '…' : 'ذخیرهٔ محدودیت‌ها'}</button>
              <button className="btn btn-ghost btn-sm" onClick={() => void freeMemoryNow()} disabled={ramBusy !== null}>{ramBusy === 'free' ? '…' : '🧹 آزادسازی رم الآن'}</button>
              <button className="btn btn-ghost btn-sm" onClick={() => void ensureOpencode()} disabled={ramBusy !== null}>{ramBusy === 'oc' ? '…' : '🔄 بررسی/راه‌اندازی OpenCode'}</button>
            </div>
            <p style={{ color: 'var(--muted)', fontSize: 12, lineHeight: 1.8, margin: '12px 0 0' }}>
              برای خاموش کردن کامل و آزادسازی کل رم (کانتینر داکر + runner + سرویس OpenCode + دیمن‌های Gradle) در ترمینال بزن: <code dir="ltr">./scripts/stop.sh --docker</code> — برای شروع دوباره: <code dir="ltr">./scripts/docker.sh up</code>
            </p>
            <div style={{ borderTop: '1px solid var(--stroke)', marginTop: 18, paddingTop: 16, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              {data.core.paused ? (
                <button className="btn btn-primary" onClick={() => void startEverything()} disabled={ramBusy !== null}>▶️ شروع مجدد همهٔ کارها</button>
              ) : (
                <button className="btn btn-danger" onClick={() => void stopEverything()} disabled={ramBusy !== null} style={{ background: 'rgba(255,107,107,0.16)', color: '#ff8b8b', border: '1px solid rgba(255,107,107,0.4)' }}>⏸ توقف کامل همهٔ کارها (پژوهش، ساخت، انتشار)</button>
              )}
            </div>
          </div>
        </div>
      )}
      <section className="status-grid">
        <button className="status-card glass-card" onClick={() => onNavigate('settings')}>
          <div className="status-card-head"><span className="icon-tile tile-purple"><BrainCircuit size={18} /></span><StatusDot tone={opencode.ok ? 'ok' : 'danger'} pulse={opencode.ok} /><span className="status-word">{opencode.ok ? 'متصل' : 'آفلاین'}</span></div>
          <h3>OpenCode Go</h3>
          <p>{opencode.baseUrl?.replace('http://', '') || 'سرویس محلی'} · {opencode.version || 'نامشخص'}</p>
          <div className="status-card-foot"><span>{model.model}</span><span>{opencode.latencyMs ?? '—'} میلی‌ثانیه</span></div>
        </button>
        <button className="status-card glass-card" onClick={() => onNavigate('telegram')}>
          <div className="status-card-head"><span className="icon-tile tile-cyan"><Send size={17} /></span><StatusDot tone={telegram.running ? 'ok' : telegram.configured ? 'warn' : 'neutral'} pulse={telegram.running} /><span className="status-word">{telegram.running ? 'در حال گوش دادن' : telegram.configured ? 'متوقف' : 'تنظیم نشده'}</span></div>
          <h3>تلگرام</h3>
          <p>{telegram.botUsername ? `@${telegram.botUsername}` : 'پولینگ طولانی · مالک خصوصی'}</p>
          <div className="status-card-foot"><span>{telegram.commandsHandled} فرمان</span><span>{telegram.updatesReceived} به‌روزرسانی</span></div>
        </button>
        <button className="status-card glass-card" onClick={() => onNavigate('network')}>
          <div className="status-card-head"><span className="icon-tile tile-blue"><Globe2 size={17} /></span><StatusDot tone={network.health?.ok ? 'ok' : 'danger'} pulse={network.health?.ok} /><span className="status-word">{network.health?.ok ? 'سالم' : 'در دسترس نیست'}</span></div>
          <h3>سایفون</h3>
          <p>{network.proxy} · خروج {network.health?.exitIp || 'نامشخص'}</p>
          <div className="status-card-foot"><span>فروشگاه‌ها: {network.storePolicy === 'direct' ? 'مستقیم' : 'پروکسی'}</span><span>{network.health?.latencyMs ?? '—'} میلی‌ثانیه</span></div>
        </button>
        <button className="status-card glass-card" onClick={() => onNavigate('resources')}>
          <div className="status-card-head"><span className="icon-tile tile-green"><MemoryStick size={17} /></span><StatusDot tone={resource.level === 'normal' ? 'ok' : resource.level === 'warning' ? 'warn' : 'danger'} /><span className="status-word">{resource.level === 'normal' ? 'عادی' : resource.level === 'warning' ? 'هشدار' : 'بحرانی'}</span></div>
          <h3>حافظه</h3>
          <p>{formatMb(resource.availableMb)} آزاد از {formatMb(resource.totalMb)}</p>
          <div className="status-card-foot"><span>سواپ {resource.swapPercent}٪</span><span>پردازنده {resource.cpuPercent}٪</span></div>
        </button>
      </section>

      <div className="overview-grid">
        <section className="overview-main">
          <GlassCard className="research-panel">
            <SectionHeader
              eyebrow="شکارچی ایده"
              title={research ? research.title : 'پژوهش فعالی وجود ندارد'}
              subtitle={research ? research.phase : 'برای کشف، اعتبارسنجی و امتیازدهی فرصتهای واقعی یک چرخه شروع کن.'}
              action={<button className="text-link" onClick={() => onNavigate('hunter')}>باز کردن شکارچی <ChevronRight size={14} /></button>}
            />
            {research ? (
              <>
                <div className="phase-dots">
                  {Array.from({ length: 12 }).map((_, i) => (
                    <span key={i} className={`phase-dot ${i + 1 < (research.phaseIndex || 1) ? 'done' : ''} ${i + 1 === (research.phaseIndex || 1) && active ? 'current' : ''}`} title={`Phase ${i + 1}`} />
                  ))}
                </div>
                <div className="research-counts">
                  <div><span>{counters.sources || 0}</span><small>منبع</small></div>
                  <div><span>{counters.problems || 0}</span><small>مشکل</small></div>
                  <div><span>{counters.candidates || 0}</span><small>کاندید</small></div>
                  <div><span>{counters.competitors || 0}</span><small>رقیب</small></div>
                  <div className="queue-count"><span>{data.queue.pending}</span><small>در صف</small></div>
                </div>
                <ResearchControls session={research} onChanged={refresh} />
              </>
            ) : (
              <EmptyState
                icon={Radio}
                title="موتور پژوهش در انتظار است"
                description="شکارچی شکایتهای عمومی را جستجو میکند، تقاضا را خوشهبندی میکند، مایکت، کافهبازار و گوگلپلی را بررسی میکند و گزارش مستند میسازد."
                action={<button className={`btn btn-primary btn-sm ${starting ? 'is-loading' : ''}`} onClick={() => void startResearch()} disabled={starting}><Zap size={15} /> شروع چرخهٔ خودمختار</button>}
              />
            )}
          </GlassCard>

          <div className="opp-section">
            <SectionHeader
              eyebrow="آخرین اطلاعات"
              title="فرصت‌های کشف‌شده"
              subtitle="امتیازدهی بر اساس تقاضای واقعی و شواهد فروشگاه‌ها."
              action={<button className="text-link" onClick={() => onNavigate('opportunities')}>همه <ArrowRight size={14} /></button>}
            />
            {data.latestIdeas.length ? (
              <div className="opp-grid">
                {data.latestIdeas.slice(0, 2).map(candidate => <OpportunityCard key={candidate.id} candidate={candidate} onOpen={onOpenCandidate} />)}
              </div>
            ) : (
              <GlassCard className="empty-card">
                <EmptyState icon={Trophy} title="هنوز فرصتی وجود ندارد" description="گزارش‌ها فقط بعد از جمع‌آوری شواهد واقعی و لیستینگ‌های فروشگاه ظاهر می‌شوند." />
              </GlassCard>
            )}
          </div>
        </section>

        <aside className="overview-rail">
          <GlassCard className="rail-card">
            <SectionHeader eyebrow="علائم حیاتی" title="نبض سیستم" />
            <MetricBar label="حافظهٔ آزاد" value={resource.availableMb} max={resource.totalMb} caption={formatMb(resource.availableMb)} tone={resource.level === 'critical' ? 'red' : resource.level === 'warning' ? 'amber' : 'green'} />
            <MetricBar label="سواپ مصرفی" value={resource.swapPercent} max={100} caption={`${resource.swapPercent}%`} tone={resource.swapPercent > 70 ? 'red' : 'purple'} />
            <MetricBar label="پردازنده" value={resource.cpuPercent} max={100} caption={`${resource.cpuPercent}%`} tone="cyan" />
            <div className="process-list">
              <div><span>هسته</span><strong>{resource.ownRssMb} MB</strong></div>
              <div><span>مرورگر</span><strong>{resource.browser.rssMb} MB</strong></div>
              <div><span>OpenCode</span><strong>{resource.opencode.rssMb} MB</strong></div>
            </div>
            <div className="rail-note"><Cpu size={14} /> همزمانی {resource.concurrencyLimit} · صف {data.queue.size}</div>
          </GlassCard>

          <GlassCard className="rail-card">
            <SectionHeader eyebrow="جریان زنده" title="فعالیت اخیر" action={<Activity size={16} className="muted-icon" />} />
            {data.recentEvents.length ? (
              <div className="activity-list">
                {data.recentEvents.slice(0, 7).map(event => (
                  <div className="activity-item" key={`${event.sessionId}-${event.id}`}>
                    <span className={`activity-dot ${event.type === 'error' || event.type === 'warning' ? 'warn' : event.type === 'report' ? 'good' : ''}`} />
                    <div>
                      <p>{event.message}</p>
                      <span><Clock3 size={11} /> {relativeTime(event.ts)} · {phaseFa(event.phase)}</span>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="rail-empty">فعالیتی ثبت نشده. یک چرخهٔ پژوهش شروع کن.</div>
            )}
          </GlassCard>

          <GlassCard className="rail-card accent-card">
            <div className="accent-card-head"><span className="icon-tile tile-purple"><ShieldCheck size={17} /></span><Badge tone="purple">سیاست تأییدشده</Badge></div>
            <h3>بدون fallback پنهانی</h3>
            <p>دامنه‌های تحت سیاست پروکسی در صورت خطا بسته می‌شوند. آخرین تست، IP خروجی را مقایسه و پروکسی مرده را آزمایش کرد.</p>
            <button className="text-link" onClick={() => onNavigate('network')}>اجرای تشخیص <ArrowRight size={14} /></button>
          </GlassCard>
          <div className="last-updated"><span className="live-orb is-live" /> زنده · به‌روزرسانی {formatDate(data.core.startedAt)}</div>
        </aside>
      </div>
      {loading && <div className="page-veil"><Spinner /></div>}
      {error && <div className="inline-error">{error}</div>}
    </div>
  );
}
