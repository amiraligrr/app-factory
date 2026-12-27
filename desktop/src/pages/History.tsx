import { useState } from 'react';
import { AlertTriangle, ChevronDown, Clock3, FileSearch, History, Layers, Store, Trophy } from 'lucide-react';
import type { ResearchEvent, ResearchSession } from '../lib/types';
import { api } from '../lib/api';
import { confidenceFa, formatDate, phaseFa, phaseLabels } from '../lib/format';
import { usePolling } from '../lib/hooks';
import { Badge, EmptyState, GlassCard, ScoreRing, SectionHeader, Spinner, StatusBadge } from '../components/ui';

interface HistoryDetail {
  session: ResearchSession;
  events: ResearchEvent[];
  candidates: Array<{ id: string; title: string; totalScore: number; confidence: string; status: string }>;
}

export default function HistoryPage() {
  const { data, error, loading } = usePolling(async () => api.get<{ sessions: ResearchSession[] }>('/research/history?limit=50'), 10_000);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<HistoryDetail | null>(null);
  const [detailBusy, setDetailBusy] = useState(false);

  const open = async (id: string) => {
    if (selected === id) { setSelected(null); setDetail(null); return; }
    setSelected(id);
    setDetailBusy(true);
    try {
      const result = await api.get<HistoryDetail>(`/research/${id}`);
      setDetail(result);
    } catch {
      setDetail(null);
    } finally { setDetailBusy(false); }
  };

  const sessions = data?.sessions || [];

  return (
    <div className="page history-page">
      <div className="page-head">
        <div>
          <div className="eyebrow"><span className="eyebrow-line" /> حافظهٔ ماندگار پژوهش</div>
          <h2 className="page-hero-title">تاریخچهٔ پژوهش</h2>
          <p className="page-hero-sub">هر چرخه در SQLite ذخیره می‌شود. ایده‌های ردشده، تکراری‌ها و ادعاهای تأییدنشده پاک نمی‌شوند؛ قابل مشاهده می‌مانند.</p>
        </div>
        <Badge tone="purple">{sessions.length} جلسه</Badge>
      </div>

      {loading && !data && <div className="page-loading"><Spinner /></div>}
      {error && <div className="inline-error">{error}</div>}
      {!loading && !sessions.length && (
        <GlassCard><EmptyState icon={History} title="حافظهٔ پژوهش خالی است" description="برای ساخت اولین جلسهٔ ماندگار، شکارچی ایده را اجرا کن." /></GlassCard>
      )}

      <div className="history-list">
        {sessions.map(session => {
          const expanded = selected === session.id;
          return (
            <GlassCard className={`history-card ${expanded ? 'expanded' : ''}`} key={session.id}>
              <button className="history-head" onClick={() => void open(session.id)}>
                <span className={`history-status-orb ${session.status}`} />
                <div className="history-title">
                  <div className="history-kicker">
                    <StatusBadge status={session.status} />
                    <span>{formatDate(session.createdAt)}</span>
                    <span className="mono subtle">{session.id}</span>
                  </div>
                  <h3>{session.title}</h3>
                  <p>{session.summary || session.error || `فاز: ${phaseFa(session.phase)}`}</p>
                </div>
                <div className="history-stats">
                  <div><strong>{session.sourceCount ?? 0}</strong><span>منبع</span></div>
                  <div><strong>{session.candidateCount ?? 0}</strong><span>ایده</span></div>
                  <ChevronDown size={18} className={`chevron ${expanded ? 'up' : ''}`} />
                </div>
              </button>
              {expanded && (
                <div className="history-detail">
                  {detailBusy && <Spinner label="بارگذاری جلسه" />}
                  {detail && detail.session.id === session.id && (
                    <>
                      <div className="history-metrics">
                        <div><Store size={15} /><span>{(session.counters || {}).competitors || 0} لیستینگ</span></div>
                        <div><Layers size={15} /><span>{(session.counters || {}).problems || 0} مشکل</span></div>
                        <div><Clock3 size={15} /><span>{detail.events.length} رویداد</span></div>
                        <div><FileSearch size={15} /><span>{phaseLabels[Math.max(0, session.phaseIndex - 1)] || phaseFa(session.phase)}</span></div>
                      </div>
                      {detail.candidates.length > 0 && (
                        <div className="history-candidates">
                          {detail.candidates.map(c => (
                            <div className="history-candidate" key={c.id}>
                              <ScoreRing score={c.totalScore} size={42} label={false} />
                              <div><strong>{c.title}</strong><span>اطمینان {confidenceFa(c.confidence)} · {c.status}</span></div>
                            </div>
                          ))}
                        </div>
                      )}
                      {session.error && <div className="inline-error small"><AlertTriangle size={14} /> {session.error}</div>}
                      <div className="event-log compact">
                        {[...detail.events].reverse().slice(0, 30).map(event => (
                          <div className={`event-row ${event.type === 'error' ? 'is-error' : event.type === 'warning' ? 'is-warning' : ''}`} key={event.id}>
                            <span className={`activity-dot ${event.type === 'error' || event.type === 'warning' ? 'warn' : event.type === 'report' ? 'good' : ''}`} />
                            <div className="event-body"><p>{event.message}</p><span>{new Date(event.ts).toLocaleString('fa-IR')} · {phaseFa(event.phase)}</span></div>
                          </div>
                        ))}
                      </div>
                      {!detail.candidates.length && <div className="rail-empty">این جلسه گزارشی تولید نکرد.</div>}
                    </>
                  )}
                </div>
              )}
            </GlassCard>
          );
        })}
      </div>
    </div>
  );
}
