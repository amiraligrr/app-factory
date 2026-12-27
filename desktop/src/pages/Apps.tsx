import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Archive, CheckCircle2, Clipboard, Download, FileText, Image as ImageIcon, Loader2,
  Package, RefreshCw, Send, Smartphone, Sparkles, Store, UploadCloud, Wand2, X,
} from 'lucide-react';
import type { AppsResponse, ExportedAppSummary } from '../lib/types';
import { api, downloadFile, fetchBlob, fetchText } from '../lib/api';
import { formatDate } from '../lib/format';
import { usePolling } from '../lib/hooks';
import { useToast } from '../lib/toast';
import { Markdown } from '../components/Markdown';
import { Badge, EmptyState, GlassCard, SectionHeader, Spinner } from '../components/ui';

function formatBytes(bytes: number): string {
  if (!bytes) return '—';
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} مگابایت`;
  return `${Math.round(bytes / 1024)} کیلوبایت`;
}

function useBlobUrl(path: string | null): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!path) { setUrl(null); return; }
    let alive = true;
    let objectUrl: string | null = null;
    void fetchBlob(path)
      .then(blob => {
        if (!alive) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [path]);
  return url;
}

function AppIcon({ app, size = 58 }: { app: ExportedAppSummary; size?: number }) {
  const url = useBlobUrl(app.hasIcon ? `/apps/${encodeURIComponent(app.buildId)}/icon` : null);
  if (url) return <img className="app-icon" src={url} width={size} height={size} alt={`آیکون ${app.appName}`} />;
  return (
    <div className="app-icon app-icon-fallback" style={{ width: size, height: size }}>
      <Sparkles size={22} />
    </div>
  );
}


function arionBadge(app: ExportedAppSummary): { label: string; tone: 'ok' | 'warn' | 'danger' | 'neutral' | 'info' | 'purple' } | null {
  if (!app.arion?.appId) return null;
  switch (app.arion.connectionStatus) {
    case 'connected': return { label: 'ARION متصل', tone: 'ok' };
    case 'idle': return { label: 'ARION غیرفعال موقت', tone: 'warn' };
    case 'disconnected': return { label: 'ARION قطع', tone: 'danger' };
    case 'never': return { label: 'ARION در انتظار اولین اجرا', tone: 'purple' };
    default: return { label: 'ARION ثبت‌شده', tone: 'purple' };
  }
}

export default function AppsPage() {
  const toast = useToast();
  const { data, loading, error, refresh } = usePolling<AppsResponse>(() => api.get('/apps'), 10_000);
  const [busy, setBusy] = useState<string | null>(null);
  const [preview, setPreview] = useState<{ app: ExportedAppSummary; index: number } | null>(null);
  const [description, setDescription] = useState<{ app: ExportedAppSummary; text: string } | null>(null);
  const [descriptionLoading, setDescriptionLoading] = useState(false);
  const { data: pendingData, refresh: refreshPending } = usePolling<{ pendingUploads: Array<{ buildId: string; appName: string; packageName: string; version: string; uploadStatus: string; store: ExportedAppSummary['store']; pendingUpdate: boolean }> }>(() => api.get('/store/pending'), 15_000);
  const [updateApp, setUpdateApp] = useState<ExportedAppSummary | null>(null);
  const [updateForm, setUpdateForm] = useState({ instruction: '', reviewsText: '', analysis: '', myketUrl: '', bazaarUrl: '', googlePlayUrl: '', published: false, uploadStatus: 'not_uploaded' });
  const [updateSources, setUpdateSources] = useState<Array<{ store: string; url: string; rating: number | null; ratingCount: number | null; reviews: Array<{ author: string; rating: number | null; text: string }>; warning: string | null }>>([]);
  const [updateBusy, setUpdateBusy] = useState<string | null>(null);

  const apps = data?.apps || [];

  const openUpdate = (app: ExportedAppSummary) => {
    setUpdateApp(app);
    setUpdateSources([]);
    setUpdateForm({
      instruction: '', reviewsText: String(app.store?.lastAnalysis ? '' : ''), analysis: String(app.store?.lastAnalysis || ''),
      myketUrl: app.store?.myketUrl || '', bazaarUrl: app.store?.bazaarUrl || '', googlePlayUrl: app.store?.googlePlayUrl || '',
      published: Boolean(app.store?.published), uploadStatus: app.store?.uploadStatus || (app.store?.published ? 'published' : 'not_uploaded'),
    });
  };

  const saveStore = async (app: ExportedAppSummary, extra: Record<string, unknown> = {}) => {
    setUpdateBusy('store');
    try {
      await api.put(`/apps/${encodeURIComponent(app.buildId)}/store`, {
        myketUrl: updateForm.myketUrl.trim(), bazaarUrl: updateForm.bazaarUrl.trim(), googlePlayUrl: updateForm.googlePlayUrl.trim(),
        published: updateForm.published, uploadStatus: updateForm.uploadStatus, ...extra,
      });
      toast.push('لینک و وضعیت فروشگاه ذخیره شد.', 'success');
      await refresh(); await refreshPending();
    } catch (err) { toast.push((err as Error).message, 'error'); }
    finally { setUpdateBusy(null); }
  };

  const fetchReviews = async () => {
    if (!updateApp) return;
    setUpdateBusy('reviews');
    try {
      const result = await api.post<{ ok: boolean; sources: typeof updateSources; reviewsText: string }>(`/apps/${encodeURIComponent(updateApp.buildId)}/reviews/fetch`, {
        urls: [updateForm.myketUrl, updateForm.bazaarUrl, updateForm.googlePlayUrl].map(x => x.trim()).filter(Boolean),
      });
      setUpdateSources(result.sources || []);
      if (result.reviewsText) setUpdateForm(f => ({ ...f, reviewsText: result.reviewsText }));
      const count = (result.sources || []).reduce((sum, s) => sum + (s.reviews?.length || 0), 0);
      toast.push(count ? `${count} نظر از استورها خوانده شد.` : 'نظر قابل‌استخراجی پیدا نشد؛ متن نظرها را دستی وارد کن یا لینک را بررسی کن.', count ? 'success' : 'info');
    } catch (err) { toast.push((err as Error).message, 'error'); }
    finally { setUpdateBusy(null); }
  };

  const analyzeUpdate = async () => {
    if (!updateApp) return;
    setUpdateBusy('analyze');
    try {
      const result = await api.post<{ ok: boolean; analysis: string; sources: typeof updateSources }>(`/apps/${encodeURIComponent(updateApp.buildId)}/update/analyze`, {
        instruction: updateForm.instruction, reviewsText: updateForm.reviewsText,
        urls: [updateForm.myketUrl, updateForm.bazaarUrl, updateForm.googlePlayUrl].map(x => x.trim()).filter(Boolean),
      });
      setUpdateForm(f => ({ ...f, analysis: result.analysis || '' }));
      if (result.sources?.length) setUpdateSources(result.sources);
      toast.push('تحلیل بهبود آماده شد. می‌توانی ویرایش کنی و بعد نسخهٔ جدید را بسازی.', 'success');
      await refresh();
    } catch (err) { toast.push((err as Error).message, 'error'); }
    finally { setUpdateBusy(null); }
  };

  const buildUpdate = async () => {
    if (!updateApp) return;
    setUpdateBusy('build');
    try {
      const result = await api.post<{ ok: boolean; build: { id: string; plan: { version?: string } }; version: string }>(`/apps/${encodeURIComponent(updateApp.buildId)}/update/build`, {
        instruction: updateForm.instruction, reviewsText: updateForm.reviewsText, analysis: updateForm.analysis, useAnalysis: !updateForm.analysis,
        urls: [updateForm.myketUrl, updateForm.bazaarUrl, updateForm.googlePlayUrl].map(x => x.trim()).filter(Boolean),
      });
      toast.push(`ساخت نسخهٔ ${result.version || ''} در صف قرار گرفت؛ کدها و ARION اپ حفظ می‌شوند.`, 'success');
      setUpdateApp(null);
      await refresh(); await refreshPending();
      window.location.hash = '/builds';
    } catch (err) { toast.push((err as Error).message, 'error'); }
    finally { setUpdateBusy(null); }
  };

  const download = async (app: ExportedAppSummary) => {
    setBusy(`apk-${app.buildId}`);
    try {
      await downloadFile(`/apps/${encodeURIComponent(app.buildId)}/apk`, `${app.appName}-release.apk`);
      toast.push('APK دانلود شد.', 'success');
    } catch (err) { toast.push((err as Error).message, 'error'); }
    finally { setBusy(null); }
  };

  const install = async (app: ExportedAppSummary) => {
    setBusy(`install-${app.buildId}`);
    try {
      const result = await api.post<{ ok: boolean; device: string | null; error: string | null }>(`/apps/${encodeURIComponent(app.buildId)}/install`);
      if (result.ok) toast.push(`اپ روی ${result.device || 'گوشی'} نصب شد.`, 'success');
      else toast.push(result.error || 'نصب ممکن نشد.', 'error');
    } catch (err) { toast.push((err as Error).message, 'error'); }
    finally { setBusy(null); }
  };

  const sendTelegram = async (app: ExportedAppSummary) => {
    setBusy(`telegram-${app.buildId}`);
    try {
      await api.post(`/apps/${encodeURIComponent(app.buildId)}/telegram`);
      toast.push('APK، اسکرین‌شات‌ها و آیکون به تلگرام ارسال شد.', 'success');
    } catch (err) { toast.push((err as Error).message, 'error'); }
    finally { setBusy(null); }
  };

  const refreshArion = async (app: ExportedAppSummary) => {
    setBusy(`arion-${app.buildId}`);
    try {
      const result = await api.post<{ ok: boolean; arion: NonNullable<ExportedAppSummary['arion']> }>(`/apps/${encodeURIComponent(app.buildId)}/arion/refresh`);
      const status = result.arion?.connectionStatus || 'unknown';
      toast.push(status === 'connected' ? 'اتصال ARION تأیید شد؛ اپ متصل است.' : `وضعیت ARION به‌روزرسانی شد: ${status}`, status === 'connected' ? 'success' : 'info');
      await refresh();
    } catch (err) { toast.push((err as Error).message, 'error'); }
    finally { setBusy(null); }
  };

  const openDescription = async (app: ExportedAppSummary) => {
    setDescriptionLoading(true);
    setDescription({ app, text: '' });
    try {
      const text = await fetchText(`/apps/${encodeURIComponent(app.buildId)}/description?format=store`);
      setDescription({ app, text });
    } catch (err) {
      setDescription(null);
      toast.push((err as Error).message, 'error');
    } finally { setDescriptionLoading(false); }
  };

  const copyDescription = async () => {
    if (!description?.text) return;
    try { await navigator.clipboard.writeText(description.text); toast.push('متن فروشگاه کپی شد.', 'success'); }
    catch { toast.push('کپی ممکن نشد.', 'error'); }
  };

  const archive = async (app: ExportedAppSummary) => {
    const confirmed = window.confirm(`«${app.appName}» از پوشهٔ خروجی به بکاپ منتقل شود؟\n\nفایل‌ها پاک نمی‌شوند و در backups/apps نگه داشته می‌شوند.`);
    if (!confirmed) return;
    setBusy(`archive-${app.buildId}`);
    try {
      await api.post(`/apps/${encodeURIComponent(app.buildId)}/archive`);
      toast.push('اپ با بکاپ به آرشیو منتقل شد.', 'success');
      await refresh();
    } catch (err) { toast.push((err as Error).message, 'error'); }
    finally { setBusy(null); }
  };

  return (
    <div className="page apps-page">
      <div className="page-head">
        <div>
          <div className="eyebrow"><span className="eyebrow-line" /> DELIVERED PRODUCTS</div>
          <h2 className="page-hero-title">اپ‌های من</h2>
          <p className="page-hero-sub">هر اپ یک پوشهٔ کامل دارد: APK امضاشده، اسکرین‌شات‌های فروشگاه، آیکون، توضیحات آمادهٔ انتشار و تست دستگاه. اینجا نصب، دانلود و ارسال را یک‌جا انجام بده.</p>
        </div>
        <div className="page-head-actions">
          <Badge tone="ok"><CheckCircle2 size={13} /> خروجی واقعی</Badge>
          <button className="icon-button glass-icon" onClick={() => void refresh()} title="تازه‌سازی"><RefreshCw size={16} /></button>
        </div>
      </div>

      <div className="build-stat-grid">
        <GlassCard className="build-stat"><span className="stat-icon"><Package size={16} /></span><div><strong>{data?.stats.total || 0}</strong><span>اپ تحویل‌شده</span></div></GlassCard>
        <GlassCard className="build-stat"><span className="stat-icon"><Smartphone size={16} /></span><div><strong>{data?.stats.tested || 0}</strong><span>تست‌شده روی دستگاه</span></div></GlassCard>
        <GlassCard className="build-stat"><span className="stat-icon"><ImageIcon size={16} /></span><div><strong>{data?.stats.screenshots || 0}</strong><span>اسکرین‌شات فروشگاه</span></div></GlassCard>
        <GlassCard className="build-stat"><span className="stat-icon"><Download size={16} /></span><div><strong>{formatBytes(data?.stats.apkBytes || 0)}</strong><span>حجم کل خروجی</span></div></GlassCard>
      </div>

      {loading && !data && <div className="page-loading"><Spinner label="بارگذاری اپ‌ها" /></div>}
      {error && <div className="inline-error">{error}</div>}

      {!loading && !apps.length && (
        <GlassCard>
          <EmptyState
            icon={Smartphone}
            title="هنوز اپی تحویل داده نشده"
            description="یک فرصت را تأیید کن تا کارگاه ساخت APK، اسکرین‌شات و متن فروشگاه را آماده کند. بعد از پایان، همین‌جا ظاهر می‌شود."
          />
        </GlassCard>
      )}

      {!!pendingData?.pendingUploads?.length && (
        <GlassCard className="store-pending-card">
          <SectionHeader eyebrow="STORE QUEUE" title="اپ‌های در انتظار آپلود / به‌روزرسانی در استورها" subtitle="اپ‌هایی که لینک استور دارند یا وضعیت انتشارشان کامل نشده است." action={<Badge tone="warn">{pendingData.pendingUploads.length}</Badge>} />
          <div className="store-pending-list">
            {pendingData.pendingUploads.map(item => (
              <div className="store-pending-row" key={item.buildId}>
                <div><strong>{item.appName}</strong><span dir="ltr">{item.packageName} · v{item.version}</span></div>
                <Badge tone={item.pendingUpdate ? 'warn' : item.uploadStatus === 'in_review' ? 'info' : 'neutral'}>
                  {item.pendingUpdate ? 'در انتظار آپدیت' : item.uploadStatus === 'in_review' ? 'در حال بررسی استور' : item.uploadStatus === 'ready_to_upload' ? 'آمادهٔ آپلود' : 'منتشرشده'}
                </Badge>
                <div className="store-pending-links">
                  {item.store?.myketUrl && <a href={item.store.myketUrl} target="_blank" rel="noreferrer">مایکت</a>}
                  {item.store?.bazaarUrl && <a href={item.store.bazaarUrl} target="_blank" rel="noreferrer">کافه‌بازار</a>}
                  {item.store?.googlePlayUrl && <a href={item.store.googlePlayUrl} target="_blank" rel="noreferrer">Google Play</a>}
                </div>
                <button className="btn btn-ghost btn-sm" onClick={() => { const app = apps.find(a => a.buildId === item.buildId); if (app) openUpdate(app); }}><Wand2 size={14} /> به‌روزرسانی</button>
              </div>
            ))}
          </div>
        </GlassCard>
      )}

      <div className="apps-grid">
        {apps.map(app => (
          <GlassCard key={app.buildId} className="app-card" glow>
            <div className="app-card-head">
              <AppIcon app={app} />
              <div className="app-card-title">
                <div className="app-card-kicker">
                  <Badge tone={app.deviceTested ? 'ok' : 'warn'}>{app.deviceTested ? 'تست دستگاه ✓' : 'تست دستگاه نشده'}</Badge>
                  <Badge tone="neutral">v{app.version}</Badge>
                  {app.arion?.appId && (() => { const arion = arionBadge(app); return arion ? <Badge tone={arion.tone}>{arion.label}</Badge> : null; })()}
                </div>
                <h3>{app.appName}</h3>
                <p>{app.tagline || String(app.plan.solution || '').slice(0, 120) || 'یک اپ فارسی، آفلاین و آمادهٔ انتشار.'}</p>
              </div>
            </div>

            <div className="app-card-meta">
              <span title="نام بسته">{app.packageName || '—'}</span>
              {app.arion?.appId && <span title={app.arion.redirectUri ? `ARION app id · ${app.arion.redirectUri}` : 'ARION app id'}>ARION · {app.arion.appId}{app.arion.modulesVerified ? ' ✓' : ''}</span>}
              {app.arion?.lastConnectedAt && <span title={formatDate(Date.parse(app.arion.lastConnectedAt.includes('T') ? app.arion.lastConnectedAt : `${app.arion.lastConnectedAt.replace(' ', 'T')}Z`))}>آخرین اتصال ARION: {app.arion.lastConnectedAt}</span>}
              <span>{formatBytes(app.apkBytes)}</span>
              <span>{formatDate(Date.parse(app.builtAt))}</span>
              <span>{app.screenshotCount} اسکرین‌شات</span>
            </div>

            {app.screenshotCount > 0 && (
              <div className="app-shots">
                {Array.from({ length: Math.min(3, app.screenshotCount) }).map((_, index) => (
                  <ScreenshotThumb key={index} app={app} index={index} onOpen={() => setPreview({ app, index })} />
                ))}
              </div>
            )}

            <div className="app-card-actions">
              <button className="btn btn-primary btn-sm" onClick={() => void download(app)} disabled={busy !== null}>
                {busy === `apk-${app.buildId}` ? <Loader2 size={14} className="spin" /> : <Download size={14} />} دانلود APK
              </button>
              <button className="btn btn-ghost btn-sm" onClick={() => void install(app)} disabled={busy !== null}>
                {busy === `install-${app.buildId}` ? <Loader2 size={14} className="spin" /> : <Smartphone size={14} />} نصب روی گوشی
              </button>
              <button className="btn btn-ghost btn-sm" onClick={() => void openDescription(app)}>
                <FileText size={14} /> توضیحات فروشگاه
              </button>
              {app.arion?.appId && (
                <button className="btn btn-ghost btn-sm" onClick={() => void refreshArion(app)} disabled={busy !== null}>
                  {busy === `arion-${app.buildId}` ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} بررسی ARION
                </button>
              )}
              <button className="btn btn-ghost btn-sm" onClick={() => openUpdate(app)} disabled={busy !== null}><Wand2 size={14} /> آپدیت اپ</button>
              <button className="btn btn-ghost btn-sm" onClick={() => void sendTelegram(app)} disabled={busy !== null}>
                {busy === `telegram-${app.buildId}` ? <Loader2 size={14} className="spin" /> : <Send size={14} />} ارسال به تلگرام
              </button>
              <button className="icon-button app-archive" title="انتقال به بکاپ" onClick={() => void archive(app)} disabled={busy !== null}>
                {busy === `archive-${app.buildId}` ? <Loader2 size={14} className="spin" /> : <Archive size={15} />}
              </button>
            </div>

            <div className="app-folder" title={app.folder}>
              <span>پوشهٔ خروجی</span>
              <code dir="ltr">{app.folder}</code>
              <button className="icon-button" title="کپی مسیر" onClick={() => void navigator.clipboard.writeText(app.folder).then(() => toast.push('مسیر کپی شد.', 'success'))}><Clipboard size={13} /></button>
            </div>
          </GlassCard>
        ))}
      </div>

      {preview && createPortal((
        <div className="app-lightbox" onClick={() => setPreview(null)} role="dialog" aria-modal="true">
          <button className="icon-button app-lightbox-close" onClick={() => setPreview(null)} aria-label="بستن"><X size={20} /></button>
          <div className="app-lightbox-inner" onClick={event => event.stopPropagation()}>
            <LightboxImage app={preview.app} index={preview.index} />
            <div className="app-lightbox-caption">{preview.app.appName} — اسکرین‌شات {preview.index + 1} از {preview.app.screenshotCount}</div>
          </div>
        </div>
      ), document.body)}

      {description && createPortal((
        <div className="app-modal-layer" role="dialog" aria-modal="true">
          <button className="drawer-scrim" onClick={() => setDescription(null)} aria-label="بستن" />
          <div className="app-modal glass-card">
            <div className="app-modal-head">
              <SectionHeader eyebrow="STORE COPY" title={`توضیحات ${description.app.appName}`} subtitle="متن آمادهٔ کپی در مایکت / کافه‌بازار" />
              <button className="icon-button" onClick={() => setDescription(null)} aria-label="بستن"><X size={18} /></button>
            </div>
            <div className="app-modal-actions">
              <button className="btn btn-primary btn-sm" onClick={() => void copyDescription()} disabled={!description.text}><Clipboard size={14} /> کپی متن</button>
              <button className="btn btn-ghost btn-sm" onClick={() => setDescription(null)}>بستن</button>
            </div>
            <div className="app-modal-body">
              {descriptionLoading ? <Spinner label="بارگذاری توضیحات" /> : <Markdown content={description.text} />}
            </div>
          </div>
        </div>
      ), document.body)}

      {updateApp && createPortal((
        <div className="app-modal-layer" role="dialog" aria-modal="true">
          <button className="drawer-scrim" onClick={() => setUpdateApp(null)} aria-label="بستن" />
          <div className="app-modal glass-card app-update-modal">
            <div className="app-modal-head">
              <SectionHeader eyebrow="STORE & UPDATE" title={`آپدیت ${updateApp.appName}`} subtitle={`نسخهٔ فعلی v${updateApp.version} · لینک استور، نظرات و بهبود نسخهٔ بعد`} />
              <button className="icon-button" onClick={() => setUpdateApp(null)} aria-label="بستن"><X size={18} /></button>
            </div>
            <div className="app-modal-body app-update-body">
              <div className="update-section">
                <h4><Store size={15} /> لینک استور و وضعیت انتشار</h4>
                <div className="update-grid">
                  <label className="field"><span>لینک مایکت</span><input dir="ltr" value={updateForm.myketUrl} onChange={e => setUpdateForm(f => ({ ...f, myketUrl: e.target.value }))} placeholder="https://myket.ir/app/..." /></label>
                  <label className="field"><span>لینک کافه‌بازار</span><input dir="ltr" value={updateForm.bazaarUrl} onChange={e => setUpdateForm(f => ({ ...f, bazaarUrl: e.target.value }))} placeholder="https://cafebazaar.ir/app/..." /></label>
                  <label className="field"><span>لینک Google Play</span><input dir="ltr" value={updateForm.googlePlayUrl} onChange={e => setUpdateForm(f => ({ ...f, googlePlayUrl: e.target.value }))} placeholder="https://play.google.com/store/apps/details?id=..." /></label>
                  <label className="field"><span>وضعیت</span><select value={updateForm.uploadStatus} onChange={e => setUpdateForm(f => ({ ...f, uploadStatus: e.target.value }))}>
                    <option value="not_uploaded">هنوز آپلود نشده</option><option value="ready_to_upload">آمادهٔ آپلود</option><option value="in_review">در حال بررسی استور</option><option value="published">منتشرشده</option><option value="needs_update">نیاز به آپدیت</option>
                  </select></label>
                </div>
                <label className="switch-row update-published"><input type="checkbox" checked={updateForm.published} onChange={e => setUpdateForm(f => ({ ...f, published: e.target.checked }))} /><span className="switch" /><span>در استور منتشر شده است</span></label>
                <div className="form-actions"><button className="btn btn-ghost btn-sm" onClick={() => void saveStore(updateApp)} disabled={updateBusy !== null}>{updateBusy === 'store' ? <Loader2 size={14} className="spin" /> : <Clipboard size={14} />} ذخیرهٔ لینک‌ها</button></div>
              </div>

              <div className="update-section">
                <h4><Wand2 size={15} /> چه چیزی بهتر شود؟</h4>
                <label className="field"><span>توضیح خودت برای بهبود اپ (اختیاری)</span><textarea rows={3} value={updateForm.instruction} onChange={e => setUpdateForm(f => ({ ...f, instruction: e.target.value }))} placeholder="مثلاً: صفحهٔ گزارش را ساده‌تر کن، جستجو اضافه کن، متن‌های فارسی را روان‌تر کن…" /></label>
                <div className="form-actions">
                  <button className="btn btn-ghost btn-sm" onClick={() => void fetchReviews()} disabled={updateBusy !== null}>{updateBusy === 'reviews' ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />} خواندن نظرات از استور</button>
                  <button className="btn btn-primary btn-sm" onClick={() => void analyzeUpdate()} disabled={updateBusy !== null}>{updateBusy === 'analyze' ? <Loader2 size={14} className="spin" /> : <Sparkles size={14} />} تحلیل نظرات و ساخت بریف بهبود</button>
                </div>
                {!!updateSources.length && (
                  <div className="update-sources">
                    {updateSources.map((source, i) => (
                      <div key={i} className="update-source">
                        <strong>{source.store}</strong>
                        {source.rating != null && <span> · امتیاز {source.rating}</span>}
                        {source.ratingCount != null && <span> · {source.ratingCount} نظر</span>}
                        {source.warning && <p className="muted">{source.warning}</p>}
                        {!!source.reviews?.length && <ul>{source.reviews.slice(0, 5).map((r, j) => <li key={j}>[{r.rating ?? '?'}★] {r.text}</li>)}</ul>}
                      </div>
                    ))}
                  </div>
                )}
                <label className="field"><span>نظرات کاربران / بازخورد (قابل ویرایش یا جای‌گذاری دستی)</span><textarea rows={4} dir="auto" value={updateForm.reviewsText} onChange={e => setUpdateForm(f => ({ ...f, reviewsText: e.target.value }))} placeholder="متن نظرات استور یا بازخورد کاربران…" /></label>
                {!!updateForm.analysis && (
                  <div className="update-analysis">
                    <div className="update-analysis-head"><strong>بریف بهبود نسخهٔ بعد</strong><button className="btn btn-ghost btn-sm" onClick={() => setUpdateForm(f => ({ ...f, analysis: '' }))}>پاک کردن</button></div>
                    <Markdown content={updateForm.analysis} />
                  </div>
                )}
                <div className="form-actions">
                  <button className="btn btn-primary" onClick={() => void buildUpdate()} disabled={updateBusy !== null || (!updateForm.instruction.trim() && !updateForm.reviewsText.trim() && !updateForm.analysis.trim())}>
                    {updateBusy === 'build' ? <Loader2 size={15} className="spin" /> : <UploadCloud size={15} />} ساخت نسخهٔ جدید ({updateApp.version} → بعدی)
                  </button>
                  <button className="btn btn-ghost btn-sm" onClick={() => setUpdateApp(null)}>لغو</button>
                </div>
                <div className="security-note">ساخت نسخهٔ جدید در یک کپی جدا از workspace انجام می‌شود؛ کدهای فعلی، ARION، تم Lucky Glass و ورود آریون حفظ می‌شوند و نسخهٔ جدید بعد از تست جایگزین پوشهٔ خروجی می‌شود.</div>
              </div>
            </div>
          </div>
        </div>
      ), document.body)}
    </div>
  );
}

function ScreenshotThumb({ app, index, onOpen }: { app: ExportedAppSummary; index: number; onOpen: () => void }) {
  const url = useBlobUrl(`/apps/${encodeURIComponent(app.buildId)}/screenshot/${index}`);
  return (
    <button className="app-shot" onClick={onOpen} title={`اسکرین‌شات ${index + 1}`}>
      {url ? <img src={url} alt={`اسکرین‌شات ${index + 1} ${app.appName}`} loading="lazy" /> : <span className="app-shot-loading"><Loader2 size={16} className="spin" /></span>}
    </button>
  );
}

function LightboxImage({ app, index }: { app: ExportedAppSummary; index: number }) {
  const url = useBlobUrl(`/apps/${encodeURIComponent(app.buildId)}/screenshot/${index}`);
  if (!url) return <div className="app-lightbox-loading"><Spinner label="بارگذاری تصویر" /></div>;
  return <img src={url} alt={`اسکرین‌شات ${index + 1} ${app.appName}`} />;
}
