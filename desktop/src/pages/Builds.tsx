import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft, Boxes, CheckCircle2, Clipboard, Download, Hammer, Loader2, PackageCheck,
  Play, RefreshCw, Send, Smartphone, Square, Sparkles, Terminal, TriangleAlert, XCircle,
} from 'lucide-react';
import type { BuildEvent, BuildRecord, Candidate } from '../lib/types';
import { api, downloadBuildApk } from '../lib/api';
import { formatDate } from '../lib/format';
import { usePolling } from '../lib/hooks';
import { useToast } from '../lib/toast';
import { Badge, EmptyState, GlassCard, ScoreRing, SectionHeader, Spinner } from '../components/ui';

const STATUS_FA: Record<string, string> = {
  queued: 'در صف', planning: 'برنامه‌ریزی', scaffolding: 'اسکلت‌سازی', coding: 'کدنویسی',
  building: 'کامپایل', completed: 'تکمیل‌شده', failed: 'ناموفق', cancelled: 'لغوشده',
};
const BUILD_PERCENT: Record<string, number> = {
  queued: 5, planning: 15, scaffolding: 30, coding: 50, building: 78, testing: 92, verifying: 97, completed: 100, failed: 100, cancelled: 0,
};
const PHASES_FA: Record<string, string> = {
  queued: 'در صف ساخت', planning: 'تولید پرامپت ساخت', scaffolding: 'ساخت اسکلت اندروید',
  coding: 'هوش مصنوعی در حال کدنویسی', building: 'کامپایل Gradle', verifying: 'بررسی نهایی کیفیت', completed: 'APK آماده شد',
  failed: 'ساخت ناموفق', cancelled: 'لغو شد',
};

export default function BuildsPage({ refreshOverview }: { refreshOverview: () => void }) {
  const toast = useToast();
  const { data, loading, error, refresh } = usePolling<{ builds: BuildRecord[]; stats: { total: number; active: number; completed: number; failed: number }; active: BuildRecord | null }>(() => api.get('/builds'), 5000);
  const { data: approved, refresh: refreshApproved } = usePolling<{ opportunities: Candidate[] }>(() => api.get('/opportunities?status=approved&limit=20'), 12000);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<{ build: BuildRecord; events: BuildEvent[] } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const builds = data?.builds || [];
  const currentId = selected || data?.active?.id || builds[0]?.id || null;
  const current = builds.find(b => b.id === currentId) || null;

  useEffect(() => {
    if (!currentId) { setDetail(null); return; }
    let alive = true;
    const load = () => {
      void api.get<{ build: BuildRecord; events: BuildEvent[] }>(`/builds/${currentId}`)
        .then(result => { if (alive) setDetail(result); })
        .catch(() => undefined);
    };
    load();
    const timer = window.setInterval(load, 4000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [currentId]);

  const build = detail?.build || current;
  const events = detail?.events || [];
  const approvedWithoutBuild = useMemo(() => (approved?.opportunities || []).filter(c => !builds.some(b => b.candidateId === c.id && ['queued', 'planning', 'scaffolding', 'coding', 'building', 'completed'].includes(b.status))), [approved, builds]);

  const startBuild = async (candidateId: string) => {
    setBusy(candidateId);
    try {
      const result = await api.post<{ build: BuildRecord }>('/builds', { candidateId });
      toast.push('ساخت در صف قرار گرفت. هوش مصنوعی پرامپت ساخت را آماده می‌کند.', 'success');
      setSelected(result.build.id);
      await refresh();
      refreshOverview();
    } catch (err) { toast.push((err as Error).message, 'error'); }
    finally { setBusy(null); }
  };

  const resumeBuild = async (id: string) => {
    setBusy(id);
    try {
      const result = await api.post<{ build: BuildRecord }>(`/builds/${id}/resume`);
      toast.push('ساخت از آخرین نقطهٔ ذخیره‌شده ادامه می‌یابد؛ برنامه، کدها و APK قبلی دوباره ساخته نمی‌شوند.', 'success');
      setSelected(result.build.id);
      await refresh();
      refreshOverview();
    } catch (err) { toast.push((err as Error).message, 'error'); }
    finally { setBusy(null); }
  };

  const cancel = async () => {
    if (!build) return;
    setBusy(build.id);
    try { await api.post(`/builds/${build.id}/cancel`); toast.push('درخواست لغو ثبت شد.', 'info'); await refresh(); }
    catch (err) { toast.push((err as Error).message, 'error'); }
    finally { setBusy(null); }
  };

  const copyPrompt = async () => {
    if (!build?.buildPrompt) return;
    try { await navigator.clipboard.writeText(build.buildPrompt); toast.push('پرامپت ساخت کپی شد.', 'success'); }
    catch { toast.push('کپی ممکن نشد.', 'error'); }
  };

  const download = async () => {
    if (!build?.apkPath) return;
    setBusy('apk');
    try { await downloadBuildApk(build.id, `${build.plan.appName || 'appfactory'}.apk`); }
    catch (err) { toast.push((err as Error).message, 'error'); }
    finally { setBusy(null); }
  };

  return (
    <div className="page builds-page">
      <div className="page-head">
        <div>
          <div className="eyebrow"><span className="eyebrow-line" /> از تأیید تا APK</div>
          <h2 className="page-hero-title">ساخت اپلیکیشن</h2>
          <p className="page-hero-sub">وقتی یک فرصت را تأیید کنی، هوش مصنوعی پرامپت ساخت را می‌نویسد، پروژهٔ اندروید را می‌سازد، کد را پیاده‌سازی می‌کند و کامپایل واقعی APK را اجرا می‌کند.</p>
        </div>
        <div className="page-head-actions">
          <Badge tone="purple">Android · Kotlin · Compose</Badge>
          <button className="icon-button glass-icon" onClick={() => { void refresh(); refreshApproved(); }} title="تازه‌سازی"><RefreshCw size={16} /></button>
        </div>
      </div>

      <div className="build-stat-grid">
        <GlassCard className="build-stat"><span className="stat-icon"><Boxes size={16} /></span><div><strong>{data?.stats.total || 0}</strong><span>کل ساخت‌ها</span></div></GlassCard>
        <GlassCard className="build-stat"><span className="stat-icon"><Loader2 size={16} /></span><div><strong>{data?.stats.active || 0}</strong><span>در حال انجام</span></div></GlassCard>
        <GlassCard className="build-stat"><span className="stat-icon"><PackageCheck size={16} /></span><div><strong>{data?.stats.completed || 0}</strong><span>APK آماده</span></div></GlassCard>
        <GlassCard className="build-stat"><span className="stat-icon"><TriangleAlert size={16} /></span><div><strong>{data?.stats.failed || 0}</strong><span>ناموفق</span></div></GlassCard>
      </div>

      {loading && !data && <div className="page-loading"><Spinner label="بارگذاری ساخت‌ها" /></div>}
      {error && <div className="inline-error">{error}</div>}

      <div className="build-layout">
        <div className="build-list">
          <SectionHeader eyebrow="کارگاه" title="ساخت‌های اخیر" subtitle="هر ساخت در همین دستگاه اجرا می‌شود." />
          {builds.length ? builds.map(item => (
            <button key={item.id} className={`build-list-item glass-card ${currentId === item.id ? 'active' : ''}`} onClick={() => setSelected(item.id)}>
              <span className={`build-state-dot ${item.status}`} />
              <div className="build-list-copy">
                <strong>{item.plan.appName || item.candidateTitle || 'ساخت اپ'}</strong>
                <span>{STATUS_FA[item.status] || item.status} · {PHASES_FA[item.phase] || item.phase}</span>
                <small>{formatDate(item.createdAt)}</small>
              </div>
              {item.candidateScore != null && <ScoreRing score={item.candidateScore} size={40} label={false} />}
            </button>
          )) : <div className="rail-empty">هنوز ساختنی وجود ندارد. یک فرصت را تأیید کن تا ساخت خودکار شروع شود.</div>}

          {approvedWithoutBuild.length > 0 && (
            <GlassCard className="build-candidates">
              <div className="build-candidates-title"><Play size={15} /> فرصت‌های تأییدشدهٔ آماده</div>
              {approvedWithoutBuild.map(candidate => (
                <div className="build-candidate-row" key={candidate.id}>
                  <div><strong>{candidate.title}</strong><span>امتیاز {candidate.totalScore} از ۱۰۰</span></div>
                  <button className="btn btn-primary btn-sm" disabled={busy !== null} onClick={() => void startBuild(candidate.id)}>
                    {busy === candidate.id ? <Loader2 size={14} className="spin" /> : <Hammer size={14} />} ساخت
                  </button>
                </div>
              ))}
            </GlassCard>
          )}
        </div>

        <div className="build-detail-column">
          {!build ? (
            <GlassCard><EmptyState icon={Hammer} title="کارگاه ساخت خالی است" description="فرصت مورد نظر را در صفحهٔ فرصت‌ها تأیید کن؛ ساخت خودکار شروع می‌شود، یا از فهرست تأییدشده‌ها یک اپ را بساز." /></GlassCard>
          ) : (
            <>
              <GlassCard className={`build-hero ${build.status}`} glow>
                <div className="build-hero-main">
                  <div className="build-hero-icon">{build.status === 'completed' ? <CheckCircle2 size={26} /> : build.status === 'failed' ? <XCircle size={26} /> : <Hammer size={26} />}</div>
                  <div>
                    <div className="drawer-kicker">
                      <Badge tone={build.status === 'completed' ? 'ok' : build.status === 'failed' ? 'danger' : 'info'}>{STATUS_FA[build.status]}</Badge>
                      <span className="muted small">{PHASES_FA[build.phase] || build.phase}</span>
                    </div>
                    <h2>{build.plan.appName || build.candidateTitle || 'ساخت اپلیکیشن'}</h2>
                    <p>{build.plan.tagline || build.plan.solution || 'پرامپت ساخت و پروژهٔ اندروید در حال آماده‌سازی است.'}</p>
                    {build.plan.packageName && <code className="build-package">{build.plan.packageName}</code>}
                    <div className="build-progress-wrap">
                      <div className="build-progress-track"><div className={`build-progress-fill ${build.status}`} style={{ width: `${BUILD_PERCENT[build.phase] ?? 10}%` }} /></div>
                      <span className="build-progress-value">{BUILD_PERCENT[build.phase] ?? 10}%</span>
                    </div>
                  </div>
                </div>
                <div className="build-hero-actions">
                  {build.status === 'completed' && build.apkPath && <button className="btn btn-primary" onClick={() => void download()} disabled={busy !== null}>{busy === 'apk' ? <Loader2 size={15} className="spin" /> : <Download size={15} />} دانلود APK</button>}
                  {build.status === 'completed' && <button className="btn btn-ghost btn-sm" onClick={() => { window.location.hash = '/apps'; }}><Smartphone size={14} /> در اپ‌های من</button>}
                  {['queued', 'planning', 'scaffolding', 'coding', 'building'].includes(build.status) && <button className="btn btn-danger-ghost btn-sm" onClick={() => void cancel()} disabled={busy !== null}><Square size={14} /> لغو</button>}
                  {build.status === 'failed' && <button className="btn btn-primary btn-sm" onClick={() => void resumeBuild(build.id)} disabled={busy !== null}><RefreshCw size={14} /> ادامه از آخرین مرحله</button>}
                  {build.status === 'failed' && <button className="btn btn-ghost btn-sm" onClick={() => void startBuild(build.candidateId)} disabled={busy !== null}>ساخت از نو</button>}
                  <button className="btn btn-ghost btn-sm" onClick={() => void copyPrompt()} disabled={!build.buildPrompt}><Clipboard size={14} /> کپی پرامپت</button>
                </div>
                {build.error && <div className="inline-error small"><TriangleAlert size={14} /> {build.error}</div>}
              </GlassCard>

              <div className="build-columns">
                <GlassCard className="build-panel">
                  <SectionHeader eyebrow="پرامپت ساخت" title="بریف هوش مصنوعی" subtitle="این همان پرامپتی است که هوش مصنوعی برای ساخت اپ تولید کرده." action={<Badge tone="purple">AI</Badge>} />
                  {build.buildPrompt ? <pre className="build-prompt">{build.buildPrompt}</pre> : <div className="rail-empty">در حال تولید پرامپت…</div>}
                </GlassCard>

                <div className="build-side">
                  <GlassCard className="build-panel">
                    <SectionHeader eyebrow="مشخصات" title="نقشهٔ محصول" />
                    {Object.keys(build.plan).length ? (
                      <>
                        <div className="detail-kv"><span>نام بسته</span><strong className="mono">{build.plan.packageName || '—'}</strong></div>
                        <div className="detail-kv"><span>ذخیره‌سازی</span><strong>{build.plan.dataStorage || '—'}</strong></div>
                        <div className="detail-kv"><span>ساخت</span><strong>{formatDate(build.createdAt)}</strong></div>
                        <div className="detail-kv"><span>APK</span><strong>{build.apkPath ? 'آماده' : 'در انتظار'}</strong></div>
                        {!!build.plan.screens?.length && <div className="build-feature-list"><strong>صفحه‌ها</strong>{build.plan.screens.map((s, i) => <span key={i}>{s.name} — {s.purpose}</span>)}</div>}
                        {!!build.plan.mvpFeatures?.length && <div className="build-feature-list"><strong>قابلیت‌ها</strong>{build.plan.mvpFeatures.map((f, i) => <span key={i}>{f}</span>)}</div>}
                      </>
                    ) : <div className="rail-empty">برنامه‌ساز در حال تحلیل فرصت است.</div>}
                  </GlassCard>

                  <GlassCard className="build-panel">
                    <SectionHeader eyebrow="رویدادها" title="تایم‌لاین ساخت" action={<Badge tone="neutral">{events.length}</Badge>} />
                    <div className="build-events">
                      {events.length ? [...events].reverse().slice(0, 30).map(event => (
                        <div className="build-event" key={event.id}>
                          <span className={`activity-dot ${event.type === 'error' ? 'warn' : event.type === 'report' ? 'good' : ''}`} />
                          <div><p>{event.message}</p><small>{formatDate(event.ts)}</small></div>
                        </div>
                      )) : <div className="rail-empty">در انتظار رویداد…</div>}
                    </div>
                  </GlassCard>
                </div>
              </div>

              <GlassCard className="build-panel build-log-panel">
                <SectionHeader eyebrow="لاگ عامل" title="گزارش فنی ساخت" action={<Terminal size={16} className="muted-icon" />} />
                <pre className="build-log">{build.log || 'هنوز لاگی ثبت نشده است.'}</pre>
              </GlassCard>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
