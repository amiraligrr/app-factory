import { useMemo, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, Clock3, Cpu, Filter, History, RefreshCw, Rocket, Sparkles, Store, Users } from 'lucide-react';
import type { ActivityItem } from '../lib/types';
import { api } from '../lib/api';
import { usePolling } from '../lib/hooks';
import { relativeTime } from '../lib/format';

export default function ActivityPage() {
  const { data, error, loading, refresh } = usePolling<{ items: ActivityItem[] }>(() => api.get('/activity?limit=150'), 5000);
  const [filter, setFilter] = useState<'all' | 'project' | 'audit' | 'error' | 'network'>('all');
  const items = useMemo(() => (data?.items || []).filter(item => {
    if (filter === 'all') return true;
    if (filter === 'error') return item.severity === 'error' || /fail|error|needs_repair|rejected/i.test(item.type);
    if (filter === 'network') return /worker|network|task|sync/i.test(`${item.type} ${item.nodeId}`);
    return item.kind === filter;
  }), [data, filter]);
  return (
    <div className="neo-page">
      <div className="neo-page-head">
        <div><h1>تاریخچهٔ فعالیت</h1><p>تمام رویدادهای خط تولید، پژوهش، ورکرها، انتشار مایکت و یکپارچه‌سازی ARION — با نگهداری کامل تاریخچه</p></div>
        <div className="neo-page-actions"><button className="neo-btn sm" onClick={() => void refresh()}><RefreshCw size={13} /> به‌روزرسانی</button></div>
      </div>
      <div className="neo-card">
        <div className="neo-toolbar">
          <Filter size={14} className="neo-dim" />
          {(['all', 'project', 'network', 'error', 'audit'] as const).map(f => (
            <button key={f} className={`neo-tab ${filter === f ? 'active' : ''}`} onClick={() => setFilter(f)}>{f === 'all' ? 'همه' : f === 'project' ? 'پروژه‌ها' : f === 'network' ? 'شبکه و ورکرها' : f === 'error' ? 'خطاها و هشدارها' : 'ممیزی سیستم'}</button>
          ))}
          <span className="neo-small neo-dim" style={{ marginInlineStart: 'auto' }}>{items.length} رویداد</span>
        </div>
      </div>
      {error && <div className="inline-error">{error}</div>}
      {loading && !data ? <div className="page-loading"><RefreshCw size={16} className="spin" /> بارگذاری تاریخچه…</div> : items.length ? (
        <section className="neo-card">
          <div className="neo-timeline">
            {items.map(item => {
              const tone = item.severity === 'error' || /fail|error|needs_repair|rejected/i.test(item.type) ? 'var(--red)' : /myket|publish|approved|published/i.test(item.type) ? 'var(--green)' : /task|build|worker|network|sync/i.test(`${item.type} ${item.nodeId}`) ? 'var(--blue)' : 'var(--purple)';
              const Icon = item.severity === 'error' || /fail|error/i.test(item.type) ? AlertTriangle : /myket|publish|approved/i.test(item.type) ? Store : /worker|network|task|sync/i.test(`${item.type} ${item.nodeId}`) ? Users : /build/i.test(item.type) ? Rocket : item.kind === 'audit' ? Activity : Sparkles;
              return (
                <div key={item.id} className="neo-timeline-item">
                  <span className="neo-activity-icon" style={{ ['--tone' as string]: tone }}><Icon size={13} /></span>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="neo-between" style={{ alignItems: 'flex-start' }}>
                      <div style={{ fontSize: 12, color: 'var(--text-soft)', lineHeight: 1.7 }}>{item.title || item.type}</div>
                      <span className="neo-small neo-dim" style={{ whiteSpace: 'nowrap' }}><Clock3 size={10} /> {relativeTime(item.ts)}</span>
                    </div>
                    <div className="neo-row neo-small neo-dim" style={{ marginTop: 3 }}>
                      {item.projectName && <span className="neo-pill info">{item.projectName}</span>}
                      {item.nodeId && <span className="neo-pill">{item.nodeId}</span>}
                      <span dir="ltr" style={{ fontSize: 9.5 }}>{item.type}</span>
                    </div>
                    {item.detail && item.detail !== item.title && <div className="neo-small neo-muted" style={{ marginTop: 4, wordBreak: 'break-word' }}>{item.detail}</div>}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      ) : <div className="neo-empty"><History size={26} /><b>رویدادی نیست</b><span>فعالیت‌های سیستم در این‌جا ثبت و نگهداری می‌شوند.</span></div>}
    </div>
  );
}
