import { useMemo, useState } from 'react';
import {
  Activity, ArrowLeft, BellRing, BrainCircuit, CheckCircle2, CircleDollarSign, Clock3,
  Cpu, FolderKanban, Gauge, HardDrive, Lightbulb, MemoryStick, Network, Play, Rocket,
  Server, Sparkles, Square, Store, Users, Wallet, Zap,
} from 'lucide-react';
import type { AnalyticsPayload, Candidate, Overview, PageKey, WorkerRecord } from '../lib/types';
import { api } from '../lib/api';
import { usePolling } from '../lib/hooks';
import { formatDate, formatMb, relativeTime } from '../lib/format';
import { useToast } from '../lib/toast';

export function toman(value: number): string {
  const n = Math.round(Number(value) || 0);
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${Math.round(n / 1000)}K`;
  return String(n);
}

const STATUS_FA: Record<string, string> = {
  idea: 'ایده', discovered: 'کشف‌شده', validated: 'اعتبارسنجی‌شده', planned: 'برنامه‌ریزی‌شده',
  building: 'در حال ساخت', qa_passed: 'آمادهٔ انتشار', ready_for_publish: 'آمادهٔ انتشار',
  ready_for_store: 'آمادهٔ فروشگاه', under_review: 'در صف بررسی', submitted: 'ارسال‌شده',
  published: 'منتشرشده', approved: 'تأییدشده', rejected: 'ردشده', needs_repair: 'نیاز به تعمیر',
  needs_attention: 'نیاز به توجه', publishing: 'در حال انتشار', failed: 'ناموفق', cancelled: 'لغو‌شده',
  online: 'آنلاین', busy: 'مشغول', offline: 'آفلاین', revoked: 'لغو دسترسی',
};
export function statusFa(status: string): string { return STATUS_FA[status] || status; }
export function statusTone(status: string): string {
  if (['published', 'approved', 'qa_passed', 'ready_for_publish', 'ready_for_store', 'online', 'completed', 'done', 'passed'].includes(status)) return 'ok';
  if (['under_review', 'submitted', 'building', 'busy', 'running', 'claimed', 'planned', 'validated', 'publishing', 'queued'].includes(status)) return 'warn';
  if (['needs_repair', 'needs_attention', 'failed', 'rejected', 'offline', 'revoked'].includes(status)) return 'bad';
  return 'info';
}

function Sparkline({ values, color = '#a78bfa' }: { values: number[]; color?: string }) {
  const safe = values.length ? values : [0, 0, 0, 0, 0, 0];
  const max = Math.max(1, ...safe);
  const w = 120, h = 26;
  const pts = safe.map((v, i) => `${(i / Math.max(1, safe.length - 1)) * w},${h - (v / max) * (h - 4) - 2}`).join(' ');
  const fill = `${pts} ${w},${h} 0,${h}`;
  const id = useMemo(() => `sp-${Math.random().toString(36).slice(2, 8)}`, []);
  return (
    <svg className="neo-stat-spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.35" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <polygon points={fill} fill={`url(#${id})`} />
      <polyline points={pts} fill="none" stroke={color} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function WorkerCard({ worker, onClick }: { worker: WorkerRecord; onClick: () => void }) {
  const tel = worker.telemetry as Record<string, unknown>;
  const hw = worker.hardware as Record<string, unknown>;
  const cap = worker.capacity as Record<string, unknown>;
  const ram = Number(tel.availableMemMb || 0);
  const total = Number(hw.totalMemMb || tel.totalMemMb || 1);
  const ramUsedPct = Math.max(0, Math.min(100, Math.round(((total - ram) / total) * 100)));
  const cpu = Math.round(Number(tel.cpuPercent || 0));
  const ringValue = worker.online ? Math.max(4, Math.round(((ramUsedPct + cpu) / 2))) : 0;
  const tone = !worker.online ? 'var(--red)' : ringValue > 82 ? 'var(--red)' : ringValue > 62 ? 'var(--amber)' : 'var(--green)';
  return (
    <button className={`neo-worker-card ${worker.online ? '' : 'offline'}`} onClick={onClick} title={worker.name}>
      <div className="neo-worker-head">
        <div className="neo-worker-name"><Server size={13} /><span>{worker.name}</span></div>
        <span className="neo-worker-status"><i className={`neo-dot ${worker.status}`} />{worker.online ? 'آنلاین' : 'آفلاین'}</span>
      </div>
      <div className="neo-ring" style={{ ['--ring-value' as string]: ringValue, ['--ring-color' as string]: tone }}>
        <div className="neo-ring-inner"><strong>{worker.online ? `${ringValue}%` : '—'}</strong><small>بار کاری</small></div>
      </div>
      <div className="neo-worker-metrics">
        <span>RAM: <b>{ramUsedPct}%</b></span>
        <span>CPU: <b>{cpu}%</b></span>
        <span>OpenCode: <b>{worker.activeOpencode || 0}/{Number(cap.maxOpenCode || 0)}</b></span>
        <span>تسک: <b>{worker.currentTasks.length}</b></span>
      </div>
      <div className="neo-worker-role">
        <Zap size={11} />
        <span>{worker.currentTasks.length ? worker.currentTasks.map(t => t.title).join(' · ').slice(0, 42) : (worker.online ? 'آماده برای دریافت کار' : 'در انتظار اتصال مجدد')}</span>
      </div>
    </button>
  );
}

export default function OverviewPage({ data, loading, error, onNavigate, onOpenCandidate, onOpenProject, refresh }: {
  data: Overview | null;
  loading: boolean;
  error: string | null;
  onNavigate: (page: PageKey) => void;
  onOpenCandidate: (candidate: Candidate) => void;
  onOpenProject?: (projectId: string) => void;
  refresh: () => void;
}) {
  const toast = useToast();
  const dist = data?.distributed;
  const [ramOpen, setRamOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [ramForm, setRamForm] = useState({ warning: 1400, critical: 800, builds: 3, browserMin: 10, autoScale: true });
  const { data: analytics } = usePolling<AnalyticsPayload>(() => api.get('/analytics'), 20_000);
  const { data: workersData } = usePolling<{ workers: WorkerRecord[] }>(() => api.get('/network/workers'), 8000);

  const openRam = () => {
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
  const post = async (key: string, path: string, body?: unknown, message?: string) => {
    setBusy(key);
    try {
      await api.post(path, body || {});
      if (message) toast.push(message, 'success');
      refresh();
    } catch (err) { toast.push((err as Error).message, 'error'); }
    finally { setBusy(null); }
  };
  const saveRam = async () => {
    setBusy('save');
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
      toast.push('تنظیمات منابع ذخیره شد.', 'success');
      refresh();
    } catch (err) { toast.push((err as Error).message, 'error'); }
    finally { setBusy(null); }
  };
  const autoTune = async () => {
    setBusy('auto');
    try {
      const res = await api.post<{ applied?: { effectiveAgents?: number } }>('/system/autotune');
      toast.push(`بهینه‌سازی خودکار انجام شد: ${res.applied?.effectiveAgents || 0} ایجنت ساخت هم‌زمان.`, 'success');
      refresh();
    } catch (err) { toast.push((err as Error).message, 'error'); }
    finally { setBusy(null); }
  };

  if (!data) {
    return <div className="page-loading">{error ? <div className="inline-error">{error}</div> : <span className="spinner-wrap"><Sparkles size={16} className="spin" /> اتصال به هسته…</span>}</div>;
  }

  const owner = data.setup.ownerName?.trim() || 'Amiraligrr';
  const res = data.resource;
  const system = data.system || dist?.system;
  const projects = dist?.projects;
  const workers = dist?.workers;
  const tasks = dist?.tasks;
  const stats = [
    { label: 'اپ در حال تولید', value: projects?.developing ?? 0, foot: `${tasks?.running || 0} تسک در حال اجرا · ${data.autopilot?.currentBuilds.length || 0} ساخت محلی`, icon: Rocket, tone: '#a78bfa', spark: analytics?.timeline.map(t => t.created) || [] },
    { label: 'اپ منتشرشده', value: projects?.published ?? 0, foot: `${projects?.underReview || 0} در صف بررسی مایکت`, icon: CheckCircle2, tone: '#2ee6a6', spark: analytics?.timeline.map(t => t.completed) || [] },
    { label: 'میانگین قیمت پیشنهادی', value: `${toman(projects?.avgPriceToman || 0)} ${projects?.avgPriceToman ? 'تومان' : ''}`.trim(), foot: `${projects?.priced || 0} پروژه قیمت‌گذاری‌شده`, icon: CircleDollarSign, tone: '#fbbf5a', spark: analytics?.pricing.map(p => p.count) || [] },
    { label: 'کل ایده‌ها', value: projects?.totalIdeas ?? data.stats.candidates, foot: `${projects?.activeResearch || 0} پژوهش فعال · ${workers?.online || 0} ورکر آنلاین`, icon: Lightbulb, tone: '#38e1ff', spark: analytics?.categories.map(c => c.count) || [] },
  ];

  const cpuPct = Math.round(res.cpuPercent || 0);
  const ramPct = res.totalMb ? Math.round((res.usedMb / res.totalMb) * 100) : 0;
  const overallPct = Math.round((cpuPct + ramPct) / 2);
  const overallTone = overallPct > 80 ? 'var(--amber)' : 'var(--purple)';
  const primaryUse = data.autopilot?.enabled && !data.core.paused;

  const recentActivity = dist?.recentActivity || [];
  const recentProjects = dist?.recentProjects || [];

  return (
    <div className="neo-page">
      <section className="neo-hero">
        <div className="neo-hero-copy">
          <div className="neo-hero-kicker">APPFACTORY AUTONOMOUS NETWORK</div>
          <h1 className="neo-hero-title">سلام <span>{owner}</span>!</h1>
          <p className="neo-hero-sub">
            {primaryUse
              ? `${data.autopilot?.label || 'کارخانهٔ اپلیکیشن شما در حال فعالیت است.'} — شبکهٔ توزیع‌شده با ${workers?.online || 0} ورکر آنلاین آمادهٔ استفاده از حداکثر توان سیستم است.`
              : data.core.paused ? 'توقف کامل فعال است؛ همهٔ بازوها و ورکرها در حالت آماده‌باش هستند.' : 'خلبان خودکار خاموش است؛ برای شروع تولید خودکار آن را فعال کن.'}
          </p>
          <div className="neo-hero-actions">
            <span className="neo-live-pill"><span className={`neo-dot ${primaryUse ? 'online' : 'offline'}`} />{primaryUse ? 'همهٔ سیستم‌ها در حال کار هستند' : data.core.paused ? 'توقف کامل' : 'غیرفعال'}</span>
            <button className="neo-btn primary" onClick={() => onNavigate('workers')}><Network size={14} /> مدیریت ورکرها</button>
            <button className="neo-btn" onClick={() => onNavigate('projects')}><FolderKanban size={14} /> پروژه‌ها</button>
            <button className="neo-btn" onClick={openRam}><MemoryStick size={14} /> کنترل منابع</button>
          </div>
        </div>
        <div className="neo-hero-orbit" aria-hidden="true">
          <span className="neo-orb-ring" />
          <img src="/appfactory-icon.png" alt="" />
        </div>
      </section>

      {data.core.paused && (
        <div className="inline-error" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <span>توقف کامل فعال است — همهٔ بازوها، پژوهش و ساخت متوقف‌اند.</span>
          <button className="neo-btn primary sm" onClick={() => void post('start', '/control/start', undefined, 'همهٔ بازوها دوباره فعال شدند.')} disabled={busy !== null}>شروع مجدد</button>
        </div>
      )}

      <section className="neo-stats">
        {stats.map(item => {
          const Icon = item.icon;
          return (
            <div className="neo-stat-card" key={item.label} style={{ ['--tone' as string]: item.tone }}>
              <div className="neo-stat-top">
                <span className="neo-stat-icon"><Icon size={17} /></span>
                <span className="neo-stat-label">{item.label}</span>
              </div>
              <div className="neo-stat-value">{item.value}</div>
              <div className="neo-stat-foot">{item.foot}</div>
              <Sparkline values={item.spark} color={item.tone} />
            </div>
          );
        })}
      </section>

      <div className="neo-grid-main">
        <div className="neo-col">
          <section className="neo-card">
            <div className="neo-card-head">
              <h3><Network size={16} /> شبکهٔ ورکرها <span className="neo-pill ok"><i className="neo-dot online" /> {workers?.online || 0} آنلاین از {workers?.total || 0}</span></h3>
              <button className="neo-btn sm" onClick={() => onNavigate('workers')}>مدیریت ورکرها <ArrowLeft size={13} /></button>
            </div>
            <div className="neo-workers-grid">
              <button className="neo-worker-card" onClick={() => onNavigate('resources')} title="سرور مرکزی">
                <div className="neo-worker-head">
                  <div className="neo-worker-name"><Server size={13} /><span>سرور مرکزی</span></div>
                  <span className="neo-worker-status"><i className="neo-dot online" />آنلاین</span>
                </div>
                <div className="neo-ring" style={{ ['--ring-value' as string]: overallPct, ['--ring-color' as string]: overallTone }}>
                  <div className="neo-ring-inner"><strong>{overallPct}%</strong><small>بار کاری</small></div>
                </div>
                <div className="neo-worker-metrics">
                  <span>RAM: <b>{ramPct}%</b></span>
                  <span>CPU: <b>{cpuPct}%</b></span>
                  <span>OpenCode: <b>{res.opencode.rssMb}MB</b></span>
                  <span>تسک: <b>{data.autopilot?.currentBuilds.length || 0}</b></span>
                </div>
                <div className="neo-worker-role"><Zap size={11} /><span>هماهنگ‌کنندهٔ شبکه · ساخت محلی · {system?.osName || ''}</span></div>
              </button>
              {(workersData?.workers || []).slice(0, 3).map(worker => <WorkerCard key={worker.id} worker={worker} onClick={() => onNavigate('workers')} />)}
            </div>
            {!workers?.total && (
              <div className="neo-row neo-small neo-muted" style={{ marginTop: 10, justifyContent: 'space-between' }}>
                <span>هنوز ورکر دیگری متصل نیست. با ساختن کد ثبت‌نام، کامپیوتر دوم را به شبکه وصل کن.</span>
                <button className="neo-btn sm primary" onClick={() => onNavigate('workers')}>افزودن ورکر</button>
              </div>
            )}
          </section>

          <section className="neo-card">
            <div className="neo-card-head">
              <h3><FolderKanban size={16} /> آخرین پروژه‌ها</h3>
              <button className="neo-btn sm" onClick={() => onNavigate('projects')}>مشاهده همه <ArrowLeft size={13} /></button>
            </div>
            {recentProjects.length ? (
              <div className="neo-projects-grid">
                {recentProjects.slice(0, 4).map(project => (
                  <button key={project.id} className="neo-project-card" onClick={() => onOpenProject ? onOpenProject(project.id) : onNavigate('projects')}>
                    <div className="neo-row" style={{ flexWrap: 'nowrap' }}>
                      <span className="neo-app-icon" style={{ ['--icon-a' as string]: String((project.design.palette as string[] | undefined)?.[0] || '#8b5cf6'), ['--icon-b' as string]: String((project.design.palette as string[] | undefined)?.[1] || '#0ea5e9') }}>{project.appName?.[0] || 'A'}</span>
                      <div style={{ minWidth: 0, textAlign: 'start' }}>
                        <div className="neo-project-name">{project.appName || project.title}</div>
                        <div className="neo-project-meta">{project.packageName || project.sourceNodeId}</div>
                      </div>
                    </div>
                    <div className="neo-row" style={{ justifyContent: 'space-between' }}>
                      <span className={`neo-pill ${statusTone(project.status)}`}>{statusFa(project.status)}</span>
                      <span className="neo-small neo-muted">{project.score ? `امتیاز ${project.score}` : ''}</span>
                    </div>
                    <div className="neo-project-footer">
                      <span className="neo-small neo-muted">{Number(project.pricing.priceToman) ? `${Number(project.pricing.priceToman).toLocaleString('fa-IR')} تومان` : 'قیمت‌گذاری نشده'}</span>
                      <span className="neo-small neo-dim">{relativeTime(project.updatedAt)}</span>
                    </div>
                  </button>
                ))}
              </div>
            ) : (
              <div className="neo-empty">
                <FolderKanban size={22} />
                <span>هنوز پروژه‌ای ثبت نشده است. ایده‌ای را تأیید کن تا خط تولید شروع به کار کند.</span>
                <button className="neo-btn sm primary" onClick={() => onNavigate('ideas')}>مشاهده ایده‌ها</button>
              </div>
            )}
          </section>
        </div>

        <div className="neo-col">
          <section className="neo-card">
            <div className="neo-card-head">
              <h3><Gauge size={16} /> وضعیت کلی سیستم</h3>
              <span className="neo-small neo-dim">{system?.osName || 'Linux'} · {system?.cpuThreads || res.processCount} رشته</span>
            </div>
            <div className="neo-system-layout">
              <div className="neo-big-ring" style={{ ['--ring-value' as string]: overallPct, ['--ring-color' as string]: overallTone }}>
                <div><strong>{overallPct}%</strong><span>استفادهٔ منابع</span></div>
              </div>
              <div className="neo-system-bars">
                <div className="neo-bar-row"><span>CPU</span><div className="neo-bar-track"><div className="neo-bar-fill" style={{ width: `${cpuPct}%`, ['--bar-color' as string]: '#a78bfa' }} /></div><b>{cpuPct}%</b></div>
                <div className="neo-bar-row"><span>RAM</span><div className="neo-bar-track"><div className="neo-bar-fill" style={{ width: `${ramPct}%`, ['--bar-color' as string]: '#38bdf8' }} /></div><b>{ramPct}%</b></div>
                <div className="neo-bar-row"><span>Swap</span><div className="neo-bar-track"><div className="neo-bar-fill" style={{ width: `${Math.min(100, res.swapPercent || 0)}%`, ['--bar-color' as string]: '#2ee6a6' }} /></div><b>{res.swapPercent}%</b></div>
                <div className="neo-bar-row"><span>Network</span><div className="neo-bar-track"><div className="neo-bar-fill" style={{ width: data.network.health?.ok ? '88%' : '12%', ['--bar-color' as string]: data.network.health?.ok ? '#fbbf5a' : '#fb7185' }} /></div><b>{data.network.health?.ok ? `${data.network.health.latencyMs ?? 0}ms` : 'قطع'}</b></div>
              </div>
            </div>
            <div className="neo-row" style={{ marginTop: 14, gap: 8 }}>
              <span className="neo-pill ok"><Cpu size={11} /> {workers?.capacityAgents || 0} ایجنت ساخت</span>
              <span className="neo-pill info"><HardDrive size={11} /> {system?.freeDiskGb ?? '—'}GB دیسک آزاد</span>
              <span className="neo-pill"><MemoryStick size={11} /> {formatMb(res.availableMb)} آزاد</span>
            </div>
            {system && (
              <div className="neo-small neo-dim" style={{ marginTop: 10, lineHeight: 1.8 }}>
                تشخیص خودکار: {system.cpuThreads} رشتهٔ CPU · {Math.round(system.totalMemMb / 1024)}GB رم · پیشنهاد {system.recommendedAgents} ایجنت هم‌زمان
              </div>
            )}
          </section>

          <section className="neo-card">
            <div className="neo-card-head">
              <h3><Activity size={16} /> فعالیت‌های اخیر</h3>
              <button className="neo-btn sm ghost" onClick={() => onNavigate('activity')}>همه</button>
            </div>
            {recentActivity.length ? (
              <div className="neo-activity-list">
                {recentActivity.slice(0, 6).map(item => {
                  const tone = item.severity === 'error' || /fail|error|needs_repair/i.test(item.type) ? 'var(--red)' : /myket|arion|publish|approved/i.test(item.type) ? 'var(--green)' : /task|build|worker|network/i.test(item.type) ? 'var(--blue)' : 'var(--purple)';
                  return (
                    <div className="neo-activity-item" key={item.id}>
                      <span className="neo-activity-icon" style={{ ['--tone' as string]: tone }}>
                        {/task|build/i.test(item.type) ? <Zap size={13} /> : /myket|publish/i.test(item.type) ? <Store size={13} /> : /worker|network/i.test(item.type) ? <Network size={13} /> : /fail|error/i.test(item.type) ? <BellRing size={13} /> : <Sparkles size={13} />}
                      </span>
                      <div className="neo-activity-body">
                        <div className="neo-activity-title">{item.title || item.detail}</div>
                        <div className="neo-activity-meta"><Clock3 size={10} /> {relativeTime(item.ts)} {item.projectName ? `· ${item.projectName}` : ''}</div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="neo-empty"><Sparkles size={20} /><span>فعالیتی ثبت نشده است.</span></div>
            )}
          </section>

          <section className="neo-card" style={{ padding: 12 }}>
            <img src="/arion-banner.jpg" alt="ARION" className="neo-arion-banner" />
            <div className="neo-between" style={{ marginTop: 10 }}>
              <div>
                <div style={{ fontWeight: 650, fontSize: 12 }}>اکوسیستم ARION</div>
                <div className="neo-small neo-muted">هویت، تحلیل، تبلیغات و همگام‌سازی ابری</div>
              </div>
              <button className="neo-btn sm" onClick={() => onNavigate('arion')}>جزئیات</button>
            </div>
          </section>
        </div>
      </div>

      {ramOpen && (
        <div className="neo-modal-layer" onClick={() => setRamOpen(false)}>
          <div className="neo-modal" onClick={e => e.stopPropagation()}>
            <div className="neo-modal-head">
              <h2><MemoryStick size={18} /> کنترل مصرف رم و توقف کامل</h2>
              <button className="neo-icon-btn" onClick={() => setRamOpen(false)} aria-label="بستن">✕</button>
            </div>
            <p className="neo-small neo-muted" style={{ lineHeight: 1.9, marginBottom: 10 }}>
              تعیین کن AppFactory چقدر اجازه دارد از رم استفاده کند. با «توقف کامل» همهٔ بازوها، پژوهش و ساخت‌ها فوراً متوقف می‌شوند.
            </p>
            <div className="neo-row" style={{ marginBottom: 10 }}>
              <span className="neo-pill">رم آزاد: {res.availableMb} MB</span>
              <span className="neo-pill">کل: {res.totalMb} MB</span>
              <span className="neo-pill">سواپ: {res.swapPercent}٪</span>
              <span className="neo-pill">OpenCode: {res.opencode.rssMb} MB</span>
              {system && <span className="neo-pill info">پیشنهاد این سیستم: {system.recommendedAgents} ایجنت</span>}
            </div>
            <div className="neo-row" style={{ marginBottom: 10 }}>
              <button className="neo-btn primary sm" onClick={() => void autoTune()} disabled={busy !== null}>{busy === 'auto' ? '…' : `اعمال خودکار برای این سیستم (${system?.recommendedAgents || 2} ایجنت)`}</button>
              <button className="neo-btn sm" onClick={() => setRamForm(f => ({ ...f, warning: 1900, critical: 1200, builds: 1, browserMin: 2, autoScale: false }))}>مصرف کم (۱ ساخت)</button>
              <button className="neo-btn sm" onClick={() => setRamForm(f => ({ ...f, warning: 1400, critical: 800, builds: 2, browserMin: 5, autoScale: false }))}>متعادل (۲ ساخت)</button>
              <button className="neo-btn sm" onClick={() => setRamForm(f => ({ ...f, warning: 1100, critical: 650, builds: 3, browserMin: 10, autoScale: false }))}>زیاد (۳ ساخت)</button>
            </div>
            <div className="neo-form-grid">
              <label className="neo-field full"><span>حداقل رم آزاد برای شروع کار سنگین: {ramForm.warning} MB</span><input type="range" min={600} max={8000} step={100} value={ramForm.warning} onChange={e => setRamForm(f => ({ ...f, warning: Number(e.target.value), critical: Math.min(f.critical, Number(e.target.value) - 100) }))} /></label>
              <label className="neo-field full"><span>آستانهٔ بحرانی توقف ساخت: {ramForm.critical} MB</span><input type="range" min={300} max={4000} step={100} value={ramForm.critical} onChange={e => setRamForm(f => ({ ...f, critical: Number(e.target.value) }))} /></label>
              <label className="neo-field full" style={{ opacity: ramForm.autoScale ? 0.65 : 1 }}><span>حداکثر ساخت هم‌زمان: {ramForm.autoScale ? (system?.recommendedAgents || ramForm.builds) : ramForm.builds} {ramForm.autoScale ? '(خودکار)' : ''}</span><input type="range" min={1} max={16} step={1} disabled={ramForm.autoScale} value={ramForm.autoScale ? (system?.recommendedAgents || ramForm.builds) : ramForm.builds} onChange={e => setRamForm(f => ({ ...f, builds: Number(e.target.value) }))} /></label>
              <label className="neo-field full" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><input type="checkbox" checked={ramForm.autoScale} onChange={e => setRamForm(f => ({ ...f, autoScale: e.target.checked, builds: e.target.checked ? (system?.recommendedAgents || f.builds) : f.builds }))} /><span>تنظیم خودکار تعداد ایجنت‌ها بر اساس سخت‌افزار این سیستم</span></label>
              <label className="neo-field full"><span>بستن مرورگر بیکار بعد از: {ramForm.browserMin} دقیقه</span><input type="range" min={1} max={30} step={1} value={ramForm.browserMin} onChange={e => setRamForm(f => ({ ...f, browserMin: Number(e.target.value) }))} /></label>
            </div>
            <div className="neo-row" style={{ marginTop: 12 }}>
              <button className="neo-btn primary sm" onClick={() => void saveRam()} disabled={busy !== null}>{busy === 'save' ? '…' : 'ذخیرهٔ محدودیت‌ها'}</button>
              <button className="neo-btn sm" onClick={() => void post('free', '/control/free-memory', undefined, 'پاکسازی رم انجام شد.')} disabled={busy !== null}>{busy === 'free' ? '…' : 'آزادسازی رم الآن'}</button>
              <button className="neo-btn sm" onClick={() => void post('oc', '/control/ensure-opencode', undefined, 'OpenCode بررسی/راه‌اندازی شد.')} disabled={busy !== null}>{busy === 'oc' ? '…' : 'بررسی OpenCode'}</button>
            </div>
            <div style={{ borderTop: '1px solid var(--stroke)', marginTop: 14, paddingTop: 12, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {data.core.paused ? (
                <button className="neo-btn primary" onClick={() => void post('start', '/control/start', undefined, 'AppFactory دوباره شروع کرد.')} disabled={busy !== null}><Play size={14} /> شروع مجدد همهٔ کارها</button>
              ) : (
                <button className="neo-btn danger" onClick={() => void post('stop', '/control/stop-all', undefined, 'همهٔ کارها متوقف شد.')} disabled={busy !== null}><Square size={13} /> توقف کامل همهٔ کارها (پژوهش، ساخت، انتشار)</button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

