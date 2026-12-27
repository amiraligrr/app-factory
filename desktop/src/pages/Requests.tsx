import { useState } from 'react';
import { CheckCircle2, KeyRound, Loader2, Plus, RefreshCw, Send, SkipForward } from 'lucide-react';
import type { SecretRequest } from '../lib/types';
import { api } from '../lib/api';
import { usePolling } from '../lib/hooks';
import { useToast } from '../lib/toast';
import { Badge, GlassCard, SectionHeader, Spinner } from '../components/ui';

const PROVIDER_FA: Record<string, string> = { tapsell: 'تبلیغات تپسل', myket_billing: 'پرداخت درون‌برنامه‌ای مایکت', custom_api: 'سرویس بیرونی', arion: 'ARION', store: 'فروشگاه' };

function RequestCard({ request, onDone }: { request: SecretRequest; onDone: () => void }) {
  const toast = useToast();
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const submit = async () => {
    setBusy('answer');
    try {
      await api.post(`/requests/${request.id}/answer`, { answers });
      toast.push('پاسخ ذخیره و رمزنگاری شد؛ در ساخت/انتشار بعدی اعمال می‌شود.', 'success');
      onDone();
    } catch (err) { toast.push((err as Error).message, 'error'); }
    finally { setBusy(null); }
  };
  const skip = async () => {
    setBusy('skip');
    try { await api.post(`/requests/${request.id}/skip`); toast.push('درخواست رد شد.', 'info'); onDone(); }
    catch (err) { toast.push((err as Error).message, 'error'); }
    finally { setBusy(null); }
  };
  return (
    <GlassCard className="settings-card">
      <SectionHeader eyebrow={PROVIDER_FA[request.provider] || request.provider} title={request.title} action={<Badge tone={request.status === 'pending' ? 'warn' : request.status === 'answered' ? 'ok' : 'neutral'}>{request.status === 'pending' ? 'در انتظار پاسخ' : request.status === 'answered' ? 'تکمیل‌شده' : 'ردشده'}</Badge>} />
      <p className="hero-lead" style={{ marginTop: 8, fontSize: 13 }}>{request.reason}</p>
      <div className="inline-note" style={{ marginTop: 10 }}><KeyRound size={14} /><span>اپ: <strong>{request.appName}</strong> · پکیج: <code dir="ltr">{request.packageName}</code>{request.buildId ? ` · ساخت: ${request.buildId}` : ''}</span></div>
      {request.status === 'pending' ? (
        <>
          <div className="form-grid" style={{ marginTop: 12 }}>
            {request.fields.map(field => (
              <label key={field.key} className={`field ${field.type === 'textarea' ? 'field-full' : ''}`}>
                <span>{field.label}{field.required ? ' *' : ''}</span>
                {field.type === 'textarea'
                  ? <textarea dir="ltr" rows={3} value={answers[field.key] || ''} onChange={e => setAnswers(a => ({ ...a, [field.key]: e.target.value }))} placeholder={field.placeholder || ''} />
                  : <input dir="ltr" type={field.type === 'password' ? 'password' : 'text'} autoComplete="off" value={answers[field.key] || ''} onChange={e => setAnswers(a => ({ ...a, [field.key]: e.target.value }))} placeholder={field.placeholder || ''} />}
              </label>
            ))}
          </div>
          <div className="form-actions">
            <button className="btn btn-primary btn-sm" onClick={() => void submit()} disabled={busy !== null}>{busy === 'answer' ? <Loader2 size={14} className="spin" /> : <Send size={14} />} ثبت پاسخ</button>
            <button className="btn btn-ghost btn-sm" onClick={() => void skip()} disabled={busy !== null}>{busy === 'skip' ? <Loader2 size={14} className="spin" /> : <SkipForward size={14} />} رد کردن</button>
          </div>
        </>
      ) : request.status === 'answered' ? (
        <div className="path-list" style={{ marginTop: 12 }}>
          {Object.entries(request.preview || {}).map(([key, value]) => (
            <div key={key}><CheckCircle2 size={14} /><span>{request.fields.find(f => f.key === key)?.label || key}</span><code dir="ltr">{value}</code></div>
          ))}
        </div>
      ) : null}
    </GlassCard>
  );
}

export default function RequestsPage({ refreshOverview }: { refreshOverview: () => void }) {
  const toast = useToast();
  const { data, error, refresh } = usePolling<{ ok: boolean; requests: SecretRequest[]; counts: { total: number; pending: number; answered: number; skipped: number } }>(() => api.get('/requests'), 10_000);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({ provider: 'tapsell', appName: '', packageName: '', reason: '' });
  const [busy, setBusy] = useState(false);
  const reload = async () => { await refresh(); refreshOverview(); };
  const create = async () => {
    setBusy(true);
    try {
      await api.post('/requests', form);
      toast.push('درخواست جدید ثبت شد.', 'success');
      setForm({ provider: 'tapsell', appName: '', packageName: '', reason: '' }); setShowForm(false); await reload();
    } catch (err) { toast.push((err as Error).message, 'error'); }
    finally { setBusy(false); }
  };
  if (!data) return <div className="page-loading">{error ? <div className="inline-error">{error}</div> : <Spinner label="بارگذاری درخواست‌ها" />}</div>;
  const pending = data.requests.filter(item => item.status === 'pending');
  const done = data.requests.filter(item => item.status !== 'pending');
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow"><span className="eyebrow-line" /> CREDENTIALS QUEUE</div>
          <h2 className="page-hero-title">کلیدها و درخواست‌های پرسشنامه‌ای</h2>
          <p className="page-hero-sub">وقتی اپ به کلید API، شناسهٔ تبلیغات تپسل یا اطلاعات پرداخت مایکت نیاز دارد، اینجا در صف قرار می‌گیرد. پاسخ‌های حساس رمزنگاری‌شده ذخیره می‌شوند و هرگز در لاگ یا تلگرام نمایش داده نمی‌شوند.</p>
        </div>
        <div className="page-head-actions">
          <button className="btn btn-ghost btn-sm" onClick={() => void reload()}><RefreshCw size={14} /> به‌روزرسانی</button>
          <button className="btn btn-primary btn-sm" onClick={() => setShowForm(v => !v)}><Plus size={14} /> درخواست دستی</button>
        </div>
      </div>
      <div className="status-grid">
        <GlassCard className="settings-card"><div className="status-card-head"><span className="icon-tile tile-amber"><KeyRound size={18} /></span><Badge tone={data.counts.pending ? 'warn' : 'ok'}>{data.counts.pending} در انتظار</Badge></div><h3>پرسشنامه‌های باز</h3><p>با تکمیل هر مورد، کلیدها برای ساخت/انتشار خودکار اپ ذخیره می‌شوند.</p></GlassCard>
        <GlassCard className="settings-card"><div className="status-card-head"><span className="icon-tile tile-green"><CheckCircle2 size={18} /></span><Badge tone="ok">{data.counts.answered} تکمیل‌شده</Badge></div><h3>کلیدهای ثبت‌شده</h3><p>کل موارد ثبت‌شده: {data.counts.total} · ردشده: {data.counts.skipped}</p></GlassCard>
      </div>
      {showForm && (
        <GlassCard className="settings-card">
          <SectionHeader eyebrow="NEW REQUEST" title="درخواست دستی کلید" />
          <div className="form-grid" style={{ marginTop: 12 }}>
            <label className="field"><span>نوع سرویس</span><select value={form.provider} onChange={e => setForm(f => ({ ...f, provider: e.target.value }))}><option value="tapsell">تبلیغات تپسل</option><option value="myket_billing">پرداخت درون‌برنامه‌ای مایکت</option><option value="custom_api">سرویس/API بیرونی</option><option value="store">فروشگاه</option></select></label>
            <label className="field"><span>نام اپ</span><input value={form.appName} onChange={e => setForm(f => ({ ...f, appName: e.target.value }))} /></label>
            <label className="field"><span>نام پکیج</span><input dir="ltr" value={form.packageName} onChange={e => setForm(f => ({ ...f, packageName: e.target.value }))} placeholder="ir.appfactory.example" /></label>
            <label className="field field-full"><span>توضیح نیاز (اختیاری)</span><input value={form.reason} onChange={e => setForm(f => ({ ...f, reason: e.target.value }))} /></label>
          </div>
          <div className="form-actions"><button className="btn btn-primary btn-sm" onClick={() => void create()} disabled={busy}>{busy ? <Loader2 size={14} className="spin" /> : <Plus size={14} />} ثبت درخواست</button></div>
        </GlassCard>
      )}
      <div className="settings-grid">
        {pending.map(item => <RequestCard key={item.id} request={item} onDone={() => void reload()} />)}
        {!pending.length && <GlassCard className="settings-card"><SectionHeader title="هیچ درخواست بازی نیست" eyebrow="ALL CLEAR" /><p className="page-hero-sub" style={{ marginTop: 8 }}>هر وقت اپ جدیدی به کلید تبلیغات، پرداخت یا API نیاز داشته باشد، اینجا ظاهر می‌شود.</p></GlassCard>}
        {done.map(item => <RequestCard key={item.id} request={item} onDone={() => void reload()} />)}
      </div>
    </div>
  );
}
