import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, ArrowRight, BookOpen, ChevronRight, CircleDot, Cpu, FileText,
  FlaskConical, Gauge, Globe2, ListChecks, Loader2, Pause, Play, Rocket, Search,
  Sparkles, Square, Store, Trophy,
} from 'lucide-react';
import type { Overview, ResearchEvent, ResearchSession, Source } from '../lib/types';
import { api } from '../lib/api';
import { complexityFa, confidenceFa, formatDate, formatMb, phaseFa, phaseLabels } from '../lib/format';
import { usePolling } from '../lib/hooks';
import { useToast as useToastCtx } from '../lib/toast';
import { ResearchControls } from '../components/ResearchControls';
import { Badge, EmptyState, GlassCard, MetricBar, ScoreRing, SectionHeader, Spinner, StatusBadge } from '../components/ui';
import { LinkOut } from '../components/ui';

interface SessionDetail {
  session: ResearchSession;
  events: ResearchEvent[];
  sources: Source[];
  problems: Array<{ id: string; title: string; evidenceCount: number }>;
  candidates: Overview['latestIdeas'];
}

const eventTone = (type: string) => type === 'error' ? 'danger' : type === 'warning' ? 'warn' : type === 'report' ? 'ok' : type === 'candidate' ? 'purple' : 'neutral';
const eventIcon = (type: string) => {
  switch (type) {
    case 'source': return Search;
    case 'candidate': return Sparkles;
    case 'competitor': return Store;
    case 'report': return FileText;
    case 'warning': case 'error': return AlertTriangle;
    case 'problem': return ListChecks;
    default: return CircleDot;
  }
};

export default function HunterPage({ overview, refreshOverview }: { overview: Overview | null; refreshOverview: () => void }) {
  const toast = useToastCtx();
  const [niche, setNiche] = useState('');
  const [fast, setFast] = useState(false);
  const [starting, setStarting] = useState(false);
  const session = overview?.research || null;
  const { data: detail, error, refresh, loading } = usePolling<SessionDetail>(
    async () => {
      if (!session) throw new Error('no session');
      return api.get<SessionDetail>(`/research/${session.id}`);
    },
    3000,
    Boolean(session),
  );

  const [localDetail, setLocalDetail] = useState<SessionDetail | null>(null);
  useEffect(() => { if (detail) setLocalDetail(detail); }, [detail]);
  useEffect(() => { if (!session) setLocalDetail(null); }, [session?.id]);

  const events = localDetail?.events || [];
  const counts = localDetail?.session.counters || session?.counters || {};
  const sourceEvents = events.filter(e => e.type === 'source');
  const currentSource = sourceEvents[sourceEvents.length - 1]?.message || 'Waiting for the next source';
  const phaseIndex = localDetail?.session.phaseIndex || session?.phaseIndex || 0;
  const currentPhase = phaseFa(localDetail?.session.phase || session?.phase) || 'بی‌کار';

  const start = async () => {
    setStarting(true);
    try {
      const result = await api.post<{ session: ResearchSession }>('/research/start', { request: niche.trim() || 'Autonomous discovery of a validated mobile app opportunity', niche: niche.trim(), fast });
      toast.push(`Research queued (${result.session.id}).`, 'success');
      refreshOverview();
      window.setTimeout(() => void refresh(), 1200);
    } catch (err) {
      toast.push((err as Error).message, 'error');
    } finally { setStarting(false); }
  };

  const isActive = session && ['running', 'queued', 'paused'].includes(session.status);

  return (
    <div className="page hunter-page">
      <div className="hunter-head">
        <div>
          <div className="eyebrow"><span className="eyebrow-line" /> عامل پژوهش خودمختار</div>
          <h2 className="page-hero-title">شکارچی ایده</h2>
          <p className="page-hero-sub">نیازهای واقعی کاربران را کشف می‌کند، تقاضا را مستقل اعتبارسنجی می‌کند، رقبای ایرانی و بین‌المللی را می‌بیند و بر اساس شواهد امتیاز می‌دهد.</p>
        </div>
        <div className="hunter-badges">
          <Badge tone="purple">DeepSeek V4.1 Flash</Badge>
          <Badge tone="neutral">عامل فقط‌خواندنی</Badge>
          <Badge tone="ok">ابزارها بسته</Badge>
        </div>
      </div>

      <GlassCard className="hunter-start">
        <div className="hunter-start-copy">
          <span className="icon-tile tile-purple"><Rocket size={18} /></span>
          <div>
            <h3>{isActive ? 'یک چرخه در حال اجراست' : 'یک چرخهٔ جدید شروع کن'}</h3>
            <p>{isActive ? 'یک تسک سنگین فعال است. از کنترل‌های پایین استفاده کن یا بگذار کامل شود.' : 'اگر حوزهٔ خاصی مدنظر داری بنویس؛ خالی بگذار تا خودمختار بین شکایت‌های عمومی و فروشگاه‌ها بگردد.'}</p>
          </div>
        </div>
        {!isActive && (
          <div className="hunter-form">
            <div className="input-with-icon">
              <Search size={16} />
              <input value={niche} onChange={e => setNiche(e.target.value)} placeholder="مثلاً دانشجو، ضبط تماس، بودجه — یا خالی بگذار" maxLength={120} />
            </div>
            <label className="switch-row compact">
              <input type="checkbox" checked={fast} onChange={e => setFast(e.target.checked)} />
              <span className="switch" />
              <span>چرخهٔ سریع</span>
            </label>
            <button className={`btn btn-primary ${starting ? 'is-loading' : ''}`} onClick={() => void start()} disabled={starting}>
              {starting ? <Loader2 size={16} className="spin" /> : <Sparkles size={16} />} {starting ? 'در صف…' : 'شروع پژوهش'}
            </button>
          </div>
        )}
      </GlassCard>

      {!session && (
        <GlassCard>
          <EmptyState icon={BookOpen} title="هنوز پژوهشی ثبت نشده" description="اولین چرخه Hacker News، Stack Exchange، GitHub، Bing، مایکت، کافه‌بازار و گوگل‌پلی را بررسی می‌کند و URL اصلی منابع را ذخیره می‌کند." />
        </GlassCard>
      )}

      {session && (
        <>
          <div className="hunter-status-grid">
            <GlassCard className="hunter-phase-card" glow>
              <div className="hunter-phase-top">
                <div>
                  <div className="eyebrow">فاز فعلی</div>
                  <h2>{currentPhase}</h2>
                  <p className="muted">فاز {Math.max(1, phaseIndex)} از ۱۲ · {session.status === 'running' ? 'در حال اجرا' : session.status === 'paused' ? 'متوقف موقت' : session.status === 'completed' ? 'تکمیل‌شده' : session.status === 'failed' ? 'ناموفق' : session.status}</p>
                </div>
                <div className={`phase-orb ${session.status}`}><Gauge size={26} /></div>
              </div>
              <div className="phase-rail">
                {phaseLabels.map((label, i) => {
                  const done = i + 1 < phaseIndex;
                  const current = i + 1 === phaseIndex;
                  return (
                    <div className={`phase-step ${done ? 'done' : ''} ${current ? 'current' : ''}`} key={label} title={label}>
                      <span className="phase-step-dot">{done ? <ChevronRight size={10} /> : i + 1}</span>
                      <span className="phase-step-label">{label}</span>
                    </div>
                  );
                })}
              </div>
              <div className="current-source-line">
                <Globe2 size={14} />
                <span>{currentSource.replace(/^Collected:\s*/, '')}</span>
              </div>
              <ResearchControls session={localDetail?.session || session} onChanged={() => { refreshOverview(); void refresh(); }} />
            </GlassCard>

            <div className="hunter-metrics">
              <GlassCard className="stat-tile"><span className="stat-icon"><Search size={16} /></span><div><strong>{counts.sources || 0}</strong><span>منبع بررسی‌شده</span></div></GlassCard>
              <GlassCard className="stat-tile"><span className="stat-icon"><ListChecks size={16} /></span><div><strong>{counts.problems || 0}</strong><span>خوشهٔ مشکل</span></div></GlassCard>
              <GlassCard className="stat-tile"><span className="stat-icon"><Sparkles size={16} /></span><div><strong>{counts.candidates || 0}</strong><span>کاندید ساخته‌شده</span></div></GlassCard>
              <GlassCard className="stat-tile"><span className="stat-icon"><Store size={16} /></span><div><strong>{counts.competitors || 0}</strong><span>لیستینگ فروشگاه</span></div></GlassCard>
              <GlassCard className="stat-tile wide">
                <div className="resource-inline">
                  <span className="stat-icon"><Cpu size={16} /></span>
                  <div className="resource-inline-body">
                    <div><strong>{overview ? formatMb(overview.resource.availableMb) : '—'}</strong><span>رم آزاد</span></div>
                    <MetricBar label="فضای حافظه" value={overview?.resource.availableMb || 0} max={overview?.resource.totalMb || 1} caption={overview?.resource.level || '—'} tone={overview?.resource.level === 'critical' ? 'red' : overview?.resource.level === 'warning' ? 'amber' : 'green'} />
                  </div>
                </div>
              </GlassCard>
            </div>
          </div>

          <div className="hunter-lower">
            <GlassCard className="event-panel">
              <SectionHeader
                eyebrow="ردپای ممیزی"
                title="رویدادهای پژوهش"
                subtitle="هر خط یک رویداد ذخیره‌شده از خط لولهٔ واقعی است؛ هیچ پیشرفت شبیه‌سازی‌شده‌ای وجود ندارد."
                action={<Badge tone="neutral">{events.length} رویداد</Badge>}
              />
              <div className="event-log">
                {events.length === 0 && <div className="rail-empty">در انتظار اولین رویداد…</div>}
                {[...events].reverse().map(event => {
                  const Icon = eventIcon(event.type);
                  return (
                    <div className={`event-row ${event.type === 'error' ? 'is-error' : event.type === 'warning' ? 'is-warning' : ''}`} key={event.id}>
                      <span className={`event-icon tone-${eventTone(event.type)}`}><Icon size={13} /></span>
                      <div className="event-body">
                        <p>{event.message}</p>
                        <span>{new Date(event.ts).toLocaleTimeString('fa-IR')} · {event.phase}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </GlassCard>

            <div className="hunter-side">
              <GlassCard className="rail-card">
                <SectionHeader eyebrow="جلسه" title="پروندهٔ پژوهش" />
                <div className="detail-kv"><span>وضعیت</span><StatusBadge status={session.status} /></div>
                <div className="detail-kv"><span>شناسه</span><strong className="mono">{session.id}</strong></div>
                <div className="detail-kv"><span>شروع</span><strong>{formatDate(session.startedAt || session.createdAt)}</strong></div>
                <div className="detail-kv"><span>جلسهٔ هوش مصنوعی</span><strong className="mono small">{session.opencodeSessionId ? session.opencodeSessionId.slice(0, 18) : 'pending'}</strong></div>
                <div className="detail-kv"><span>هشدارها</span><strong>{counts.warnings || 0}</strong></div>
                <div className="detail-kv"><span>تکراری ردشده</span><strong>{counts.duplicates || 0}</strong></div>
                {session.error && <div className="inline-warning small">{session.error}</div>}
              </GlassCard>

              <GlassCard className="rail-card">
                <SectionHeader eyebrow="کاندیدها" title="ایده‌های در حال شکل‌گیری" />
                {localDetail?.candidates?.length ? (
                  <div className="mini-idea-list">
                    {localDetail.candidates.slice(0, 4).map(c => (
                      <div className="mini-idea" key={c.id}>
                        <ScoreRing score={c.totalScore} size={44} label={false} />
                        <div><strong>{c.title}</strong><span>اطمینان {confidenceFa(c.confidence)} · {complexityFa(c.complexity)}</span></div>
                      </div>
                    ))}
                  </div>
                ) : <div className="rail-empty">کاندیدها بعد از فاز خوشه‌بندی ظاهر می‌شوند.</div>}
              </GlassCard>

              <GlassCard className="rail-card">
                <SectionHeader eyebrow="شواهد" title="آخرین منابع" />
                {localDetail?.sources?.length ? (
                  <div className="source-mini-list">
                    {localDetail.sources.slice(0, 6).map(source => (
                      <div className="source-mini" key={source.id}>
                        <span className="source-type">{source.sourceType.replace(/_/g, ' ')}</span>
                        <LinkOut url={source.url}>{source.title || source.url}</LinkOut>
                      </div>
                    ))}
                  </div>
                ) : <div className="rail-empty">URL منابع همان لحظهٔ دریافت ذخیره می‌شود.</div>}
              </GlassCard>
            </div>
          </div>
        </>
      )}

      {loading && !localDetail && <div className="page-loading"><Spinner label="بارگذاری پروندهٔ پژوهش" /></div>}
      {error && error !== 'no session' && <div className="inline-error">{error}</div>}
    </div>
  );
}
