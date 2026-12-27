import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle, ArrowLeft, Check, CheckCircle2, CircleHelp, ExternalLink, FileText,
  Filter, Layers3, Lightbulb, Link2, Loader2, MessageSquare, RefreshCw, Search, X,
  ShieldAlert, Sparkles, Star, Store, Target, Trophy, XCircle,
} from 'lucide-react';
import type { Candidate, CandidateStatus, Competitor, Source } from '../lib/types';
import { api, fetchText } from '../lib/api';
import { complexityFa, confidenceFa, formatDate } from '../lib/format';
import { usePolling } from '../lib/hooks';
import { useToast } from '../lib/toast';
import { Markdown } from '../components/Markdown';
import { OpportunityCard } from '../components/OpportunityCard';
import { Badge, EmptyState, GlassCard, ScoreRing, SectionHeader, Spinner, StatusBadge } from '../components/ui';

interface DetailResponse {
  opportunity: Candidate;
  report: ReportJson | null;
}

interface ReportJson {
  opportunity?: { recommendation?: string; recommendationReason?: string; confidenceReason?: string; concept?: string; problem?: string; targetAudience?: string; proposedSolution?: string };
  demandEvidence?: { assessment?: string; independentDomains?: number; sourceCount?: number };
  competitors?: { weaknesses?: Array<{ store: string; name?: string; weaknesses: string[] }>; countingRule?: string };
  monetization?: { strategy?: string; adPlacements?: string; premium?: string; notes?: string };
  developmentEstimate?: { complexity?: string; weeks?: string; backend?: string; maintenance?: string; costs?: string };
  risks?: string[];
  mvpFeatures?: string[];
  differentiators?: string[];
  estimates?: string[];
  hypotheses?: string[];
  limitations?: string[];
}

const SCORE_LABELS: Record<string, string> = {
  demand: 'شواهد تقاضا',
  competitorWeakness: 'ضعف رقبا',
  audience: 'مخاطب و پذیرش',
  monetization: 'درآمدزایی',
  feasibility: 'امکان‌سنجی ساخت',
  retention: 'ماندگاری کاربر',
  marketing: 'بازاریابی ارگانیک',
};

const statusActions: Array<{ status: CandidateStatus; label: string; icon: typeof Check; tone: string }> = [
  { status: 'approved', label: 'تأیید', icon: CheckCircle2, tone: 'ok' },
  { status: 'needs_more', label: 'نیاز به بررسی بیشتر', icon: CircleHelp, tone: 'warn' },
  { status: 'rejected', label: 'رد', icon: XCircle, tone: 'danger' },
  { status: 'built', label: 'قبلاً ساخته شده', icon: Check, tone: 'neutral' },
  { status: 'revisit', label: 'بعداً بررسی شود', icon: RefreshCw, tone: 'info' },
];

export default function OpportunitiesPage({ initialCandidateId, clearInitial, refreshOverview }: { initialCandidateId: string | null; clearInitial: () => void; refreshOverview: () => void }) {
  const toast = useToast();
  const [status, setStatus] = useState<'all' | CandidateStatus>('all');
  const [sort, setSort] = useState<'score' | 'recent'>('score');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string | null>(initialCandidateId);
  const [detail, setDetail] = useState<DetailResponse | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [tab, setTab] = useState<'summary' | 'evidence' | 'competitors' | 'report'>('summary');
  const [reportMd, setReportMd] = useState<string | null>(null);
  const [reportLoading, setReportLoading] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [deduping, setDeduping] = useState(false);

  const { data, error, loading, refresh, setData } = usePolling(
    async () => api.get<{ opportunities: Candidate[] }>(`/opportunities?limit=100&sort=${sort}${status !== 'all' ? `&status=${status}` : ''}`),
    12_000,
  );
  useEffect(() => { void refresh(); }, [status, sort, refresh]);
  useEffect(() => {
    if (initialCandidateId) {
      setSelected(initialCandidateId);
      setTab(window.location.hash.endsWith('/report') ? 'report' : 'summary');
    }
  }, [initialCandidateId]);

  useEffect(() => {
    if (!selected) { setDetail(null); setReportMd(null); return; }
    setDetailLoading(true);
    setReportMd(null);
    api.get<DetailResponse>(`/opportunities/${selected}`)
      .then(result => setDetail(result))
      .catch(err => toast.push((err as Error).message, 'error'))
      .finally(() => setDetailLoading(false));
  }, [selected]);

  useEffect(() => {
    if (tab !== 'report' || !selected || reportMd !== null) return;
    setReportLoading(true);
    fetchText(`/opportunities/${selected}/report?format=md`)
      .then(setReportMd)
      .catch(err => setReportMd(`Unable to load report: ${(err as Error).message}`))
      .finally(() => setReportLoading(false));
  }, [tab, selected, reportMd]);

  const opportunities = useMemo(() => {
    const items = data?.opportunities || [];
    const q = query.trim().toLowerCase();
    return q ? items.filter(c => `${c.title} ${c.concept} ${c.problem}`.toLowerCase().includes(q)) : items;
  }, [data, query]);

  const openCandidate = (candidate: Candidate) => {
    setSelected(candidate.id);
    setTab('summary');
    setReportMd(null);
  };

  const close = () => {
    setSelected(null);
    setDetail(null);
    clearInitial();
  };

  const setCandidateStatus = async (next: CandidateStatus) => {
    if (!detail) return;
    setUpdating(true);
    try {
      const result = await api.patch<{ opportunity: Candidate; build?: { id: string; status: string } | null }>(`/opportunities/${detail.opportunity.id}`, { status: next });
      setDetail(prev => prev ? { ...prev, opportunity: result.opportunity } : prev);
      if (data) setData({ opportunities: data.opportunities.map(c => c.id === result.opportunity.id ? result.opportunity : c) });
      toast.push(next === 'approved' ? 'فرصت تأیید شد. ساخت اپ به‌صورت خودکار در صف قرار گرفت.' : `وضعیت به ${next} تغییر کرد.`, 'success');
      refreshOverview();
      if (next === 'approved' && result.build) window.setTimeout(() => { window.location.hash = '/builds'; }, 700);
    } catch (err) {
      toast.push((err as Error).message, 'error');
    } finally { setUpdating(false); }
  };

  const dedupe = async () => {
    const confirmed = window.confirm('ایده‌های تکراری به وضعیت «بعداً بررسی شود» منتقل شوند؟\n\nهیچ گزارشی پاک نمی‌شود؛ فقط فهرست اصلی مرتب می‌شود و همهٔ گزارش‌ها در فیلتر «بعداً» باقی می‌مانند.');
    if (!confirmed) return;
    setDeduping(true);
    try {
      const result = await api.post<{ moved: number; groups: Array<{ topic: string; keeper: string; moved: string[] }> }>('/opportunities/dedupe');
      toast.push(result.moved ? `${result.moved} ایدهٔ تکراری با حفظ گزارش به «بعداً» منتقل شد.` : 'تکراری جدیدی پیدا نشد.', 'success');
      await refresh();
      refreshOverview();
    } catch (err) { toast.push((err as Error).message, 'error'); }
    finally { setDeduping(false); }
  };

  const candidate = detail?.opportunity;
  const report = detail?.report;

  return (
    <div className="page opportunities-page">
      <div className="page-head">
        <div>
          <div className="eyebrow"><span className="eyebrow-line" /> EVIDENCE-BASED PORTFOLIO</div>
          <h2 className="page-hero-title">فرصت‌ها</h2>
          <p className="page-hero-sub">امتیاز از دلایل نوشته‌شده، تعداد منابع واقعی و لیستینگ‌های بررسی‌شده محاسبه می‌شود. «اطمینان» از «امتیاز» جداست.</p>
        </div>
        <div className="page-head-actions">
          <div className="search-field"><Search size={15} /><input placeholder="جستجوی فرصت" value={query} onChange={e => setQuery(e.target.value)} /></div>
          <button className="btn btn-ghost btn-sm" onClick={() => void dedupe()} disabled={deduping} title="مرتب‌سازی ایده‌های هم‌موضوع">
            {deduping ? <Loader2 size={14} className="spin" /> : <Layers3 size={14} />} پاک‌سازی تکراری‌ها
          </button>
          <button className="icon-button glass-icon" onClick={() => void refresh()} title="Refresh"><RefreshCw size={16} /></button>
        </div>
      </div>

      <div className="filter-bar glass-card">
        <div className="filter-group">
          {(['all', 'new', 'approved', 'needs_more', 'rejected', 'built', 'revisit'] as const).map(item => (
            <button key={item} className={`filter-chip ${status === item ? 'active' : ''}`} onClick={() => setStatus(item)}>
              {item === 'all' ? 'همه' : item === 'new' ? 'جدید' : item === 'approved' ? 'تأییدشده' : item === 'needs_more' ? 'نیاز به بررسی' : item === 'rejected' ? 'ردشده' : item === 'built' ? 'ساخته‌شده' : 'بعداً'}
            </button>
          ))}
        </div>
        <div className="filter-sort">
          <Filter size={14} />
          <button className={sort === 'score' ? 'active' : ''} onClick={() => setSort('score')}>امتیاز</button>
          <button className={sort === 'recent' ? 'active' : ''} onClick={() => setSort('recent')}>جدیدترین</button>
        </div>
      </div>

      {loading && !data && <div className="page-loading"><Spinner /></div>}
      {error && <div className="inline-error">{error}</div>}
      {!loading && !opportunities.length && (
        <GlassCard><EmptyState icon={Trophy} title="فرصتی مطابق جستجو نیست" description={query ? 'عبارت گسترده‌تری امتحان کن.' : 'یک چرخهٔ پژوهش اجرا کن؛ فقط کاندیدهای مستند گزارش می‌سازند.'} /></GlassCard>
      )}
      <div className="opp-grid wide">
        {opportunities.map(candidate => <OpportunityCard key={candidate.id} candidate={candidate} onOpen={openCandidate} />)}
      </div>

      {selected && createPortal((
        <div className="drawer-layer">
          <button className="drawer-scrim" onClick={close} aria-label="Close details" />
          <aside className="detail-drawer" role="dialog" aria-modal="true">
            <div className="drawer-head">
              <button className="icon-button" onClick={close} aria-label="Close"><ArrowLeft size={18} /></button>
              <span className="drawer-label">گزارش فرصت</span>
              <button className="icon-button" onClick={close} aria-label="Close"><X size={18} /></button>
            </div>
            {detailLoading || !candidate ? (
              <div className="drawer-loading"><Spinner label="بارگذاری شواهد" /></div>
            ) : (
              <>
                <div className="drawer-hero">
                  <div className="drawer-title-wrap">
                    <div className="drawer-kicker">
                      <StatusBadge status={candidate.status} />
                      <Badge tone={candidate.confidence === 'high' ? 'ok' : candidate.confidence === 'medium' ? 'info' : 'neutral'}>اطمینان {confidenceFa(candidate.confidence)}</Badge>
                      <Badge tone="neutral">{complexityFa(candidate.complexity)}</Badge>
                    </div>
                    <h2>{candidate.title}</h2>
                    <p>{candidate.concept || candidate.problem}</p>
                    <div className="drawer-submeta">
                      <span><Target size={13} /> {formatDate(candidate.createdAt)}</span>
                      <span><Store size={13} /> {candidate.competitors?.length || 0} لیستینگ تأییدشده</span>
                      <span><Link2 size={13} /> {candidate.sources?.length || 0} منبع متصل</span>
                    </div>
                  </div>
                  <ScoreRing score={candidate.totalScore} size={88} />
                </div>

                <div className="drawer-actions">
                  {statusActions.map(action => {
                    const Icon = action.icon;
                    return (
                      <button key={action.status} className={`action-pill tone-${action.tone}`} disabled={updating || candidate.status === action.status} onClick={() => void setCandidateStatus(action.status)}>
                        <Icon size={14} /> {action.label}
                      </button>
                    );
                  })}
                </div>

                <div className="drawer-tabs">
                  {(['summary', 'evidence', 'competitors', 'report'] as const).map(item => (
                    <button key={item} className={tab === item ? 'active' : ''} onClick={() => setTab(item)}>
                      {item === 'summary' ? 'خلاصه' : item === 'evidence' ? `شواهد (${candidate.sources?.length || 0})` : item === 'competitors' ? `رقبا (${candidate.competitors?.length || 0})` : 'گزارش کامل'}
                    </button>
                  ))}
                </div>

                <div className="drawer-body">
                  {tab === 'summary' && <SummaryTab candidate={candidate} report={report ?? null} />}
                  {tab === 'evidence' && <EvidenceTab sources={candidate.sources || []} />}
                  {tab === 'competitors' && <CompetitorsTab competitors={candidate.competitors || []} weaknesses={report?.competitors?.weaknesses || []} />}
                  {tab === 'report' && (
                    <div className="report-tab">
                      {reportLoading ? <Spinner label="بارگذاری گزارش" /> : reportMd ? <Markdown content={reportMd} /> : <div className="rail-empty">برای این کاندید گزارش Markdown ذخیره نشده است.</div>}
                    </div>
                  )}
                </div>
              </>
            )}
          </aside>
        </div>
      ), document.body)}
    </div>
  );
}

function SummaryTab({ candidate, report }: { candidate: Candidate; report: ReportJson | null }) {
  const components = candidate.score?.components || {};
  const monetization = report?.monetization || (candidate.monetization as ReportJson['monetization']) || {};
  const recommendation = report?.opportunity?.recommendation || 'not generated';
  return (
    <div className="summary-tab">
      {report?.opportunity?.recommendation && (
        <div className={`recommendation-banner rec-${recommendation}`}>
          <div><Sparkles size={16} /><span>توصیهٔ هوش مصنوعی</span></div>
          <strong>{recommendation === 'build' ? 'بساز' : recommendation === 'validate_more' ? 'اعتبارسنجی بیشتر' : recommendation === 'avoid' ? 'اجتناب' : recommendation}</strong>
          <p>{report.opportunity.recommendationReason}</p>
        </div>
      )}
      <div className="detail-block">
        <h3><Lightbulb size={16} /> مشکل</h3>
        <p>{candidate.problem || 'مستند نشده.'}</p>
      </div>
      <div className="detail-block two-col">
        <div><h3><Target size={16} /> مخاطب هدف</h3><p>{candidate.targetUsers || 'نامشخص'}</p></div>
        <div><h3><Layers3 size={16} /> پیچیدگی</h3><p>{complexityFa(candidate.complexity)} · {report?.developmentEstimate?.weeks || 'برآورد در انتظار'}</p></div>
      </div>
      <div className="detail-block">
        <h3><Sparkles size={16} /> راه‌حل پیشنهادی</h3>
        <p>{candidate.solution || 'مستند نشده.'}</p>
      </div>
      {candidate.differentiators && (
        <div className="detail-block">
          <h3><Star size={16} /> تمایزها</h3>
          <ul>{candidate.differentiators.split(/;\s*/).filter(Boolean).map((d, i) => <li key={i}>{d}</li>)}</ul>
        </div>
      )}
      {report?.demandEvidence?.assessment && (
        <div className="detail-block">
          <h3><MessageSquare size={16} /> ارزیابی تقاضا</h3>
          <p>{report.demandEvidence.assessment}</p>
          <span className="evidence-footnote">{report.demandEvidence.sourceCount ?? 0} منبع · {report.demandEvidence.independentDomains ?? 0} دامنهٔ مستقل</span>
        </div>
      )}
      <div className="detail-block">
        <h3><ShieldAlert size={16} /> تفکیک امتیاز</h3>
        <div className="score-rows">
          {Object.entries(SCORE_LABELS).map(([key, label]) => {
            const item = components[key];
            const value = item?.score ?? 0;
            const max = item?.max ?? 0;
            return (
              <div className="score-row" key={key}>
                <div className="score-row-head"><span>{label}</span><strong>{value}/{max}</strong></div>
                <div className="score-track"><div className="score-fill" style={{ width: `${max ? (value / max) * 100 : 0}%` }} /></div>
                <p>{item?.reason || 'دلیل مکتوبی ثبت نشده.'}</p>
              </div>
            );
          })}
          <div className="score-total">مجموع <strong>{candidate.totalScore}/100</strong></div>
        </div>
      </div>
      <div className="detail-block">
        <h3><Trophy size={16} /> درآمدزایی</h3>
        <div className="kv-grid">
          <div><span>استراتژی</span><p>{monetization?.strategy || 'مستند نشده.'}</p></div>
          <div><span>جای تبلیغ</span><p>{monetization?.adPlacements || 'مستند نشده.'}</p></div>
          <div><span>نسخهٔ ویژه</span><p>{monetization?.premium || 'مستند نشده.'}</p></div>
        </div>
      </div>
      {!!report?.mvpFeatures?.length && (
        <div className="detail-block">
          <h3><Check size={16} /> محدودهٔ MVP</h3>
          <ul>{report.mvpFeatures.map((f, i) => <li key={i}>{f}</li>)}</ul>
        </div>
      )}
      {!!report?.risks?.length && (
        <div className="detail-block">
          <h3><AlertTriangle size={16} /> ریسک‌ها</h3>
          <ul>{report.risks.map((r, i) => <li key={i}>{r}</li>)}</ul>
        </div>
      )}
      {report?.limitations?.length && (
        <div className="detail-block limitations">
          <h3><ShieldAlert size={16} /> محدودیت‌های اعتبارسنجی</h3>
          <ul>{report.limitations.map((r, i) => <li key={i}>{r}</li>)}</ul>
        </div>
      )}
    </div>
  );
}

function EvidenceTab({ sources }: { sources: Source[] }) {
  if (!sources.length) return <div className="rail-empty">هیچ منبعی به این کاندید متصل نشده است.</div>;
  return (
    <div className="evidence-tab">
      {sources.map(source => (
        <div className="evidence-card" key={source.id}>
          <div className="evidence-head">
            <Badge tone="purple">{source.sourceType.replace(/_/g, ' ')}</Badge>
            <span>{source.publishedAt || formatDate(source.fetchedAt)}</span>
            <span className={`http-status ${source.status === 'ok' ? 'ok' : 'warn'}`}>{source.status}</span>
          </div>
          <h4>{source.title || source.url}</h4>
          <p>{source.excerpt || 'خلاصه‌ای ذخیره نشده.'}</p>
          <a href={source.url} target="_blank" rel="noreferrer noopener" className="source-url">{source.url} <ExternalLink size={12} /></a>
        </div>
      ))}
    </div>
  );
}

function CompetitorsTab({ competitors, weaknesses }: { competitors: Competitor[]; weaknesses: Array<{ store: string; name?: string; weaknesses: string[] }> }) {
  if (!competitors.length) return <div className="rail-empty">هیچ لیستینگ فروشگاهی برای این کاندید تأیید نشد.</div>;
  return (
    <div className="competitors-tab">
      <div className="storage-note"><Store size={14} /> برچسب نصب و امتیازها دقیقاً همان‌طور که دیده شد حفظ می‌شوند و مستقل حسابرسی نشده‌اند.</div>
      {['myket', 'cafebazaar', 'google_play'].map(store => {
        const rows = competitors.filter(c => c.store === store);
        if (!rows.length) return null;
        return (
          <div className="store-group" key={store}>
            <h3 className="store-title">{store === 'google_play' ? 'Google Play' : store === 'cafebazaar' ? 'Cafe Bazaar' : 'Myket'} <span>{rows.length}</span></h3>
            {rows.map(competitor => {
              const weakness = weaknesses.find(w => w.name === competitor.name || !w.name);
              return (
                <div className="competitor-card" key={competitor.id}>
                  <div className="competitor-head">
                    <h4>{competitor.name}</h4>
                    <a href={competitor.url} target="_blank" rel="noreferrer noopener"><ExternalLink size={13} /></a>
                  </div>
                  <div className="competitor-stats">
                    <div><span>نصب</span><strong>{competitor.installsText}</strong></div>
                    <div><span>امتیاز</span><strong>{competitor.rating ?? 'unavailable'} <Star size={11} /></strong></div>
                    <div><span>نظرات</span><strong>{competitor.reviewsText}</strong></div>
                    <div><span>به‌روزرسانی</span><strong>{competitor.updatedText}</strong></div>
                  </div>
                  <p className="competitor-desc">{competitor.description || 'توضیحی ثبت نشده.'}</p>
                  {weakness?.weaknesses?.length && <div className="competitor-weakness"><ShieldAlert size={13} /> {weakness.weaknesses.join('; ')}</div>}
                </div>
              );
            })}
          </div>
        );
      })}
      {weaknesses.length > 0 && (
        <div className="detail-block">
          <h3><ShieldAlert size={16} /> ضعف‌های تأییدشده</h3>
          {weaknesses.map((w, i) => <div className="weakness-line" key={i}><strong>{w.store}{w.name ? ` · ${w.name}` : ''}</strong><p>{w.weaknesses.join('; ')}</p></div>)}
        </div>
      )}
    </div>
  );
}
