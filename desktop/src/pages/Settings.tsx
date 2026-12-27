import { useEffect, useState } from 'react';
import {
  AlertTriangle, Archive, BrainCircuit, CheckCircle2, Database, Download, ExternalLink,
  FileCheck2, FolderOpen, KeyRound, Loader2, Lock, PlayCircle, RefreshCw, Save,
  Settings2, ShieldCheck, Sparkles, Terminal, TestTube2, Wrench,
} from 'lucide-react';
import type { AppConfig, ArionStatus, ArionTestResult, DiagnosticCheck, Diagnostics, PageKey } from '../lib/types';
import { api } from '../lib/api';
import { formatDate } from '../lib/format';
import { usePolling } from '../lib/hooks';
import { useToast } from '../lib/toast';
import { Badge, GlassCard, SectionHeader, Spinner } from '../components/ui';

interface ConfigPayload { config: AppConfig; paths: { configDir: string; dataDir: string } }
interface BackupEntry { file: string; bytes: number; modifiedAt: number }

export default function SettingsPage({ onOpenWizard, refreshOverview, onNavigate }: { onOpenWizard: () => void; refreshOverview: () => void; onNavigate?: (page: PageKey) => void }) {
  const toast = useToast();
  const { data, error, loading, refresh } = usePolling<ConfigPayload>(() => api.get('/config'), 60_000);
  const { data: backupsData, refresh: refreshBackups } = usePolling<{ backups: BackupEntry[] }>(() => api.get('/backups'), 30_000);
  const { data: arionStatus, refresh: refreshArionStatus } = usePolling<ArionStatus>(() => api.get('/arion/status'), 120_000);
  const [arionTest, setArionTest] = useState<ArionTestResult | null>(null);
  const [form, setForm] = useState({
    provider: 'opencode-go', model: 'deepseek-v4.1-flash', variant: 'max', agent: 'appfactory-analyst',
    autoDiscover: true, baseUrl: '', analysisTimeoutMs: 600000, opencodePassword: '',
    niche: '', maxQueries: 8, maxSources: 24, maxCandidates: 4, cycleTimeoutMin: 40, useBrowser: true,
    locales: ['en', 'fa'] as string[],
    telegramEnabled: false, ownerUserId: '',
    arionEnabled: true, arionBaseUrl: 'https://arion.amiraligrr.ir/api/v1', arionAutoRegister: true,
    arionAutoSchema: true, arionDefaultCategory: 'utility', arionOwnerUsername: '', arionOwnerPassword: '',
  });
  const [initialized, setInitialized] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [diagnostics, setDiagnostics] = useState<Diagnostics | null>(null);
  const [workingDir, setWorkingDir] = useState<{ configDir: string; dataDir: string } | null>(null);

  useEffect(() => {
    if (!data || initialized) return;
    const c = data.config;
    setWorkingDir(data.paths);
    setForm({
      provider: c.opencode.provider, model: c.opencode.model, variant: c.opencode.variant, agent: c.opencode.agent,
      autoDiscover: c.opencode.autoDiscover, baseUrl: c.opencode.baseUrl, analysisTimeoutMs: c.opencode.analysisTimeoutMs, opencodePassword: '',
      niche: c.research.niche, maxQueries: c.research.maxQueries, maxSources: c.research.maxSources, maxCandidates: c.research.maxCandidates,
      cycleTimeoutMin: c.research.cycleTimeoutMin, useBrowser: c.research.useBrowser, locales: c.research.locales,
      telegramEnabled: c.telegram.enabled, ownerUserId: c.telegram.ownerUserId,
      arionEnabled: c.arion?.enabled ?? true,
      arionBaseUrl: c.arion?.baseUrl ?? 'https://arion.amiraligrr.ir/api/v1',
      arionAutoRegister: c.arion?.autoRegister ?? true,
      arionAutoSchema: c.arion?.autoSchema ?? true,
      arionDefaultCategory: c.arion?.defaultCategory ?? 'utility',
      arionOwnerUsername: c.arion?.ownerUsername ?? '',
      arionOwnerPassword: '',
    });
    setInitialized(true);
  }, [data, initialized]);

  const save = async (section: 'opencode' | 'research' | 'telegram' | 'arion' | 'all') => {
    setBusy(section);
    try {
      const patch: Record<string, unknown> = {};
      if (section === 'opencode' || section === 'all') {
        patch.opencode = { provider: form.provider.trim(), model: form.model.trim(), variant: form.variant.trim(), agent: form.agent.trim(), autoDiscover: form.autoDiscover, baseUrl: form.baseUrl.trim(), analysisTimeoutMs: form.analysisTimeoutMs };
      }
      if (section === 'research' || section === 'all') {
        patch.research = { niche: form.niche.trim(), maxQueries: form.maxQueries, maxSources: form.maxSources, maxCandidates: form.maxCandidates, cycleTimeoutMin: form.cycleTimeoutMin, useBrowser: form.useBrowser, locales: form.locales };
      }
      if (section === 'telegram' || section === 'all') {
        patch.telegram = { enabled: form.telegramEnabled, ownerUserId: form.ownerUserId.trim() };
      }
      if (section === 'arion' || section === 'all') {
        patch.arion = {
          enabled: form.arionEnabled,
          baseUrl: form.arionBaseUrl.trim(),
          autoRegister: form.arionAutoRegister,
          autoSchema: form.arionAutoSchema,
          defaultCategory: form.arionDefaultCategory,
        };
      }
      const secrets: Record<string, string> = {};
      if (form.opencodePassword.trim()) secrets.opencodePassword = form.opencodePassword.trim();
      if (section === 'arion' || section === 'all') {
        if (form.arionOwnerUsername.trim()) secrets.arionOwnerUsername = form.arionOwnerUsername.trim();
        if (form.arionOwnerPassword) secrets.arionOwnerPassword = form.arionOwnerPassword;
      }
      if (Object.keys(secrets).length) patch.secrets = secrets;
      await api.put('/config', patch);
      setForm(f => ({ ...f, opencodePassword: '', arionOwnerPassword: '' }));
      toast.push('Settings saved.', 'success');
      refreshOverview();
      await refresh();
      if (section === 'arion' || section === 'all') await refreshArionStatus();
    } catch (err) { toast.push((err as Error).message, 'error'); } finally { setBusy(null); }
  };

  const testModel = async () => {
    setBusy('model');
    try {
      const result = await api.post<{ ok: boolean; version: string | null; modelAvailable: boolean; latencyMs: number | null; error: string | null }>('/setup/test-opencode');
      toast.push(result.ok ? `OpenCode ${result.version} · ${form.provider}/${form.model} available (${result.latencyMs} ms)` : (result.error || 'Model unavailable'), result.ok ? 'success' : 'error');
    } catch (err) { toast.push((err as Error).message, 'error'); } finally { setBusy(null); }
  };

  const testArion = async () => {
    setBusy('arion');
    try {
      const useForm = Boolean(form.arionOwnerUsername.trim() && form.arionOwnerPassword);
      const body = useForm
        ? { username: form.arionOwnerUsername.trim(), password: form.arionOwnerPassword, baseUrl: form.arionBaseUrl.trim() }
        : { baseUrl: form.arionBaseUrl.trim() };
      const result = await api.post<ArionTestResult>('/arion/test', body);
      setArionTest(result);
      toast.push(
        result.ok
          ? `ARION متصل است${result.owner?.username ? ` · ${result.owner.username}` : ''}${result.appCount != null ? ` · ${result.appCount} اپ` : ''}`
          : (result.error || 'اتصال ARION برقرار نشد'),
        result.ok ? 'success' : 'error',
      );
      await refreshArionStatus();
    } catch (err) { toast.push((err as Error).message, 'error'); } finally { setBusy(null); }
  };

  const runDiagnostics = async () => {
    setBusy('diagnostics');
    try {
      const result = await api.get<Diagnostics>('/diagnostics?quick=1');
      setDiagnostics(result);
      toast.push(`Diagnostics: ${result.summary.pass} pass, ${result.summary.warn} warn, ${result.summary.fail} fail.`, result.summary.fail ? 'error' : 'success');
    } catch (err) { toast.push((err as Error).message, 'error'); } finally { setBusy(null); }
  };

  const backup = async () => {
    setBusy('backup');
    try {
      const result = await api.post<{ database: string; bytes: number }>('/backup');
      toast.push(`Database backup created (${(result.bytes / 1024 / 1024).toFixed(1)} MB).`, 'success');
      await refreshBackups();
    } catch (err) { toast.push((err as Error).message, 'error'); } finally { setBusy(null); }
  };

  const toggleLocale = (locale: string) => {
    setForm(f => ({ ...f, locales: f.locales.includes(locale) ? f.locales.filter(l => l !== locale) : [...f.locales, locale] }));
  };

  if (!data) return <div className="page-loading">{error ? <div className="inline-error">{error}</div> : <Spinner label="Loading configuration" />}</div>;

  return (
    <div className="page settings-page">
      <div className="page-head">
        <div>
          <div className="eyebrow"><span className="eyebrow-line" /> CONTROL PLANE</div>
          <h2 className="page-hero-title">تنظیمات</h2>
          <p className="page-hero-sub">اطلاعات حساس رمزنگاری‌شده روی دیسک می‌مانند و هرگز به رابط برنمی‌گردند یا از تلگرام ارسال نمی‌شوند.</p>
        </div>
        <div className="page-head-actions">
          <button className="btn btn-ghost btn-sm" onClick={onOpenWizard}><Wrench size={14} /> اجرای مجدد ویزارد ثبت‌نام</button>
          <button className="btn btn-primary btn-sm" onClick={() => void save('all')} disabled={busy !== null}>{busy === 'all' ? <Loader2 size={14} className="spin" /> : <Save size={14} />} Save all</button>
        </div>
      </div>

      {onNavigate && (
        <GlassCard className="settings-card">
          <SectionHeader eyebrow="ابزارهای پیشرفته" title="دسترسی سریع به بخش‌های قدیمی و تخصصی" />
          <div className="neo-row" style={{ marginTop: 8 }}>
            {([
              ['builds', 'کارگاه ساخت محلی'], ['evolution', 'تکامل خودکار'], ['requests', 'کلیدها و درخواست‌ها'],
              ['telegram', 'ربات تلگرام'], ['network', 'شبکه و پروکسی'], ['resources', 'منابع و حافظه'],
              ['history', 'تاریخچهٔ پژوهش'], ['apps', 'اپ‌های من'],
            ] as Array<[PageKey, string]>).map(([key, label]) => (
              <button key={key} className="neo-btn sm" onClick={() => onNavigate(key)}>{label}</button>
            ))}
          </div>
        </GlassCard>
      )}
      <div className="settings-grid">
        <GlassCard className="settings-card">
          <SectionHeader eyebrow="اتصال هوش مصنوعی" title="OpenCode Go" action={<Badge tone={data.config.opencode.hasPassword ? 'ok' : 'neutral'}>{data.config.opencode.autoDiscover ? 'کشف خودکار' : 'دستی'}</Badge>} />
          <div className="form-grid">
            <label className="field"><span>ارائه‌دهنده</span><input value={form.provider} onChange={e => setForm(f => ({ ...f, provider: e.target.value }))} /></label>
            <label className="field"><span>مدل</span><input value={form.model} onChange={e => setForm(f => ({ ...f, model: e.target.value }))} /></label>
            <label className="field"><span>نسخهٔ مدل</span><input value={form.variant} onChange={e => setForm(f => ({ ...f, variant: e.target.value }))} placeholder="max" /></label>
            <label className="field"><span>عامل</span><input value={form.agent} onChange={e => setForm(f => ({ ...f, agent: e.target.value }))} /></label>
            <label className="field field-full"><span>آدرس سرور OpenCode (اختیاری)</span><div className="input-with-icon"><BrainCircuit size={14} /><input value={form.baseUrl} onChange={e => setForm(f => ({ ...f, baseUrl: e.target.value }))} placeholder="کشف خودکار سرویس محلی" /></div></label>
            <label className="field"><span>رمز سرور (اختیاری)</span><div className="input-with-icon"><KeyRound size={14} /><input type="password" value={form.opencodePassword} onChange={e => setForm(f => ({ ...f, opencodePassword: e.target.value }))} placeholder={data.config.opencode.hasPassword ? 'تنظیم‌شده — جایگزین' : 'کشف خودکار'} autoComplete="off" /></div></label>
            <label className="field"><span>مهلت تحلیل (میلی‌ثانیه)</span><input type="number" min={30000} max={1800000} step={10000} value={form.analysisTimeoutMs} onChange={e => setForm(f => ({ ...f, analysisTimeoutMs: Number(e.target.value) }))} /></label>
            <div className="field toggle-field"><span>کشف خودکار سرویس محلی</span><label className="switch-row"><input type="checkbox" checked={form.autoDiscover} onChange={e => setForm(f => ({ ...f, autoDiscover: e.target.checked }))} /><span className="switch" /><span>{form.autoDiscover ? 'روشن' : 'خاموش'}</span></label></div>
          </div>
          <div className="form-actions">
            <button className="btn btn-primary btn-sm" onClick={() => void save('opencode')} disabled={busy !== null}>{busy === 'opencode' ? <Loader2 size={14} className="spin" /> : <Save size={14} />} Save AI</button>
            <button className="btn btn-ghost btn-sm" onClick={() => void testModel()} disabled={busy !== null}>{busy === 'model' ? <Loader2 size={14} className="spin" /> : <TestTube2 size={14} />} Test model</button>
          </div>
          <div className="security-note"><Lock size={14} /> اتصال از endpointهای مستند HTTP استفاده می‌کند. احراز هویت OpenCode Go در نصب فعلی OpenCode تو می‌ماند.</div>
        </GlassCard>

        <GlassCard className="settings-card">
          <SectionHeader eyebrow="رفتار شکارچی" title="تنظیمات پژوهش" action={<Badge tone="purple">{form.locales.join(' + ') || 'no locale'}</Badge>} />
          <div className="form-grid">
            <label className="field field-full"><span>حوزهٔ پیش‌فرض (اختیاری)</span><input value={form.niche} onChange={e => setForm(f => ({ ...f, niche: e.target.value }))} placeholder="برای کشف خودمختار خالی بگذار" /></label>
            <label className="field"><span>حداکثر جستجو</span><input type="number" min={1} max={30} value={form.maxQueries} onChange={e => setForm(f => ({ ...f, maxQueries: Number(e.target.value) }))} /></label>
            <label className="field"><span>حداکثر منبع</span><input type="number" min={3} max={80} value={form.maxSources} onChange={e => setForm(f => ({ ...f, maxSources: Number(e.target.value) }))} /></label>
            <label className="field"><span>حداکثر کاندید</span><input type="number" min={1} max={10} value={form.maxCandidates} onChange={e => setForm(f => ({ ...f, maxCandidates: Number(e.target.value) }))} /></label>
            <label className="field"><span>بودجهٔ چرخه (دقیقه)</span><input type="number" min={2} max={120} value={form.cycleTimeoutMin} onChange={e => setForm(f => ({ ...f, cycleTimeoutMin: Number(e.target.value) }))} /></label>
            <div className="field"><span>بازارها</span><div className="segmented"><button className={form.locales.includes('en') ? 'active' : ''} onClick={() => toggleLocale('en')}>بین‌المللی</button><button className={form.locales.includes('fa') ? 'active' : ''} onClick={() => toggleLocale('fa')}>ایرانی</button></div></div>
            <div className="field toggle-field"><span>پژوهش با مرورگر</span><label className="switch-row"><input type="checkbox" checked={form.useBrowser} onChange={e => setForm(f => ({ ...f, useBrowser: e.target.checked }))} /><span className="switch" /><span>{form.useBrowser ? 'فعال' : 'فقط HTTP'}</span></label></div>
          </div>
          <div className="form-actions"><button className="btn btn-primary btn-sm" onClick={() => void save('research')} disabled={busy !== null}>{busy === 'research' ? <Loader2 size={14} className="spin" /> : <Save size={14} />} Save research</button></div>
          <div className="security-note"><ShieldCheck size={14} /> پژوهش سنگین فقط یک تسک همزمان دارد. چرخهٔ سریع منابع کمتری جمع می‌کند اما هرگز نتیجه جعلی نمی‌سازد.</div>
        </GlassCard>

        <GlassCard className="settings-card">
          <SectionHeader eyebrow="کانال راه دور" title="تلگرام" action={<Badge tone={data.config.telegram.hasBotToken ? 'ok' : 'warn'}>{data.config.telegram.hasBotToken ? 'توکن ذخیره شده' : 'بدون توکن'}</Badge>} />
          <div className="form-grid">
            <label className="field"><span>شناسهٔ کاربر مجاز</span><input value={form.ownerUserId} onChange={e => setForm(f => ({ ...f, ownerUserId: e.target.value.replace(/\D/g, '') }))} placeholder="شناسهٔ عددی تلگرام" inputMode="numeric" /></label>
            <div className="field toggle-field"><span>ربات فعال</span><label className="switch-row"><input type="checkbox" checked={form.telegramEnabled} onChange={e => setForm(f => ({ ...f, telegramEnabled: e.target.checked }))} /><span className="switch" /><span>{form.telegramEnabled ? 'روشن' : 'خاموش'}</span></label></div>
          </div>
          <div className="form-actions"><button className="btn btn-ghost btn-sm" onClick={() => void save('telegram')} disabled={busy !== null}><Save size={14} /> ذخیرهٔ کانال</button></div>
          <div className="inline-note"><Lock size={14} /> توکن ربات در صفحهٔ تلگرام مدیریت می‌شود و اینجا نمایش داده نمی‌شود. تنظیمات اعلان هم همان‌جاست.</div>
        </GlassCard>

        <GlassCard className="settings-card">
          <SectionHeader
            eyebrow="اکوسیستم ARION"
            title="اتصال خودکار اپ‌ها به ARION"
            action={<Badge tone={arionStatus?.connection?.ok ? 'ok' : arionStatus?.hasCredentials ? 'warn' : 'neutral'}>{arionStatus?.connection?.ok ? 'ARION متصل' : arionStatus?.hasCredentials ? 'نیاز به بررسی' : 'بدون اعتبارنامه'}</Badge>}
          />
          <div className="form-grid">
            <label className="field"><span>آدرس API آر یون</span><input dir="ltr" value={form.arionBaseUrl} onChange={e => setForm(f => ({ ...f, arionBaseUrl: e.target.value }))} placeholder="https://arion.amiraligrr.ir/api/v1" /></label>
            <label className="field"><span>دستهٔ پیش‌فرض اپ</span><select value={form.arionDefaultCategory} onChange={e => setForm(f => ({ ...f, arionDefaultCategory: e.target.value }))}>{['utility', 'productivity', 'lifestyle', 'education', 'finance', 'health', 'game', 'social', 'entertainment', 'other'].map(item => <option key={item} value={item}>{item}</option>)}</select></label>
            <label className="field"><span>نام کاربری مالک ARION</span><input dir="ltr" autoComplete="off" value={form.arionOwnerUsername} onChange={e => setForm(f => ({ ...f, arionOwnerUsername: e.target.value }))} placeholder="username مالک ARION" /></label>
            <label className="field"><span>رمز مالک ARION</span><div className="input-with-icon"><KeyRound size={14} /><input type="password" dir="ltr" autoComplete="new-password" value={form.arionOwnerPassword} onChange={e => setForm(f => ({ ...f, arionOwnerPassword: e.target.value }))} placeholder={data.config.arion?.hasCredentials ? 'ذخیره‌شده — برای تغییر وارد کن' : 'رمز مالک ARION'} /></div></label>
            <div className="field toggle-field"><span>اتصال ARION فعال باشد</span><label className="switch-row"><input type="checkbox" checked={form.arionEnabled} onChange={e => setForm(f => ({ ...f, arionEnabled: e.target.checked }))} /><span className="switch" /><span>{form.arionEnabled ? 'روشن' : 'خاموش'}</span></label></div>
            <div className="field toggle-field"><span>ثبت خودکار اپ در ARION</span><label className="switch-row"><input type="checkbox" checked={form.arionAutoRegister} onChange={e => setForm(f => ({ ...f, arionAutoRegister: e.target.checked }))} /><span className="switch" /><span>{form.arionAutoRegister ? 'خودکار' : 'دستی'}</span></label></div>
            <div className="field toggle-field"><span>ساخت خودکار schema اقدام</span><label className="switch-row"><input type="checkbox" checked={form.arionAutoSchema} onChange={e => setForm(f => ({ ...f, arionAutoSchema: e.target.checked }))} /><span className="switch" /><span>{form.arionAutoSchema ? 'app_action' : 'خاموش'}</span></label></div>
          </div>
          <div className="form-actions">
            <button className="btn btn-primary btn-sm" onClick={() => void save('arion')} disabled={busy !== null}>{busy === 'arion' ? <Loader2 size={14} className="spin" /> : <Save size={14} />} ذخیرهٔ ARION</button>
            <button className="btn btn-ghost btn-sm" onClick={() => void testArion()} disabled={busy !== null}>{busy === 'arion' ? <Loader2 size={14} className="spin" /> : <ShieldCheck size={14} />} تست اتصال ARION</button>
          </div>
          {arionTest && (
            <div className={arionTest.ok ? 'inline-success' : 'inline-error'}>
              {arionTest.ok ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />}
              <span>{arionTest.ok ? `اتصال تأیید شد · ${arionTest.baseUrl}${arionTest.owner?.username ? ` · ${arionTest.owner.username}` : ''}${arionTest.appCount != null ? ` · ${arionTest.appCount} اپ` : ''}` : (arionTest.error || 'اتصال برقرار نشد')}</span>
            </div>
          )}
          {arionStatus?.connection && !arionTest && (
            <div className={arionStatus.connection.ok ? 'inline-success' : 'inline-note'} style={{ marginTop: 12 }}>
              {arionStatus.connection.ok ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />}
              <span>{arionStatus.connection.ok ? `آخرین بررسی: متصل${arionStatus.connection.owner?.username ? ` · ${arionStatus.connection.owner.username}` : ''}` : `آخرین بررسی: ${arionStatus.connection.error || 'ناموفق'}`}</span>
            </div>
          )}
          <div className="security-note"><Lock size={14} /> هنگام ساخت هر اپ، AppFactory اپ را با package یکتا در ARION ثبت/به‌روزرسانی می‌کند، OAuth redirect و schema «app_action» را تضمین می‌کند و فقط کلید عمومی را داخل APK می‌گذارد. اعتبارنامهٔ مالک رمزنگاری‌شده در همین دستگاه می‌ماند و هرگز وارد اپ یا گزارش نمی‌شود. راهنمای کامل: docs/ARION_INTEGRATION.md</div>
        </GlassCard>

        <MyketSettingsCard />


        <GlassCard className="settings-card">
          <SectionHeader eyebrow="داده و تشخیص" title="نصب" action={<Badge tone="neutral">v{data.config.version}.0.1</Badge>} />
          <div className="path-list">
            <div><FolderOpen size={14} /><span>تنظیمات</span><code>{workingDir?.configDir}</code></div>
            <div><Database size={14} /><span>داده</span><code>{workingDir?.dataDir}</code></div>
          </div>
          <div className="form-actions">
            <button className="btn btn-primary btn-sm" onClick={() => void backup()} disabled={busy !== null}>{busy === 'backup' ? <Loader2 size={14} className="spin" /> : <Archive size={14} />} Backup database</button>
            <button className="btn btn-ghost btn-sm" onClick={() => void runDiagnostics()} disabled={busy !== null}>{busy === 'diagnostics' ? <Loader2 size={14} className="spin" /> : <FileCheck2 size={14} />} Run diagnostics</button>
          </div>
          <div className="backup-list">
            <div className="backup-title">پشتیبان‌های اخیر <span>{backupsData?.backups.length || 0}</span></div>
            {(backupsData?.backups || []).slice(0, 4).map(item => (
              <div className="backup-row" key={item.file}><Download size={13} /><span>{item.file.split('/').pop()}</span><span>{(item.bytes / 1024 / 1024).toFixed(1)} MB</span><span>{formatDate(item.modifiedAt)}</span></div>
            ))}
            {!backupsData?.backups.length && <div className="rail-empty small">هنوز پشتیبان محلی نیست.</div>}
          </div>
          <div className="security-note"><Terminal size={14} /> استارتاپ با سرویس کاربری systemd از طریق <code>install.sh</code> مدیریت می‌شود. اطلاعات حساس در پشتیبان دیتابیس نیست.</div>
        </GlassCard>
      </div>

      {diagnostics && (
        <GlassCard className="diagnostics-card">
          <SectionHeader eyebrow="گزارش سلامت" title="دیاگنوستیک" subtitle={`Generated ${formatDate(diagnostics.generatedAt)} · ${diagnostics.machine.hostname}`} action={<div className="diag-summary"><Badge tone="ok">{diagnostics.summary.pass} موفق</Badge><Badge tone="warn">{diagnostics.summary.warn} هشدار</Badge><Badge tone="danger">{diagnostics.summary.fail} خطا</Badge></div>} />
          <div className="diag-grid">
            {diagnostics.checks.map(check => <DiagnosticRow key={check.id} check={check} />)}
          </div>
          <div className="machine-line"><CpuIcon /> {diagnostics.machine.cpu.model} · {diagnostics.machine.memory.totalMb} MB RAM · {diagnostics.machine.disk.freeGb} GB free · {diagnostics.machine.opencode.version || 'OpenCode unknown'}</div>
        </GlassCard>
      )}

      <GlassCard className="about-card">
        <div className="about-mark"><Sparkles size={20} /></div>
        <div>
          <h3>AppFactory <span>Autonomous App Intelligence</span></h3>
          <p>Core v0.1.0 · Tauri 2 + React desktop shell · Node.js/Fastify/SQLite core · DeepSeek V4.1 Flash through OpenCode Go · Psiphon-aware egress.</p>
        </div>
        <div className="about-links">
          <button className="btn btn-ghost btn-sm" onClick={() => void refresh()}><RefreshCw size={14} /> بارگذاری مجدد تنظیمات</button>
          <button className="btn btn-ghost btn-sm" onClick={onOpenWizard}><Settings2 size={14} /> ویزارد ثبت‌نام</button>
        </div>
      </GlassCard>
      {loading && !data && <Spinner />}
      {error && <div className="inline-error">{error}</div>}
    </div>
  );
}

function DiagnosticRow({ check }: { check: DiagnosticCheck }) {
  const Icon = check.status === 'pass' ? CheckCircle2 : check.status === 'fail' ? AlertTriangle : AlertTriangle;
  return (
    <div className={`diag-row diag-${check.status}`}>
      <Icon size={16} />
      <div><strong>{check.label}</strong><p>{check.detail}</p></div>
      <span>{check.durationMs != null ? `${check.durationMs} ms` : ''}</span>
    </div>
  );
}

function CpuIcon() {
  return <Terminal size={13} />;
}
interface MyketStatusPayload {
  enabled: boolean; baseUrl: string; panelUrl: string; tokensUrl: string;
  hasPanelCredentials: boolean; panelUsername: string;
  configuredApps: Array<{ packageName: string; hasToken: boolean; hasBillingKey: boolean }>;
  apiCapabilities: string[]; limitations: string[];
}

function MyketSettingsCard() {
  const toast = useToast();
  const { data: status, refresh } = usePolling<MyketStatusPayload>(() => api.get('/myket/status'), 60_000);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [pkg, setPkg] = useState('');
  const [token, setToken] = useState('');
  const [billingKey, setBillingKey] = useState('');
  const [testToken, setTestToken] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [initialized, setInitialized] = useState(false);

  useEffect(() => {
    if (!status || initialized) return;
    setUsername(status.panelUsername || '');
    setPkg(status.configuredApps[0]?.packageName || '');
    setInitialized(true);
  }, [status, initialized]);

  const savePanel = async () => {
    setBusy('panel');
    try {
      await api.put('/myket/panel-credentials', { username: username.trim(), ...(password ? { password } : {}) });
      toast.push('اعتبارنامهٔ پنل مایکت به‌صورت رمزنگاری‌شده ذخیره شد. برای ورود واقعی به کد دومرحله‌ای (در صورت فعال بودن) نیاز است.', 'success');
      setPassword('');
      await refresh();
    } catch (err) { toast.push((err as Error).message, 'error'); }
    finally { setBusy(null); }
  };

  const saveApp = async () => {
    if (!pkg.trim()) { toast.push('نام پکیج را وارد کن.', 'error'); return; }
    setBusy('app');
    try {
      const result = await api.put<{ hasToken: boolean; hasBillingKey: boolean; tokenTest?: { ok: boolean; products?: number; error?: string } | null }>(`/myket/apps/${encodeURIComponent(pkg.trim())}`, {
        ...(token.trim() ? { accessToken: token.trim() } : {}),
        ...(billingKey.trim() ? { billingPublicKey: billingKey.trim() } : {}),
        test: testToken,
      });
      toast.push(result.tokenTest ? (result.tokenTest.ok ? `توکن معتبر است · ${result.tokenTest.products ?? 0} محصول` : `ذخیره شد اما تست توکن ناموفق بود: ${result.tokenTest.error || 'خطا'}`) : 'اطلاعات مایکت برای این پکیج ذخیره شد.', result.tokenTest?.ok === false ? 'info' : 'success');
      setToken(''); setBillingKey('');
      await refresh();
    } catch (err) { toast.push((err as Error).message, 'error'); }
    finally { setBusy(null); }
  };

  return (
    <GlassCard className="settings-card">
      <SectionHeader
        eyebrow="فروشگاه مایکت"
        title="اتصال پنل توسعه‌دهندگان و انتشار"
        action={<Badge tone={status?.hasPanelCredentials ? 'ok' : 'warn'}>{status?.hasPanelCredentials ? 'اعتبارنامه ذخیره شده' : 'بدون ورود پنل'}</Badge>}
      />
      <div className="inline-note" style={{ marginBottom: 14 }}>
        <Lock size={14} />
        <span>ورود و رمز پنل مایکت فقط رمزنگاری‌شده روی همین دستگاه ذخیره می‌شود. APIهای رسمی انتشار و محصولات با <code>X-Access-Token</code> هر اپ کار می‌کنند؛ ورود مرورگر برای رزرو اپ جدید، دریافت کلید عمومی پرداخت و کد دومرحله‌ای (OTP) لازم است.</span>
      </div>
      <div className="form-grid">
        <label className="field"><span>ایمیل / نام کاربری پنل مایکت</span><input dir="ltr" autoComplete="off" value={username} onChange={e => setUsername(e.target.value)} placeholder={status?.hasPanelCredentials ? 'ذخیره‌شده — برای تغییر وارد کن' : 'email یا username پنل'} /></label>
        <label className="field"><span>رمز پنل مایکت</span><div className="input-with-icon"><KeyRound size={14} /><input type="password" dir="ltr" autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} placeholder={status?.hasPanelCredentials ? 'ذخیره‌شده — برای تغییر وارد کن' : 'رمز پنل مایکت'} /></div></label>
      </div>
      <div className="form-actions">
        <button className="btn btn-primary btn-sm" onClick={() => void savePanel()} disabled={busy !== null}>{busy === 'panel' ? <Loader2 size={14} className="spin" /> : <Save size={14} />} ذخیرهٔ ورود پنل مایکت</button>
        <a className="btn btn-ghost btn-sm" href={status?.tokensUrl || 'https://developer.myket.ir/fa/tokens'} target="_blank" rel="noreferrer"><ExternalLink size={14} /> صفحهٔ توکن‌ها</a>
      </div>
      <div className="form-grid" style={{ marginTop: 16 }}>
        <label className="field"><span>نام پکیج اپ</span><input dir="ltr" value={pkg} onChange={e => setPkg(e.target.value)} placeholder="ir.appfactory.example" /></label>
        <label className="field"><span>X-Access-Token مایکت</span><div className="input-with-icon"><KeyRound size={14} /><input type="password" dir="ltr" autoComplete="new-password" value={token} onChange={e => setToken(e.target.value)} placeholder="توکن مخصوص همین اپ" /></div></label>
        <label className="field field-full"><span>کلید عمومی پرداخت درون‌برنامه‌ای (Billing Public Key)</span><textarea dir="ltr" rows={2} value={billingKey} onChange={e => setBillingKey(e.target.value)} placeholder="کلید عمومی پایهٔ ۶۴ از صفحهٔ اپ در پنل مایکت" /></label>
        <div className="field toggle-field"><span>تست توکن هنگام ذخیره</span><label className="switch-row"><input type="checkbox" checked={testToken} onChange={e => setTestToken(e.target.checked)} /><span className="switch" /><span>{testToken ? 'فعال' : 'خاموش'}</span></label></div>
      </div>
      <div className="form-actions">
        <button className="btn btn-ghost btn-sm" onClick={() => void saveApp()} disabled={busy !== null}>{busy === 'app' ? <Loader2 size={14} className="spin" /> : <Save size={14} />} ذخیرهٔ توکن و کلید عمومی اپ</button>
      </div>
      {!!status?.configuredApps?.length && (
        <div className="path-list" style={{ marginTop: 12 }}>
          {status.configuredApps.map(app => (
            <div key={app.packageName}><KeyRound size={14} /><span dir="ltr">{app.packageName}</span><code>{app.hasToken ? 'توکن ✓' : 'بدون توکن'} · {app.hasBillingKey ? 'کلید عمومی ✓' : 'بدون کلید'}</code></div>
          ))}
        </div>
      )}
      <div className="security-note"><ShieldCheck size={14} /> قابلیت‌های رسمی آماده: انتشار ریلیز و ارسال برای تایید، ساخت/به‌روزرسانی محصولات درون‌برنامه‌ای، تایید خرید سمت سرور. انتشار نهایی همیشه با تأیید صریح مالک انجام می‌شود.</div>
    </GlassCard>
  );
}
