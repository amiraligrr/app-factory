import { useMemo, useState } from 'react';
import { Activity, Ban, CheckCircle2, Clock3, ListChecks, RefreshCw, Search, Server, Timer, XCircle } from 'lucide-react';
import type { NetworkTask } from '../lib/types';
import { api } from '../lib/api';
import { usePolling } from '../lib/hooks';
import { relativeTime } from '../lib/format';
import { useToast } from '../lib/toast';
import { statusFa, statusTone } from './Overview';
import { roleFa } from './Projects';

export default function TasksPage() {
  const toast = useToast();
  const [status, setStatus] = useState('');
  const [role, setRole] = useState('');
  const [q, setQ] = useState('');
  const query = useMemo(() => { const p = new URLSearchParams(); if (status) p.set('status', status); if (role) p.set('role', role); const s = p.toString(); return s ? `?${s}` : ''; }, [status, role]);
  const { data, error, loading, refresh } = usePolling<{ tasks: NetworkTask[]; stats: { total: number; queued: number; running: number; done: number; failed: number; byStatus: Record<string, number>; byRole: Array<{ role: string; status: string; count: number }> } }>(() => api.get(`/network/tasks${query}`), 4000);
  const tasks = (data?.tasks || []).filter(t => !q.trim() || `${t.title} ${t.projectName || ''} ${t.workerName || ''} ${roleFa(t.role)}`.toLowerCase().includes(q.trim().toLowerCase()));
  const stats = data?.stats;
  const roles = Array.from(new Set((data?.tasks || []).map(t => t.role)));
  const statuses = ['', 'queued', 'claimed', 'running', 'done', 'failed', 'cancelled'];
  const cancel = async (id: string) => {
    try { await api.post(`/network/tasks/${id}/cancel`); toast.push('وظیفه لغو شد.', 'success'); void refresh(); }
    catch (err) { toast.push((err as Error).message, 'error'); }
  };
  return (
    <div className="neo-page">
      <div className="neo-page-head">
        <div><h1>صف وظایف شبکه</h1><p>توزیع پویا و نقش‌محور وظایف بین ورکرها با اجارهٔ زمانی، تلاش مجدد و بازیابی خودکار</p></div>
        <div className="neo-page-actions"><button className="neo-btn sm" onClick={() => void refresh()}><RefreshCw size={13} /> به‌روزرسانی</button></div>
      </div>
      <div className="neo-stats">
        <div className="neo-stat-card"><div className="neo-stat-top"><span className="neo-stat-icon" style={{ ['--tone' as string]: '#a78bfa' }}><ListChecks size={17} /></span><span className="neo-stat-label">کل وظایف</span></div><div className="neo-stat-value">{stats?.total ?? 0}</div><div className="neo-stat-foot">{stats?.byStatus?.queued || 0} در صف</div></div>
        <div className="neo-stat-card"><div className="neo-stat-top"><span className="neo-stat-icon" style={{ ['--tone' as string]: '#fbbf5a' }}><Activity size={17} /></span><span className="neo-stat-label">در حال اجرا</span></div><div className="neo-stat-value">{stats?.running ?? 0}</div><div className="neo-stat-foot">روی ورکرهای آنلاین</div></div>
        <div className="neo-stat-card"><div className="neo-stat-top"><span className="neo-stat-icon" style={{ ['--tone' as string]: '#2ee6a6' }}><CheckCircle2 size={17} /></span><span className="neo-stat-label">تکمیل‌شده</span></div><div className="neo-stat-value">{stats?.done ?? 0}</div><div className="neo-stat-foot">خروجی در مرکز ثبت شده</div></div>
        <div className="neo-stat-card"><div className="neo-stat-top"><span className="neo-stat-icon" style={{ ['--tone' as string]: '#ff6b8b' }}><XCircle size={17} /></span><span className="neo-stat-label">ناموفق</span></div><div className="neo-stat-value">{stats?.failed ?? 0}</div><div className="neo-stat-foot">تلاش مجدد/تعمیر خودکار فعال</div></div>
      </div>
      <div className="neo-card">
        <div className="neo-toolbar">
          <div className="neo-search" style={{ margin: 0, maxWidth: 280 }}><Search size={14} /><input value={q} onChange={e => setQ(e.target.value)} placeholder="جستجو در وظایف..." /></div>
          <select className="neo-select" value={status} onChange={e => setStatus(e.target.value)}>{statuses.map(s => <option key={s} value={s}>{s ? statusFa(s) : 'همهٔ وضعیت‌ها'}</option>)}</select>
          <select className="neo-select" value={role} onChange={e => setRole(e.target.value)}><option value="">همهٔ نقش‌ها</option>{roles.map(r => <option key={r} value={r}>{roleFa(r)}</option>)}</select>
        </div>
      </div>
      {error && <div className="inline-error">{error}</div>}
      {loading && !data ? <div className="page-loading"><RefreshCw size={16} className="spin" /> بارگذاری صف…</div> : tasks.length ? (
        <div className="neo-card">
          <div className="neo-table-wrap">
            <table className="neo-table">
              <thead><tr><th>وظیفه</th><th>نقش</th><th>پروژه</th><th>ورکر</th><th>منابع</th><th>پیشرفت</th><th>وضعیت</th><th>تلاش</th><th /></tr></thead>
              <tbody>
                {tasks.map(t => (
                  <tr key={t.id}>
                    <td><div style={{ fontWeight: 600 }}>{t.title || roleFa(t.role)}</div>{t.error && <div className="neo-small" style={{ color: 'var(--red)', maxWidth: 260 }}>{t.error.slice(0, 120)}</div>}<div className="neo-small neo-dim">{relativeTime(t.createdAt)} · {t.source}</div></td>
                    <td><span className="neo-pill info">{roleFa(t.role)}</span></td>
                    <td>{t.projectName || (t.projectId ? <span className="neo-code">{t.projectId}</span> : '—')}</td>
                    <td>{t.workerName || (t.workerId ? <span className="neo-code">{t.workerId}</span> : '—')}</td>
                    <td><span className={`neo-pill ${t.resourceClass === 'heavy' ? 'bad' : t.resourceClass === 'medium' ? 'warn' : 'info'}`}>{t.resourceClass === 'heavy' ? 'سنگین' : t.resourceClass === 'medium' ? 'متوسط' : 'سبک'}</span></td>
                    <td style={{ minWidth: 90 }}><div className="neo-progress"><i style={{ width: `${t.progress}%` }} /></div><span className="neo-small neo-dim">{t.progress}%</span></td>
                    <td><span className={`neo-pill ${statusTone(t.status)}`}>{statusFa(t.status)}</span></td>
                    <td>{t.attempts}/{t.maxAttempts}</td>
                    <td>{['queued', 'claimed', 'running'].includes(t.status) && <button className="neo-btn sm danger" onClick={() => void cancel(t.id)}><Ban size={12} /> لغو</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : <div className="neo-empty"><Timer size={26} /><b>صف خالی است</b><span>وقتی ورکری متصل شود، وظایف پژوهش/اعتبارسنجی/ساخت به‌صورت خودکار در صف قرار می‌گیرند.</span></div>}
    </div>
  );
}
