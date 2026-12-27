import { useMemo } from 'react';
import { Activity, BarChart3, CheckCircle2, Clock3, Cpu, FolderKanban, Lightbulb, RefreshCw, Rocket, Store, Wallet } from 'lucide-react';
import type { AnalyticsPayload } from '../lib/types';
import { api } from '../lib/api';
import { usePolling } from '../lib/hooks';
import { toman } from './Overview';

function LineChart({ series }: { series: Array<{ date: string; created: number; completed: number }> }) {
  const w = 720, h = 190, pad = 24;
  const max = Math.max(1, ...series.flatMap(s => [s.created, s.completed]));
  const x = (i: number) => pad + (i / Math.max(1, series.length - 1)) * (w - pad * 2);
  const y = (v: number) => h - pad - (v / max) * (h - pad * 2);
  const path = (key: 'created' | 'completed') => series.map((s, i) => `${i ? 'L' : 'M'} ${x(i).toFixed(1)} ${y(s[key]).toFixed(1)}`).join(' ');
  return (
    <svg className="neo-chart" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none">
      {[0, 0.25, 0.5, 0.75, 1].map(t => <line key={t} x1={pad} x2={w - pad} y1={pad + t * (h - pad * 2)} y2={pad + t * (h - pad * 2)} stroke="var(--chart-grid)" strokeWidth="1" />)}
      <path d={`${path('created')} L ${x(series.length - 1)} ${h - pad} L ${x(0)} ${h - pad} Z`} fill="rgba(167,139,250,.12)" />
      <path d={path('created')} fill="none" stroke="#a78bfa" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      <path d={path('completed')} fill="none" stroke="#2ee6a6" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />
      {series.filter((_, i) => i % 2 === 0).map((s, idx) => { const i = idx * 2; return <text key={s.date} x={x(i)} y={h - 6} fontSize="8" textAnchor="middle" fill="var(--dim)">{s.date.slice(5)}</text>; })}
    </svg>
  );
}

export default function AnalyticsPage() {
  const { data, error, loading, refresh } = usePolling<AnalyticsPayload>(() => api.get('/analytics'), 8000);
  const maxCat = useMemo(() => Math.max(1, ...(data?.categories || []).map(c => c.count)), [data]);
  const maxPrice = useMemo(() => Math.max(1, ...(data?.pricing || []).map(c => c.count)), [data]);
  const maxRole = useMemo(() => Math.max(1, ...(data?.roleLoad || []).map(c => c.count)), [data]);
  if (loading && !data) return <div className="page-loading"><RefreshCw size={16} className="spin" /> محاسبهٔ تحلیل‌ها…</div>;
  if (error && !data) return <div className="inline-error">{error}</div>;
  const d = data!;
  const totalTimeline = d.timeline.reduce((s, t) => s + t.created, 0);
  const completed = d.timeline.reduce((s, t) => s + t.completed, 0);
  return (
    <div className="neo-page">
      <div className="neo-page-head">
        <div><h1>تحلیل‌ها و گزارش‌ها</h1><p>نمای کلان از تولید، کیفیت، قیمت‌گذاری، بار نقش‌ها و ظرفیت شبکه — بر اساس دادهٔ واقعی مرکز</p></div>
        <div className="neo-page-actions"><button className="neo-btn sm" onClick={() => void refresh()}><RefreshCw size={13} /> به‌روزرسانی</button></div>
      </div>
      <div className="neo-stats">
        <div className="neo-stat-card"><div className="neo-stat-top"><span className="neo-stat-icon" style={{ ['--tone' as string]: '#a78bfa' }}><FolderKanban size={17} /></span><span className="neo-stat-label">کل پروژه‌ها</span></div><div className="neo-stat-value">{d.projects.total}</div><div className="neo-stat-foot">{d.projects.developing} در حال تولید · {d.projects.published} منتشرشده</div></div>
        <div className="neo-stat-card"><div className="neo-stat-top"><span className="neo-stat-icon" style={{ ['--tone' as string]: '#2ee6a6' }}><CheckCircle2 size={17} /></span><span className="neo-stat-label">خروجی‌های ۱۴ روز اخیر</span></div><div className="neo-stat-value">{completed}</div><div className="neo-stat-foot">{totalTimeline} پروژهٔ جدید در ۱۴ روز</div></div>
        <div className="neo-stat-card"><div className="neo-stat-top"><span className="neo-stat-icon" style={{ ['--tone' as string]: '#38bdf8' }}><Cpu size={17} /></span><span className="neo-stat-label">ظرفیت شبکه</span></div><div className="neo-stat-value">{d.workers.capacityAgents}</div><div className="neo-stat-foot">{d.workers.online} ورکر آنلاین · {d.workers.maxOpenCode} اسلات OpenCode</div></div>
        <div className="neo-stat-card"><div className="neo-stat-top"><span className="neo-stat-icon" style={{ ['--tone' as string]: '#fbbf5a' }}><Wallet size={17} /></span><span className="neo-stat-label">میانگین قیمت</span></div><div className="neo-stat-value">{toman(d.projects.avgPriceToman)}</div><div className="neo-stat-foot">{d.projects.priced} محصول قیمت‌گذاری‌شده</div></div>
      </div>
      <section className="neo-card">
        <div className="neo-card-head"><h3><BarChart3 size={16} /> روند تولید و تحویل (۱۴ روز)</h3><div className="neo-chart-legend"><span><i className="neo-legend-dot" style={{ background: '#a78bfa' }} />پروژهٔ جدید</span><span><i className="neo-legend-dot" style={{ background: '#2ee6a6' }} />خروجی/به‌روزرسانی</span></div></div>
        <LineChart series={d.timeline} />
      </section>
      <div className="neo-detail-grid">
        <section className="neo-card">
          <div className="neo-card-head"><h3><Lightbulb size={16} /> توزیع دسته‌بندی پروژه‌ها</h3></div>
          {d.categories.length ? <div className="neo-chart-legend" style={{ flexDirection: 'column', gap: 9 }}>{d.categories.map(c => <div key={c.category} className="neo-bar-row" style={{ gridTemplateColumns: '110px 1fr 30px' }}><span>{c.category}</span><div className="neo-bar-track"><div className="neo-bar-fill" style={{ width: `${(c.count / maxCat) * 100}%`, ['--bar-color' as string]: '#a78bfa' }} /></div><b>{c.count}</b></div>)}</div> : <div className="neo-empty"><BarChart3 size={22} /><span>داده‌ای برای نمایش نیست.</span></div>}
        </section>
        <section className="neo-card">
          <div className="neo-card-head"><h3><Wallet size={16} /> توزیع قیمت‌های پیشنهادی</h3></div>
          {d.pricing.length ? <div className="neo-chart-legend" style={{ flexDirection: 'column', gap: 9 }}>{d.pricing.map(p => <div key={p.price} className="neo-bar-row" style={{ gridTemplateColumns: '110px 1fr 30px' }}><span dir="ltr">{p.price.toLocaleString('fa-IR')} ت</span><div className="neo-bar-track"><div className="neo-bar-fill" style={{ width: `${(p.count / maxPrice) * 100}%`, ['--bar-color' as string]: '#fbbf5a' }} /></div><b>{p.count}</b></div>)}</div> : <div className="neo-empty"><Wallet size={22} /><span>هنوز قیمتی ثبت نشده.</span></div>}
        </section>
      </div>
      <div className="neo-detail-grid">
        <section className="neo-card">
          <div className="neo-card-head"><h3><Activity size={16} /> بار نقش‌ها در صف شبکه</h3></div>
          {d.roleLoad.length ? <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>{Object.entries(d.roleLoad.reduce<Record<string, number>>((acc, r) => { acc[r.role] = (acc[r.role] || 0) + r.count; return acc; }, {})).map(([role, count]) => <div key={role} className="neo-bar-row" style={{ gridTemplateColumns: '130px 1fr 30px' }}><span dir="ltr" style={{ textAlign: 'start' }}>{role}</span><div className="neo-bar-track"><div className="neo-bar-fill" style={{ width: `${(count / maxRole) * 100}%`, ['--bar-color' as string]: '#38bdf8' }} /></div><b>{count}</b></div>)}</div> : <div className="neo-empty"><Activity size={22} /><span>وظیفه‌ای در شبکه ثبت نشده است.</span></div>}
        </section>
        <section className="neo-card">
          <div className="neo-card-head"><h3><Rocket size={16} /> کارایی عملیاتی</h3></div>
          <dl className="neo-kv">
            <dt>وظایف تکمیل‌شده</dt><dd>{d.tasks.done}</dd>
            <dt>وظایف در جریان</dt><dd>{d.tasks.running}</dd>
            <dt>وظایف در صف</dt><dd>{d.tasks.queued}</dd>
            <dt>وظایف ناموفق</dt><dd>{d.tasks.failed}</dd>
            <dt>میانگین CPU شبکه</dt><dd>{d.workers.avgCpuPercent}%</dd>
            <dt>RAM آزاد شبکه</dt><dd>{Math.round(d.workers.availableRamMb / 1024)}GB از {Math.round(d.workers.totalRamMb / 1024)}GB</dd>
            <dt>مصرف OpenCode</dt><dd>{d.workers.opencodeRssMb} MB</dd>
            <dt>نیاز به تعمیر</dt><dd>{d.projects.needsRepair}</dd>
            <dt>شکست انتشار</dt><dd>{d.projects.failedPublications}</dd>
          </dl>
        </section>
      </div>
    </div>
  );
}
