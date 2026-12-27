import { CheckCircle2, CircleDot, Clock3, FolderKanban, GitBranch, RefreshCw, Sparkles, Zap } from 'lucide-react';
import type { PageKey, ProjectRecord } from '../lib/types';
import { api } from '../lib/api';
import { usePolling } from '../lib/hooks';
import { relativeTime } from '../lib/format';
import { statusFa, statusTone } from './Overview';

const COLUMNS: Array<{ key: string; label: string; statuses: string[]; tone: string }> = [
  { key: 'discovery', label: 'کشف و اعتبارسنجی', statuses: ['idea', 'discovered', 'validated'], tone: '#38bdf8' },
  { key: 'planning', label: 'برنامه‌ریزی و توسعه', statuses: ['planned', 'building', 'publishing'], tone: '#a78bfa' },
  { key: 'qa', label: 'کیفیت و آمادهٔ انتشار', statuses: ['qa_passed', 'ready_for_publish', 'ready_for_store', 'needs_repair'], tone: '#fbbf5a' },
  { key: 'published', label: 'فروشگاه و انتشار', statuses: ['under_review', 'submitted', 'approved', 'published', 'rejected'], tone: '#2ee6a6' },
];

export default function PipelinePage({ onNavigate, onOpenProject }: { onNavigate: (p: PageKey) => void; onOpenProject?: (id: string) => void }) {
  const { data, error, refresh } = usePolling<{ projects: ProjectRecord[] }>(() => api.get('/projects?limit=300'), 5000);
  const { data: ov } = usePolling<{ pipeline: Array<{ key: string; label: string; count: number }>; tasks: { running: number; queued: number; done: number; failed: number } }>(() => api.get('/network/overview'), 5000);
  const projects = data?.projects || [];
  return (
    <div className="neo-page">
      <div className="neo-page-head">
        <div><h1>خط تولید خودکار</h1><p>از پژوهش و ایده تا تست، قیمت‌گذاری، اتصال ARION و انتشار در مایکت — در سراسر شبکه</p></div>
        <div className="neo-page-actions"><button className="neo-btn sm" onClick={() => void refresh()}><RefreshCw size={13} /> به‌روزرسانی</button><button className="neo-btn sm primary" onClick={() => onNavigate('workers')}><Zap size={13} /> مدیریت ورکرها</button></div>
      </div>
      {error && <div className="inline-error">{error}</div>}
      <div className="neo-stats" style={{ gridTemplateColumns: 'repeat(4, minmax(0,1fr))' }}>
        {(ov?.pipeline || []).slice(0, 4).map((st, i) => (
          <div className="neo-stat-card" key={st.key}><div className="neo-stat-top"><span className="neo-stat-icon" style={{ ['--tone' as string]: ['#38bdf8', '#a78bfa', '#fbbf5a', '#2ee6a6'][i % 4] }}><GitBranch size={17} /></span><span className="neo-stat-label">{st.label}</span></div><div className="neo-stat-value">{st.count}</div><div className="neo-stat-foot">در جریان خط تولید</div></div>
        ))}
      </div>
      <div className="neo-card">
        <div className="neo-card-head"><h3><Zap size={16} /> برد کانبان زنده</h3><span className="neo-small neo-dim">{ov?.tasks.running || 0} در حال اجرا · {ov?.tasks.queued || 0} در صف</span></div>
        <div className="neo-kanban">
          {COLUMNS.map(col => {
            const items = projects.filter(p => col.statuses.includes(p.status));
            return (
              <div className="neo-kanban-col" key={col.key}>
                <h4><span><i className="neo-legend-dot" style={{ background: col.tone }} />{col.label}</span><span className="neo-pill">{items.length}</span></h4>
                {items.length ? items.slice(0, 12).map(p => (
                  <button key={p.id} className="neo-kanban-card" onClick={() => onOpenProject ? onOpenProject(p.id) : onNavigate('projects')} style={{ width: '100%', textAlign: 'start', display: 'block' }}>
                    <div className="neo-between" style={{ marginBottom: 4 }}><b>{p.appName || p.title}</b><span className="neo-small neo-dim">{p.score || ''}</span></div>
                    <div className="neo-small neo-muted">{p.packageName || 'بدون پکیج'}</div>
                    <div className="neo-between" style={{ marginTop: 6 }}><span className={`neo-pill ${statusTone(p.status)}`}>{statusFa(p.status)}</span><span className="neo-small neo-dim">{relativeTime(p.updatedAt)}</span></div>
                  </button>
                )) : <div className="neo-empty" style={{ padding: '18px 8px' }}><CircleDot size={16} /><span>خالی</span></div>}
              </div>
            );
          })}
        </div>
      </div>
      <div className="neo-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))' }}>
        <div className="neo-card"><div className="neo-card-head"><h3><CheckCircle2 size={16} /> حلقهٔ کامل تولید</h3></div><div className="neo-timeline">{['پژوهش بازار و کشف ایده‌های واقعی', 'اعتبارسنجی و بهبود ایده توسط ورکر', 'برنامه‌ریزی محصول و هویت بصری اختصاصی', 'ساخت Kotlin/Compose با OpenCode', 'تست دستگاه، اسکرین‌شات و QA خودکار', 'قیمت‌گذاری و راه‌اندازی ARION/تپسل', 'ارسال خودکار به مایکت و پایش وضعیت'].map((step, i) => <div className="neo-timeline-item" key={i}><span className="neo-timeline-dot" /><div className="neo-small" style={{ flex: 1 }}>{step}</div></div>)}</div></div>
        <div className="neo-card"><div className="neo-card-head"><h3><Sparkles size={16} /> شاخص‌های اجرا</h3></div><dl className="neo-kv"><dt>وظایف تکمیل‌شده</dt><dd>{ov?.tasks.done ?? 0}</dd><dt>در حال اجرا</dt><dd>{ov?.tasks.running ?? 0}</dd><dt>در صف</dt><dd>{ov?.tasks.queued ?? 0}</dd><dt>ناموفق</dt><dd>{ov?.tasks.failed ?? 0}</dd><dt>پروژه‌های کل</dt><dd>{projects.length}</dd></dl></div>
      </div>
    </div>
  );
}
