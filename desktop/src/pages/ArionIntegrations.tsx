import { BadgeCheck, Link2, RefreshCw, ShieldCheck, Sparkles, Users } from 'lucide-react';
import type { Overview, ProjectRecord } from '../lib/types';
import { api } from '../lib/api';
import { usePolling } from '../lib/hooks';
import { relativeTime } from '../lib/format';
import { statusFa, statusTone } from './Overview';

export default function ArionIntegrationsPage() {
  const { data: ov, refresh: refreshOv } = usePolling<Overview>(() => api.get('/overview'), 6000);
  const { data, refresh } = usePolling<{ projects: ProjectRecord[] }>(() => api.get('/projects?limit=300'), 8000);
  const { data: arionStatus, refresh: refreshArion } = usePolling<Record<string, unknown> | null>(() => api.get<Record<string, unknown>>('/arion/status').catch(() => null), 30000);
  const projects = data?.projects || [];
  const connected = projects.filter(p => p.arion?.connectionStatus === 'connected' || Boolean(p.arion?.appId));
  const auth = arionStatus as Record<string, unknown> | null;
  return (
    <div className="neo-page">
      <div className="neo-page-head">
        <div><h1>اکوسیستم ARION</h1><p>هویت واحد، ورود با ARION، تحلیل، تبلیغات، همگام‌سازی ابری و برندینگ رسمی برای تمام اپ‌های کارخانه</p></div>
        <div className="neo-page-actions"><button className="neo-btn sm" onClick={() => { void refresh(); void refreshOv(); void refreshArion(); }}><RefreshCw size={13} /> به‌روزرسانی</button></div>
      </div>
      <section className="neo-card" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.1fr) minmax(240px, .9fr)', gap: 16, alignItems: 'center' }}>
        <div>
          <div className="neo-row" style={{ marginBottom: 8 }}><span className="neo-pill ok"><BadgeCheck size={12} /> Powered by ARION</span><span className="neo-pill info">ARION (Amiraligrr Resource & Infrastructure Operations Network)</span></div>
          <h2 style={{ fontSize: 19, marginBottom: 6 }}>یک هویت، یک اکوسیستم، همهٔ اپ‌ها متصل</h2>
          <p className="neo-small neo-muted" style={{ lineHeight: 2 }}>هر اپ قبل از خروجی گرفتن به‌صورت خودکار در ARION ثبت یا بازیابی می‌شود (جلوگیری کامل از ثبت تکراری بر اساس packageName)، OAuth redirect و ماژول‌ها فعال می‌شوند و فقط کلید عمومی داخل APK قرار می‌گیرد.</p>
          <div className="neo-row" style={{ marginTop: 10 }}>
            <span className="neo-pill">پایهٔ API: <span className="neo-code">https://arion.amiraligrr.ir/api/v1</span></span>
            <span className={`neo-pill ${ov?.model.connected ? 'ok' : 'warn'}`}>هستهٔ مرکزی: {ov?.model.connected ? 'متصل' : 'بررسی'}</span>
            {!!auth?.authenticated && <span className="neo-pill ok">احراز هویت مالک تأیید شد</span>}
          </div>
        </div>
        <img src="/arion-banner.jpg" alt="ARION" className="neo-arion-banner" style={{ width: '100%' }} />
      </section>
      <div className="neo-stats">
        <div className="neo-stat-card"><div className="neo-stat-top"><span className="neo-stat-icon" style={{ ['--tone' as string]: '#a78bfa' }}><Link2 size={17} /></span><span className="neo-stat-label">اپ‌های متصل به ARION</span></div><div className="neo-stat-value">{connected.length}</div><div className="neo-stat-foot">از {projects.length} پروژه</div></div>
        <div className="neo-stat-card"><div className="neo-stat-top"><span className="neo-stat-icon" style={{ ['--tone' as string]: '#2ee6a6' }}><ShieldCheck size={17} /></span><span className="neo-stat-label">جلوگیری از ثبت تکراری</span></div><div className="neo-stat-value">فعال</div><div className="neo-stat-foot">packageName → appId پایدار</div></div>
        <div className="neo-stat-card"><div className="neo-stat-top"><span className="neo-stat-icon" style={{ ['--tone' as string]: '#38bdf8' }}><Users size={17} /></span><span className="neo-stat-label">ورود با ARION</span></div><div className="neo-stat-value">OAuth</div><div className="neo-stat-foot">scheme: arion-&lt;package&gt;://oauth/callback</div></div>
        <div className="neo-stat-card"><div className="neo-stat-top"><span className="neo-stat-icon" style={{ ['--tone' as string]: '#fbbf5a' }}><Sparkles size={17} /></span><span className="neo-stat-label">ماژول‌های فعال</span></div><div className="neo-stat-value">۸</div><div className="neo-stat-foot">analytics · records · ads · config · branding · cloud_sync · error_reports · our_apps</div></div>
      </div>
      <section className="neo-card">
        <div className="neo-card-head"><h3><BadgeCheck size={16} /> وضعیت ARION پروژه‌ها</h3><span className="neo-small neo-dim">{connected.length} متصل</span></div>
        {projects.length ? (
          <div className="neo-table-wrap">
            <table className="neo-table">
              <thead><tr><th>اپ</th><th>App ID</th><th>Redirect URI</th><th>Schema</th><th>وضعیت اتصال</th><th>به‌روزرسانی</th></tr></thead>
              <tbody>
                {projects.slice(0, 80).map(p => {
                  const a = p.arion as Record<string, unknown>;
                  const st = String(a.connectionStatus || (a.appId ? 'connected' : 'pending'));
                  return (
                    <tr key={p.id}>
                      <td><b>{p.appName || p.title}</b><div className="neo-small neo-dim">{p.packageName || '—'}</div></td>
                      <td><span className="neo-code">{String(a.appId || '—')}</span></td>
                      <td><span className="neo-code" style={{ fontSize: 9.5 }}>{String(a.redirectUri || '—')}</span></td>
                      <td>{String(a.schemaName || 'app_action')}</td>
                      <td><span className={`neo-pill ${statusTone(st === 'connected' ? 'published' : 'under_review')}`}>{st === 'connected' ? 'متصل' : 'در انتظار'}</span></td>
                      <td className="neo-small neo-muted">{relativeTime(p.updatedAt)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : <div className="neo-empty"><Link2 size={26} /><span>هنوز پروژه‌ای در ARION ثبت نشده است.</span></div>}
      </section>
      <section className="neo-card">
        <div className="neo-card-head"><h3>یکپارچگی‌های اجباری هر اپ</h3></div>
        <div className="neo-chip-list">{['ثبت/بازیابی اپ در ARION', 'ورود با ARION (ArionAccountCard)', 'ثبت خودکار app_open و نشست‌ها', 'رویدادها و رکورد app_action', 'ArionAdSlot("home_native")', 'Remote Config و MaintenanceNotice', 'ArionCloudSync اختیاری', 'ArionOurAppsCard و پشتیبانی', 'برندینگ رسمی Powered by ARION', 'تپسل: اپ + ۳ Zone خودکار'].map((x, i) => <span className="neo-tag" key={i}>{x}</span>)}</div>
      </section>
    </div>
  );
}
