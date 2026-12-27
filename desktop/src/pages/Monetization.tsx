import { useState } from 'react';
import { Calculator, CircleDollarSign, Megaphone, RefreshCw, Sparkles, Wallet } from 'lucide-react';
import type { ProjectRecord } from '../lib/types';
import { api } from '../lib/api';
import { usePolling } from '../lib/hooks';
import { useToast } from '../lib/toast';
import { toman } from './Overview';

export default function MonetizationPage() {
  const toast = useToast();
  const { data, refresh } = usePolling<{ projects: ProjectRecord[] }>(() => api.get('/projects?limit=300'), 8000);
  const [form, setForm] = useState({ appName: '', category: 'utility', score: 60, features: '' });
  const [estimate, setEstimate] = useState<Record<string, unknown> | null>(null);
  const [busy, setBusy] = useState(false);
  const projects = data?.projects || [];
  const priced = projects.map(p => ({ ...p, price: Number(p.pricing.priceToman || 0) })).filter(p => p.price > 0);
  const avg = priced.length ? Math.round(priced.reduce((s, p) => s + p.price, 0) / priced.length) : 0;
  const maxPrice = Math.max(1, ...priced.map(p => p.price));
  const runEstimate = async () => {
    setBusy(true);
    try {
      const res = await api.post<{ pricing: Record<string, unknown> }>('/pricing/estimate', { appName: form.appName, category: form.category, score: Number(form.score), features: form.features.split(/\n|،|,/).map(s => s.trim()).filter(Boolean), hasIap: true });
      setEstimate(res.pricing);
    } catch (err) { toast.push((err as Error).message, 'error'); }
    finally { setBusy(false); }
  };
  return (
    <div className="neo-page">
      <div className="neo-page-head">
        <div><h1>درآمد و قیمت‌گذاری</h1><p>هر اپ بر اساس ارزش، دسته، عمق قابلیت و مخاطب قیمت می‌گیرد؛ دلیل انتخاب قیمت ذخیره و در SKU مایکت اعمال می‌شود.</p></div>
        <div className="neo-page-actions"><button className="neo-btn sm" onClick={() => void refresh()}><RefreshCw size={13} /> به‌روزرسانی</button></div>
      </div>
      <div className="neo-stats">
        <div className="neo-stat-card"><div className="neo-stat-top"><span className="neo-stat-icon" style={{ ['--tone' as string]: '#fbbf5a' }}><Wallet size={17} /></span><span className="neo-stat-label">میانگین قیمت پیشنهادی</span></div><div className="neo-stat-value">{toman(avg)} <small className="neo-small neo-muted">تومان</small></div><div className="neo-stat-foot">{priced.length} پروژه قیمت‌گذاری‌شده</div></div>
        <div className="neo-stat-card"><div className="neo-stat-top"><span className="neo-stat-icon" style={{ ['--tone' as string]: '#2ee6a6' }}><CircleDollarSign size={17} /></span><span className="neo-stat-label">ارزش اسمی پرتفوی</span></div><div className="neo-stat-value">{toman(priced.reduce((s, p) => s + p.price, 0))}</div><div className="neo-stat-foot">مجموع قیمت محصولات (نه فروش واقعی)</div></div>
        <div className="neo-stat-card"><div className="neo-stat-top"><span className="neo-stat-icon" style={{ ['--tone' as string]: '#a78bfa' }}><Megaphone size={17} /></span><span className="neo-stat-label">تبلیغات ARION + تپسل</span></div><div className="neo-stat-value">{projects.filter(p => p.monetization.adSupported !== false).length}</div><div className="neo-stat-foot">جایگاه native در صفحهٔ اصلی</div></div>
        <div className="neo-stat-card"><div className="neo-stat-top"><span className="neo-stat-icon" style={{ ['--tone' as string]: '#38bdf8' }}><Sparkles size={17} /></span><span className="neo-stat-label">محصولات IAP</span></div><div className="neo-stat-value">{priced.length}</div><div className="neo-stat-foot">SKU خودکار ساخته‌شده در مایکت</div></div>
      </div>
      <div className="neo-detail-grid">
        <div className="neo-col">
          <section className="neo-card">
            <div className="neo-card-head"><h3><CircleDollarSign size={16} /> قیمت‌گذاری پروژه‌ها</h3><span className="neo-small neo-dim">{projects.length} اپ</span></div>
            {projects.length ? (
              <div className="neo-table-wrap">
                <table className="neo-table">
                  <thead><tr><th>اپ</th><th>دسته</th><th>قیمت</th><th>استراتژی</th><th>دلیل انتخاب قیمت</th></tr></thead>
                  <tbody>
                    {projects.slice(0, 60).map(p => (
                      <tr key={p.id}>
                        <td><b>{p.appName || p.title}</b><div className="neo-small neo-dim">{p.packageName || '—'}</div></td>
                        <td><span className="neo-pill info">{String(p.plan.category || '—')}</span></td>
                        <td><b>{Number(p.pricing.priceToman) ? `${Number(p.pricing.priceToman).toLocaleString('fa-IR')} تومان` : '—'}</b><div style={{ width: 92, marginTop: 4 }}><div className="neo-progress"><i style={{ width: `${Math.round((Number(p.pricing.priceToman || 0) / maxPrice) * 100)}%` }} /></div></div></td>
                        <td><span className="neo-pill">{String(p.pricing.strategy || p.monetization.strategy || 'freemium')}</span></td>
                        <td className="neo-small neo-muted" style={{ maxWidth: 360 }}>{String(p.pricing.reason || '—')}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <div className="neo-empty"><Wallet size={24} /><span>هنوز پروژه‌ای قیمت‌گذاری نشده است.</span></div>}
          </section>
        </div>
        <div className="neo-col">
          <section className="neo-card">
            <div className="neo-card-head"><h3><Calculator size={16} /> موتور تخمین قیمت</h3></div>
            <p className="neo-small neo-muted" style={{ lineHeight: 1.8, marginBottom: 8 }}>پله‌های مرجع: ۴۹، ۶۹، ۷۹، ۹۹، ۱۱۹، ۱۴۹، ۱۷۹ و ۱۹۹ هزار تومان (در موارد استثنایی تا ۲۲۹ هزار تومان).</p>
            <div className="neo-form-grid">
              <label className="neo-field"><span>نام اپ</span><input className="neo-input" value={form.appName} onChange={e => setForm(f => ({ ...f, appName: e.target.value }))} placeholder="خرج‌یار" /></label>
              <label className="neo-field"><span>دسته</span><select className="neo-select" value={form.category} onChange={e => setForm(f => ({ ...f, category: e.target.value }))}>{['finance', 'health', 'travel', 'productivity', 'education', 'utility', 'lifestyle', 'food', 'game', 'social', 'entertainment', 'other'].map(c => <option key={c} value={c}>{c}</option>)}</select></label>
              <label className="neo-field"><span>امتیاز کیفیت (۰–۱۰۰)</span><input className="neo-input" type="number" min={0} max={100} value={form.score} onChange={e => setForm(f => ({ ...f, score: Number(e.target.value) }))} /></label>
              <label className="neo-field full"><span>قابلیت‌ها (هر خط یک مورد)</span><textarea className="neo-textarea" rows={4} value={form.features} onChange={e => setForm(f => ({ ...f, features: e.target.value }))} placeholder={'ثبت قیمت\nنمودار روند\nخروجی CSV\nجستجو'} /></label>
            </div>
            <button className="neo-btn primary" style={{ marginTop: 10 }} onClick={() => void runEstimate()} disabled={busy}>{busy ? '…' : 'محاسبهٔ قیمت پیشنهادی'}</button>
            {estimate && (
              <div className="neo-card" style={{ boxShadow: 'none', marginTop: 10 }}>
                <div className="neo-row"><span className="neo-pill ok">{Number(estimate.priceToman).toLocaleString('fa-IR')} تومان</span><span className="neo-pill info">پلهٔ {Number(estimate.tier) + 1}</span><span className="neo-pill">{String(estimate.strategy)}</span></div>
                <p className="neo-small neo-muted" style={{ marginTop: 8, lineHeight: 1.9 }}>{String(estimate.reason || '')}</p>
              </div>
            )}
          </section>
          <section className="neo-card">
            <div className="neo-card-head"><h3><Megaphone size={16} /> یکپارچه‌سازی تبلیغات</h3></div>
            <dl className="neo-kv">
              <dt>ARION Ads</dt><dd>جایگاه home_native + ثبت رویداد و درآمد در ARION</dd>
              <dt>Tapsell</dt><dd>اپ و سه Zone (بنر، نیتیو، ویدیو جایزه‌ای) خودکار ساخته و کلیدها تزریق می‌شوند</dd>
              <dt>خرید درون‌برنامه‌ای</dt><dd>محصول premium_unlock با قیمت موتور قیمت‌گذاری در مایکت ساخته می‌شود</dd>
              <dt>سیاست</dt><dd>هیچ تبلیغ مزاحم یا محصول بی‌ارزشی اضافه نمی‌شود</dd>
            </dl>
          </section>
        </div>
      </div>
    </div>
  );
}
