import { useState } from 'react';
import { Dna, Loader2, PlayCircle, RefreshCw, Sparkles } from 'lucide-react';
import type { EvolutionStatus } from '../lib/types';
import { api } from '../lib/api';
import { usePolling } from '../lib/hooks';
import { useToast } from '../lib/toast';
import { Badge, GlassCard, SectionHeader, Spinner } from '../components/ui';

function ListCard({ title, items }: { title: string; items: string[] }) {
  return (
    <GlassCard className="settings-card">
      <SectionHeader title={title} eyebrow={`${items.length} قاعده`} />
      {items.length ? <ul className="path-list" style={{ marginTop: 10 }}>{items.map((item, i) => <li key={i} style={{ display: 'flex', gap: 8, padding: '7px 0', lineHeight: 1.8 }}><span style={{ color: 'var(--cyan)' }}>•</span><span>{item}</span></li>)}</ul> : <p className="page-hero-sub" style={{ marginTop: 8 }}>هنوز موردی یاد گرفته نشده؛ یک چرخه اجرا کن.</p>}
    </GlassCard>
  );
}

export default function EvolutionPage({ refreshOverview }: { refreshOverview: () => void }) {
  const toast = useToast();
  const { data, error, loading, refresh } = usePolling<{ ok: boolean; evolution: EvolutionStatus }>(() => api.get('/evolution'), 12_000);
  const [busy, setBusy] = useState(false);
  const st = data?.evolution;
  const run = async () => {
    setBusy(true);
    try {
      await api.post('/evolution/run');
      toast.push('چرخهٔ ارتقای خودکار کامل شد و ژنوم جدید ساخته شد.', 'success');
      await refresh(); refreshOverview();
    } catch (err) { toast.push((err as Error).message, 'error'); }
    finally { setBusy(false); }
  };
  if (!st) return <div className="page-loading">{error ? <div className="inline-error">{error}</div> : <Spinner label="بارگذاری ژنوم" />}</div>;
  const g = st.genome;
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow"><span className="eyebrow-line" /> SELF EVOLUTION</div>
          <h2 className="page-hero-title">تکامل خودکار AppFactory</h2>
          <p className="page-hero-sub">عامل تحلیل‌گر ترندهای طراحی، یوآی و ایده‌یابی را از وب می‌گیرد، نتیجهٔ ساخت‌های واقعی را یاد می‌گیرد و قواعد جدید را در پرامپت‌های پژوهش و ساخت اپ‌های بعدی تزریق می‌کند.</p>
        </div>
        <div className="page-head-actions">
          <button className="btn btn-ghost btn-sm" onClick={() => void refresh()}><RefreshCw size={14} /> به‌روزرسانی</button>
          <button className="btn btn-primary btn-sm" onClick={() => void run()} disabled={busy || st.running}>{busy || st.running ? <Loader2 size={14} className="spin" /> : <PlayCircle size={14} />} اجرای چرخهٔ ارتقا</button>
        </div>
      </div>
      <div className="status-grid" style={{ marginBottom: 16 }}>
        <GlassCard className="settings-card">
          <div className="status-card-head"><span className="icon-tile tile-purple"><Dna size={18} /></span><Badge tone={st.enabled ? 'ok' : 'warn'}>{st.enabled ? 'فعال' : 'خاموش'}</Badge></div>
          <h3>ژنوم نسخهٔ {g.version || '—'}</h3>
          <p>{g.summary || 'هنوز ژنومی ساخته نشده است.'}</p>
          <div className="status-card-foot"><span>بازه: هر {st.intervalHours} ساعت</span><span>{st.running ? 'در حال اجرا…' : g.updatedAt ? new Date(g.updatedAt).toLocaleString('fa-IR') : 'اجرا نشده'}</span></div>
        </GlassCard>
        <GlassCard className="settings-card">
          <div className="status-card-head"><span className="icon-tile tile-cyan"><Sparkles size={18} /></span><Badge tone="purple">{g.designTrends.length + g.uiChecklist.length + g.logicChecklist.length + g.promptDirectives.length + g.ideaPrinciples.length} قاعده</Badge></div>
          <h3>تریندها و چک‌لیست‌ها</h3>
          <p>هر قاعده به‌صورت خودکار در پرامپت برنامه‌ریز، پژوهشگر و عامل کدنویسی اپ‌های بعدی اعمال می‌شود.</p>
          <div className="status-card-foot"><span>درس‌های ساخت: {g.lessons.length}</span><span>منابع وب: {g.sources.length}</span></div>
        </GlassCard>
      </div>
      {st.lastError && <div className="inline-error" style={{ marginBottom: 14 }}>آخرین خطای چرخه: {st.lastError}</div>}
      <div className="settings-grid">
        <ListCard title="دایرکتیوهای پرامپت" items={g.promptDirectives} />
        <ListCard title="چک‌لیست UI / UX" items={g.uiChecklist} />
        <ListCard title="چک‌لیست منطق و عملکرد" items={g.logicChecklist} />
        <ListCard title="اصول ایده‌یابی" items={g.ideaPrinciples} />
        <ListCard title="ترندهای طراحی" items={g.designTrends} />
        <GlassCard className="settings-card">
          <SectionHeader eyebrow={`${g.lessons.length} رکورد`} title="درس‌های ساخت‌های واقعی" />
          {g.lessons.length ? <div className="path-list" style={{ marginTop: 10 }}>{g.lessons.slice(0, 10).map((lesson, i) => <div key={i} style={{ alignItems: 'flex-start' }}><span>{lesson.ok ? '✅' : '🛑'}</span><span>{lesson.summary}<br /><small style={{ color: 'var(--muted)' }}>{lesson.appName} · {new Date(lesson.at).toLocaleString('fa-IR')}</small></span></div>)}</div> : <p className="page-hero-sub" style={{ marginTop: 8 }}>هنوز ساخت واقعی بعد از فعال‌شدن تکامل ثبت نشده.</p>}
        </GlassCard>
        <GlassCard className="settings-card">
          <SectionHeader eyebrow={`${g.history.length} نسخه`} title="تاریخچهٔ ارتقا" />
          {g.history.length ? <div className="path-list" style={{ marginTop: 10 }}>{g.history.slice(0, 10).map((item, i) => <div key={i} style={{ alignItems: 'flex-start' }}><code>v{item.version}</code><span>{item.summary}<br /><small style={{ color: 'var(--muted)' }}>{item.reason} · {new Date(item.at).toLocaleString('fa-IR')}</small></span></div>)}</div> : <p className="page-hero-sub" style={{ marginTop: 8 }}>تاریخچه‌ای نیست.</p>}
        </GlassCard>
      </div>
    </div>
  );
}
