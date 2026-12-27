import { useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock3, ExternalLink, RefreshCw, Rocket, Store } from 'lucide-react';
import type { DeployStatus, Overview, ProjectRecord } from '../lib/types';
import { api } from '../lib/api';
import { usePolling } from '../lib/hooks';
import { relativeTime } from '../lib/format';
import { useToast } from '../lib/toast';
import { statusFa, statusTone } from './Overview';

export default function MyketPublishingPage() {
  const toast = useToast();
  const { data: ov, refresh: refreshOv } = usePolling<Overview>(() => api.get('/overview'), 5000);
  const { data: projData, refresh } = usePolling<{ projects: ProjectRecord[] }>(() => api.get('/projects?limit=300'), 6000);
  const [busy, setBusy] = useState<string | null>(null);
  const deploy = ov?.deploy as DeployStatus | undefined;
  const projects = projData?.projects || [];
  const published = projects.filter(p => p.status === 'published' || p.myket.published === true);
  const inReview = projects.filter(p => ['under_review', 'submitted'].includes(p.status));
  const failed = projects.filter(p => p.status === 'needs_repair' || p.myket.status === 'failed' || p.myket.deployError);
  const pending = projects.filter(p => p.status === 'qa_passed' || p.status === 'ready_for_store' || p.status === 'ready_for_publish');
  const trigger = async (buildId: string) => {
    setBusy(buildId);
    try {
      const res = await api.post<{ message?: string }>(`/myket/deploy/${encodeURIComponent(buildId)}`);
      toast.push(res.message || 'در صف انتشار قرار گرفت.', 'success');
      void refreshOv(); void refresh();
    } catch (err) { toast.push((err as Error).message, 'error'); }
    finally { setBusy(null); }
  };
  return (
    <div className="neo-page">
      <div className="neo-page-head">
        <div><h1>انتشار خودکار در مایکت</h1><p>آپلود APK، آیکون، اسکرین‌شات، متن، SKU و ارسال برای بررسی — بدون دخالت دستی و بدون ارسال تکراری</p></div>
        <div className="neo-page-actions"><button className="neo-btn sm" onClick={() => { void refreshOv(); void refresh(); }}><RefreshCw size={13} /> به‌روزرسانی</button></div>
      </div>
      <div className="neo-stats">
        <div className="neo-stat-card"><div className="neo-stat-top"><span className="neo-stat-icon" style={{ ['--tone' as string]: '#2ee6a6' }}><CheckCircle2 size={17} /></span><span className="neo-stat-label">منتشرشده (تأییدشده)</span></div><div className="neo-stat-value">{published.length}</div><div className="neo-stat-foot">فقط پس از تأیید واقعی مایکت</div></div>
        <div className="neo-stat-card"><div className="neo-stat-top"><span className="neo-stat-icon" style={{ ['--tone' as string]: '#fbbf5a' }}><Clock3 size={17} /></span><span className="neo-stat-label">در صف بررسی مایکت</span></div><div className="neo-stat-value">{inReview.length}</div><div className="neo-stat-foot">{pending.length} آمادهٔ ارسال</div></div>
        <div className="neo-stat-card"><div className="neo-stat-top"><span className="neo-stat-icon" style={{ ['--tone' as string]: '#38bdf8' }}><Store size={17} /></span><span className="neo-stat-label">صف انتشار</span></div><div className="neo-stat-value">{deploy?.pending ?? 0}</div><div className="neo-stat-foot">{deploy?.activeBuildId ? 'در حال آپلود' : 'بازوی انتشار آزاد'}</div></div>
        <div className="neo-stat-card"><div className="neo-stat-top"><span className="neo-stat-icon" style={{ ['--tone' as string]: '#ff6b8b' }}><AlertTriangle size={17} /></span><span className="neo-stat-label">نیاز به بررسی/تعمیر</span></div><div className="neo-stat-value">{failed.length}</div><div className="neo-stat-foot">تلاش مجدد خودکار فعال است</div></div>
      </div>
      {deploy?.lastError && <div className="inline-error"><AlertTriangle size={15} /> آخرین خطای انتشار: {deploy.lastError}</div>}
      {deploy?.lastResult && (
        <div className={`inline-${deploy.lastResult.ok ? 'success' : 'warning'}`} style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <span>آخرین نتیجه: {deploy.lastResult.ok ? 'موفق' : 'ناموفق'} — {deploy.lastResult.stage} — {deploy.lastResult.message}</span>
          <span className="neo-small neo-dim">{relativeTime(deploy.lastResult.at)}</span>
        </div>
      )}
      <section className="neo-card">
        <div className="neo-card-head"><h3><Store size={16} /> وضعیت انتشار پروژه‌ها</h3><span className="neo-small neo-dim">{projects.length} اپ</span></div>
        {projects.length ? (
          <div className="neo-table-wrap">
            <table className="neo-table">
              <thead><tr><th>اپ</th><th>وضعیت پروژه</th><th>وضعیت مایکت</th><th>لینک</th><th>خطا</th><th>به‌روزرسانی</th><th /></tr></thead>
              <tbody>
                {projects.slice(0, 80).map(p => {
                  const myketUrl = String(p.myket.myketUrl || '');
                  const canDeploy = Boolean(p.buildId) && ['qa_passed', 'ready_for_store', 'ready_for_publish', 'needs_repair', 'failed'].includes(p.status);
                  return (
                    <tr key={p.id}>
                      <td><b>{p.appName || p.title}</b><div className="neo-small neo-dim">{p.packageName || '—'}</div></td>
                      <td><span className={`neo-pill ${statusTone(p.status)}`}>{statusFa(p.status)}</span></td>
                      <td><span className={`neo-pill ${statusTone(String(p.myket.status || p.status))}`}>{statusFa(String(p.myket.status || '—'))}</span><div className="neo-small neo-dim">{String(p.myket.deployStage || '')}</div></td>
                      <td>{myketUrl ? <a href={myketUrl} target="_blank" rel="noreferrer" className="neo-btn sm"><ExternalLink size={12} /> مایکت</a> : '—'}</td>
                      <td className="neo-small" style={{ color: 'var(--red)', maxWidth: 260 }}>{String(p.myket.deployError || p.myket.error || '').slice(0, 140) || '—'}</td>
                      <td className="neo-small neo-muted">{relativeTime(p.updatedAt)}</td>
                      <td>{canDeploy && <button className="neo-btn sm primary" disabled={busy !== null} onClick={() => void trigger(p.buildId)}>{busy === p.buildId ? '…' : <><Rocket size={12} /> ارسال به مایکت</>}</button>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <div className="neo-empty"><Store size={26} /><span>هنوز اپی برای انتشار وجود ندارد.</span></div>}
      </section>
      <section className="neo-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))' }}>
        <div className="neo-card"><div className="neo-card-head"><h3>چرخهٔ انتشار خودکار</h3></div><div className="neo-timeline">{['ورود با نشست ذخیره‌شدهٔ پنل مایکت', 'ساخت/رزرو اپ و آپلود TUS فایل APK', 'آپلود آیکون، اسکرین‌شات، متن فارسی/انگلیسی و دسته‌بندی', 'دریافت کلید عمومی RSA و ساخت SKU قیمت‌گذاری', 'can-send → confirm و ارسال برای بررسی', 'پایش وضعیت تا تأیید و انتشار واقعی'].map((s, i) => <div className="neo-timeline-item" key={i}><span className="neo-timeline-dot" /><div className="neo-small">{s}</div></div>)}</div></div>
        <div className="neo-card"><div className="neo-card-head"><h3>ایمنی و یکتایی</h3></div><dl className="neo-kv"><dt>جلوگیری از تکرار</dt><dd>اپ‌های در حال بررسی/منتشرشده دوباره ساخته نمی‌شوند</dd><dt>دروازهٔ QA</dt><dd>اگر QA ناموفق باشد انتشار مسدود و وارد تعمیر خودکار می‌شود</dd><dt>سقف روزانه</dt><dd>در صورت رسیدن به سقف مایکت، تلاش بعدی خودکار به روز بعد موکول می‌شود</dd><dt>تأیید انتشار</dt><dd>وضعیت «منتشرشده» فقط با تأیید واقعی مایکت ثبت می‌شود</dd></dl></div>
      </section>
    </div>
  );
}
