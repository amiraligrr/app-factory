import { useEffect, useState } from 'react';
import {
  ArrowLeft, ArrowRight, BrainCircuit, CheckCircle2, ChevronLeft, Cpu, Globe2, Loader2,
  Lock, MemoryStick, Network, Rocket, Send, ShieldCheck, Sparkles, TriangleAlert, Wifi, XCircle, UserRound,
} from 'lucide-react';
import type { AppConfig, DetectedProxy, Diagnostics, LeakTest, OpencodeConnection, ProxyHealth } from '../lib/types';
import { api } from '../lib/api';
import { formatDate, formatMb } from '../lib/format';
import { useToast } from '../lib/toast';
import { Badge, StatusDot } from './ui';

interface Props { onComplete: () => void; initialStep?: number }

const STEPS = [
  { title: 'خوش آمدید', caption: 'ساخت پروفایل مالک' },
  { title: 'سازگاری سیستم', caption: 'بررسی واقعی ماشین' },
  { title: 'اتصال OpenCode', caption: 'سرویس هوش مصنوعی' },
  { title: 'مدل DeepSeek', caption: 'بررسی مدل اصلی' },
  { title: 'تلگرام', caption: 'کنترل از راه دور خصوصی' },
  { title: 'سایفون', caption: 'تشخیص پروکسی محلی' },
  { title: 'اتصال شبکه', caption: 'اثبات عدم نشتی' },
  { title: 'محدودیت حافظه', caption: 'تنظیم منابع' },
  { title: 'دیاگنوستیک کامل', caption: 'بررسی نهایی سیستم' },
  { title: 'شروع', caption: 'ورود به AppFactory' },
];

export function SetupWizard({ onComplete, initialStep = 1 }: Props) {
  const toast = useToast();
  const [step, setStep] = useState(Math.min(10, Math.max(1, initialStep)));
  const [busy, setBusy] = useState<string | null>(null);
  const [diagnostics, setDiagnostics] = useState<Diagnostics | null>(null);
  const [opencode, setOpencode] = useState<OpencodeConnection | null>(null);
  const [telegram, setTelegram] = useState<{ ok: boolean; username: string | null; error: string | null; sent?: { ok: boolean; error: string | null } | null } | null>(null);
  const [telegramSkipped, setTelegramSkipped] = useState(false);
  const [botToken, setBotToken] = useState('');
  const [ownerId, setOwnerId] = useState('');
  const [detected, setDetected] = useState<DetectedProxy[]>([]);
  const [proxy, setProxy] = useState({ protocol: 'http' as 'http' | 'socks5', host: '127.0.0.1', port: 8081 });
  const [health, setHealth] = useState<ProxyHealth | null>(null);
  const [leak, setLeak] = useState<LeakTest | null>(null);
  const [limits, setLimits] = useState({ warningAvailableMb: 1200, criticalAvailableMb: 500, recoveryAvailableMb: 1600, maxConcurrentResearch: 1 });
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [ownerName, setOwnerName] = useState('');
  const [niche, setNiche] = useState('');
  const [ocUrl, setOcUrl] = useState('');
  const [ocPassword, setOcPassword] = useState('');

  useEffect(() => {
    void api.get<{ config: AppConfig }>('/config').then(r => {
      setConfig(r.config);
      setOwnerName(r.config.app.ownerName || '');
      setNiche(r.config.research.niche || '');
      setOwnerId(r.config.telegram.ownerUserId || '');
    }).catch(() => undefined);
  }, []);
  useEffect(() => { void api.post('/setup/step', { step }).catch(() => undefined); }, [step]);

  const runCompatibility = async () => {
    setBusy('compat');
    try { setDiagnostics(await api.get<Diagnostics>('/diagnostics?quick=1')); }
    catch (err) { toast.push((err as Error).message, 'error'); }
    finally { setBusy(null); }
  };

  const saveOc = async () => {
    if (ocUrl.trim() || ocPassword.trim()) {
      await api.put('/config', {
        opencode: { ...(ocUrl.trim() ? { baseUrl: ocUrl.trim(), autoDiscover: false } : {}), ...(ocPassword.trim() ? {} : {}) },
        ...(ocPassword.trim() ? { secrets: { opencodePassword: ocPassword.trim() } } : {}),
      });
    }
  };

  const testOpenCode = async () => {
    setBusy('opencode');
    try {
      await saveOc();
      const result = await api.post<OpencodeConnection>('/setup/test-opencode');
      setOpencode(result);
      toast.push(result.ok ? `OpenCode ${result.version} · مدل در دسترس است` : (result.error || 'اتصال برقرار نشد'), result.ok ? 'success' : 'error');
    } catch (err) { toast.push((err as Error).message, 'error'); } finally { setBusy(null); }
  };

  const testTelegram = async () => {
    setBusy('telegram');
    try {
      const result = await api.post<{ ok: boolean; username: string | null; error: string | null; sent?: { ok: boolean; error: string | null } | null }>('/setup/test-telegram', { botToken: botToken.trim(), ownerUserId: ownerId.trim(), sendTest: true });
      setTelegram(result);
      toast.push(result.ok ? `@${result.username} تأیید شد${result.sent?.ok ? ' · پیام تست ارسال شد' : result.sent ? ` · خطای ارسال: ${result.sent.error}` : ''}` : (result.error || 'تأیید نشد'), result.ok ? 'success' : 'error');
    } catch (err) { toast.push((err as Error).message, 'error'); } finally { setBusy(null); }
  };

  const detectProxy = async () => {
    setBusy('detect');
    try {
      const result = await api.post<{ candidates: DetectedProxy[]; psiphonProcess: boolean }>('/setup/detect-proxy');
      setDetected(result.candidates);
      if (result.candidates[0]) setProxy({ protocol: result.candidates[0].protocol, host: result.candidates[0].host, port: result.candidates[0].port });
      toast.push(result.candidates.length ? `${result.candidates.length} پروکسی سالم پیدا شد.` : 'هیچ پروکسی سالمی پاسخ نداد.', result.candidates.length ? 'success' : 'error');
    } catch (err) { toast.push((err as Error).message, 'error'); } finally { setBusy(null); }
  };

  const applyProxy = async () => {
    setBusy('proxy');
    try {
      await api.put('/config', { network: { protocol: proxy.protocol, host: proxy.host, port: proxy.port } });
      const result = await api.post<{ health: ProxyHealth }>('/network/test');
      setHealth(result.health);
      toast.push(result.health.ok ? `پروکسی سالم است · IP خروج ${result.health.exitIp}` : (result.health.error || 'پروکسی در دسترس نیست'), result.health.ok ? 'success' : 'error');
    } catch (err) { toast.push((err as Error).message, 'error'); } finally { setBusy(null); }
  };

  const testNetwork = async () => {
    setBusy('leak');
    try {
      const result = await api.post<{ health: ProxyHealth; leak: LeakTest }>('/setup/test-network');
      setHealth(result.health);
      setLeak(result.leak);
      toast.push(result.leak.passed ? 'تست عدم نشتی پاس شد.' : 'تست شبکه نیاز به بررسی دارد.', result.leak.passed ? 'success' : 'error');
    } catch (err) { toast.push((err as Error).message, 'error'); } finally { setBusy(null); }
  };

  const saveLimits = async () => {
    setBusy('limits');
    try {
      await api.put('/config', { resources: limits });
      toast.push('محدودیتهای حافظه ذخیره شد.', 'success');
    } catch (err) { toast.push((err as Error).message, 'error'); } finally { setBusy(null); }
  };

  const runFullDiagnostics = async () => {
    setBusy('diagnostics');
    try { setDiagnostics(await api.post<Diagnostics>('/setup/diagnostics')); }
    catch (err) { toast.push((err as Error).message, 'error'); }
    finally { setBusy(null); }
  };

  const finish = async () => {
    setBusy('finish');
    try {
      await saveOc();
      await api.put('/config', { app: { ownerName: ownerName.trim() }, research: { niche: niche.trim() }, telegram: { enabled: Boolean(telegram?.ok && telegram?.sent?.ok) } });
      await api.post('/setup/complete');
      toast.push(`خوش آمدی ${ownerName.trim()}! AppFactory آماده است.`, 'success');
      onComplete();
    } catch (err) { toast.push((err as Error).message, 'error'); } finally { setBusy(null); }
  };

  const canNext = () => {
    if (step === 1) return ownerName.trim().length >= 2;
    if (step === 2) return Boolean(diagnostics);
    if (step === 3) return Boolean(opencode?.serviceOnline && opencode?.authOk);
    if (step === 4) return Boolean(opencode?.modelAvailable);
    if (step === 5) return Boolean(telegram?.ok && telegram?.sent?.ok) || telegramSkipped;
    if (step === 6) return Boolean(health?.ok);
    if (step === 7) return Boolean(leak) && leak?.proxyCheckOk === true && leak?.noSilentFallback === true;
    if (step === 9) return Boolean(diagnostics);
    return true;
  };

  return (
    <div className="wizard-layer">
      <div className="wizard-shell">
        <aside className="wizard-rail">
          <div className="wizard-brand">
            <div className="brand-mark"><Sparkles size={18} /></div>
            <div><strong>AppFactory</strong><span>ثبتنام و راهاندازی اولیه</span></div>
          </div>
          <div className="wizard-steps">
            {STEPS.map((item, i) => {
              const index = i + 1;
              const done = index < step;
              const active = index === step;
              return (
                <button key={item.title} className={`wizard-step ${active ? 'active' : ''} ${done ? 'done' : ''}`} onClick={() => { if (done || index <= step) setStep(index); }}>
                  <span className="wizard-step-index">{done ? <CheckCircle2 size={13} /> : index}</span>
                  <span><strong>{item.title}</strong><small>{item.caption}</small></span>
                </button>
              );
            })}
          </div>
          <div className="wizard-rail-foot"><Lock size={13} /> فقط روی همین دستگاه · اطلاعات حساس رمزنگاریشده</div>
        </aside>

        <main className="wizard-main">
          <div className="wizard-topline"><span>مرحله {step} از ۱۰</span><span className="wizard-progress"><i style={{ width: `${(step / 10) * 100}%` }} /></span></div>

          {step === 1 && (
            <div className="wizard-content welcome-content">
              <div className="wizard-orb"><BrainCircuit size={40} /></div>
              <div className="eyebrow">هوش خودمختار اپلیکیشن</div>
              <h1>به AppFactory خوش آمدی.</h1>
              <p className="wizard-lead">اینجا یک کارخانهٔ کشف فرصت است: نیازهای واقعی کاربران را پیدا میکند، مایکت و کافهبازار و گوگلپلی را بررسی میکند و گزارش مستند میسازد. اول پروفایل تو را ثبت میکنیم.</p>
              <div className="wizard-form" style={{ width: '100%' }}>
                <label className="field field-full"><span>نام نمایشی مالک *</span><div className="input-with-icon"><UserRound size={15} /><input value={ownerName} onChange={e => setOwnerName(e.target.value)} placeholder="مثلاً امیرعلی" maxLength={80} autoFocus /></div><small>این نام در داشبورد و خوشآمدگویی استفاده میشود. الزامی است.</small></label>
                <label className="field field-full"><span>حوزهٔ مورد علاقه (اختیاری)</span><input value={niche} onChange={e => setNiche(e.target.value)} placeholder="مثلاً ابزارهای دانشجویی، مالی، سلامتی" maxLength={120} /><small>اگر خالی بمانی، شکارچی بهصورت خودمختار دنبال نیازهای واقعی میرود.</small></label>
              </div>
              <div className="wizard-feature-grid">
                <div><Sparkles size={17} /><strong>شکارچی ایده</strong><span>شکایت واقعی ← خوشهبندی ← رقیب ← امتیاز</span></div>
                <div><Globe2 size={17} /><strong>سایفون</strong><span>ترافیک اجباری از پروکسی، بدون fallback پنهانی</span></div>
                <div><Cpu size={17} /><strong>کمهویت</strong><span>یک تسک سنگین، یک مرورگر، لاگ محدود</span></div>
                <div><Send size={17} /><strong>تلگرام</strong><span>کنترل خصوصی فقط برای مالک</span></div>
              </div>
              <div className="wizard-note"><ShieldCheck size={15} /> این ویزارد تستهای واقعی انجام میدهد. خطاها پنهان نمیشوند.</div>
            </div>
          )}

          {step === 2 && (
            <div className="wizard-content">
              <div className="eyebrow">مرحله ۲ · بررسی ماشین</div>
              <h1>سازگاری سیستم</h1>
              <p className="wizard-lead">Node.js، دسترسی نوشتن، OpenCode، سایفون، حافظه و جلسهٔ گرافیکی را واقعاً بررسی میکنیم.</p>
              <button className="btn btn-primary" onClick={() => void runCompatibility()} disabled={busy !== null}>{busy === 'compat' ? <Loader2 size={16} className="spin" /> : <Cpu size={16} />} {diagnostics ? 'اجرای مجدد تست سریع' : 'شروع بررسی سیستم'}</button>
              {diagnostics && <DiagnosticsPreview diagnostics={diagnostics} />}
              {!diagnostics && !busy && <div className="wizard-placeholder"><Cpu size={24} /><p>هنوز بررسیای انجام نشده. بدون این تست نمیتوانی ادامه بدهی.</p></div>}
            </div>
          )}

          {step === 3 && (
            <div className="wizard-content">
              <div className="eyebrow">مرحله ۳ · اتصال هوش مصنوعی</div>
              <h1>OpenCode Go</h1>
              <p className="wizard-lead">AppFactory به سرویس محلی OpenCode تو وصل میشود. فایل تنظیمات OpenCode بازنویسی نمیشود. اگر سرویس روی حالت خودکار پیدا شد، این فیلدها را خالی بگذار.</p>
              <div className="wizard-form">
                <label className="field field-full"><span>آدرس سرویس (اختیاری)</span><input value={ocUrl} onChange={e => setOcUrl(e.target.value)} placeholder="http://127.0.0.1:12483" dir="ltr" /></label>
                <label className="field field-full"><span>رمز سرویس (اختیاری)</span><input type="password" value={ocPassword} onChange={e => setOcPassword(e.target.value)} placeholder="در صورت نیاز؛ رمزنگاریشده ذخیره میشود" autoComplete="off" /></label>
              </div>
              <button className="btn btn-primary" onClick={() => void testOpenCode()} disabled={busy !== null}>{busy === 'opencode' ? <Loader2 size={16} className="spin" /> : <BrainCircuit size={16} />} تست اتصال OpenCode</button>
              {config && <div className="wizard-info"><span>مدل هدف</span><strong>{config.opencode.provider}/{config.opencode.model}</strong><span>حالت</span><strong>{config.opencode.autoDiscover ? 'کشف خودکار سرویس محلی' : config.opencode.baseUrl}</strong></div>}
              {opencode && (
                <div className="wizard-result">
                  <ResultRow ok={opencode.serviceOnline} label="دسترسی به سرویس" detail={opencode.baseUrl} />
                  <ResultRow ok={opencode.authOk} label="احراز هویت" detail={opencode.authOk ? 'تأییدشده' : 'رد شد'} />
                  <ResultRow ok label="نسخه" detail={opencode.version || 'نامشخص'} />
                  <ResultRow ok={opencode.latencyMs !== null} label="تأخیر" detail={`${opencode.latencyMs ?? '—'} میلیثانیه`} />
                  {opencode.error && <div className="inline-error small"><XCircle size={14} /> {opencode.error}</div>}
                </div>
              )}
            </div>
          )}

          {step === 4 && (
            <div className="wizard-content">
              <div className="eyebrow">مرحله ۴ · بررسی مدل</div>
              <h1>مدل DeepSeek V4.1 Flash</h1>
              <p className="wizard-lead">مدل اصلی باید از طرف OpenCode Go در دسترس باشد؛ وگرنه چرخهٔ پژوهش شروع نمیشود.</p>
              <button className="btn btn-primary" onClick={() => void testOpenCode()} disabled={busy !== null}>{busy === 'opencode' ? <Loader2 size={16} className="spin" /> : <Sparkles size={16} />} بررسی مدل</button>
              {opencode && (
                <div className={`model-verify ${opencode.modelAvailable ? 'ok' : 'bad'}`}>
                  <div className="model-verify-icon">{opencode.modelAvailable ? <CheckCircle2 size={26} /> : <XCircle size={26} />}</div>
                  <div><strong>deepseek-v4.1-flash</strong><p>{opencode.modelAvailable ? 'مدل توسط OpenCode Go گزارش شد و آماده است.' : opencode.error || 'مدل در سرویس محلی پیدا نشد.'}</p></div>
                  <Badge tone={opencode.modelAvailable ? 'ok' : 'danger'}>{opencode.modelAvailable ? 'در دسترس' : 'در دسترس نیست'}</Badge>
                </div>
              )}
              <div className="wizard-note"><ShieldCheck size={15} /> جلسات مدل بهصورت فقطخواندنی ساخته میشوند و همهٔ ابزارها برای آن ممنوع است.</div>
            </div>
          )}

          {step === 5 && (
            <div className="wizard-content">
              <div className="eyebrow">مرحله ۵ · کانال خصوصی</div>
              <h1>تلگرام</h1>
              <p className="wizard-lead">با BotFather یک ربات بساز، توکن را وارد کن و شناسهٔ عددی خودت را بگذار. فقط همین شناسه اجازهٔ فرمان دارد.</p>
              <div className="wizard-form">
                <label className="field field-full"><span>توکن ربات</span><input type="password" value={botToken} onChange={e => setBotToken(e.target.value)} placeholder={config?.telegram.hasBotToken ? 'توکن ذخیره شده — برای تغییر وارد کن' : '123456789:AA…'} autoComplete="off" dir="ltr" /></label>
                <label className="field field-full"><span>شناسهٔ عددی مالک</span><input value={ownerId} onChange={e => setOwnerId(e.target.value.replace(/\D/g, ''))} placeholder="مثلاً 123456789" inputMode="numeric" dir="ltr" /></label>
              </div>
              <div className="wizard-actions-row">
                <button className="btn btn-primary" onClick={() => void testTelegram()} disabled={busy !== null || (!botToken.trim() && !config?.telegram.hasBotToken) || !ownerId.trim()}>{busy === 'telegram' ? <Loader2 size={16} className="spin" /> : <Send size={16} />} تست و ارسال پیام</button>
                <button className="btn btn-ghost btn-sm" onClick={() => { setTelegramSkipped(true); toast.push('تلگرام صریحاً رد شد. بعداً از تنظیمات قابل فعالسازی است.', 'info'); }}>رد کردن با هشدار</button>
              </div>
              {telegram && <div className="wizard-result"><ResultRow ok={telegram.ok} label="احراز هویت ربات" detail={telegram.username ? `@${telegram.username}` : telegram.error || 'ناموفق'} /><ResultRow ok={Boolean(telegram.sent?.ok)} label="پیام تست" detail={telegram.sent?.ok ? 'برای مالک ارسال شد' : telegram.sent?.error || 'ارسال نشد'} /></div>}
              {telegramSkipped && <div className="wizard-warning"><TriangleAlert size={16} /><div><strong>تلگرام فعلاً رد شد.</strong><p>دسکتاپ کار میکند، اما کنترل از راه دور و اعلانها تا زمانی که توکن و شناسه ثبت نشده باشند غیرفعال میمانند.</p></div></div>}
              <div className="wizard-note"><Lock size={15} /> توکن رمزنگاریشده ذخیره میشود و دیگر نمایش داده نمیشود. هیچ کلیدی از طریق تلگرام ارسال نمیشود.</div>
            </div>
          )}

          {step === 6 && (
            <div className="wizard-content">
              <div className="eyebrow">مرحله ۶ · خروجی شبکه</div>
              <h1>تشخیص سایفون</h1>
              <p className="wizard-lead">پورتهای محلی سایفون را بررسی میکنیم. تنظیمات سایفون یا جدول مسیریابی سیستم تغییر داده نمیشود.</p>
              <button className="btn btn-primary" onClick={() => void detectProxy()} disabled={busy !== null}>{busy === 'detect' ? <Loader2 size={16} className="spin" /> : <Wifi size={16} />} تشخیص پروکسی محلی</button>
              {detected.length > 0 && (
                <div className="detected-list wizard-detected">
                  {detected.map(item => (
                    <button key={`${item.protocol}-${item.port}`} className={`detected-row ${proxy.port === item.port && proxy.protocol === item.protocol ? 'selected' : ''}`} onClick={() => setProxy({ protocol: item.protocol, host: item.host, port: item.port })}>
                      <span className="detected-proto">{item.protocol}</span><span className="detected-addr">{item.host}:{item.port}</span><span className="detected-latency">{item.latencyMs} ms</span>
                      {proxy.port === item.port && proxy.protocol === item.protocol ? <CheckCircle2 size={15} /> : <ChevronLeft size={14} />}
                    </button>
                  ))}
                </div>
              )}
              <div className="wizard-form row-3">
                <label className="field"><span>پروتکل</span><select value={proxy.protocol} onChange={e => setProxy(p => ({ ...p, protocol: e.target.value as 'http' | 'socks5' }))}><option value="http">HTTP</option><option value="socks5">SOCKS5</option></select></label>
                <label className="field"><span>هاست</span><input value={proxy.host} onChange={e => setProxy(p => ({ ...p, host: e.target.value }))} dir="ltr" /></label>
                <label className="field"><span>پورت</span><input type="number" value={proxy.port} onChange={e => setProxy(p => ({ ...p, port: Number(e.target.value) }))} dir="ltr" /></label>
              </div>
              <button className="btn btn-ghost" onClick={() => void applyProxy()} disabled={busy !== null}>{busy === 'proxy' ? <Loader2 size={15} className="spin" /> : <Network size={15} />} ذخیره و تست این پورت</button>
              {health && <div className="wizard-result"><ResultRow ok={health.ok} label="سلامت پروکسی" detail={health.ok ? `${health.latencyMs} ms · IP خروج ${health.exitIp}` : health.error || 'در دسترس نیست'} /></div>}
              <div className="wizard-note"><ShieldCheck size={15} /> مایکت و کافهبازار میتوانند مستقیم باشند؛ بقیهٔ ترافیک بهصورت fail-closed از پروکسی عبور میکند.</div>
            </div>
          )}

          {step === 7 && (
            <div className="wizard-content">
              <div className="eyebrow">مرحله ۷ · اثبات اتصال</div>
              <h1>تست شبکه و نشتی</h1>
              <p className="wizard-lead">این مرحله واقعاً درخواست میفرستد: IP خروجی از پروکسی، مقایسه با اتصال مستقیم، و درخواست با پروکسی مرده که باید حتماً شکست بخورد.</p>
              <button className="btn btn-primary" onClick={() => void testNetwork()} disabled={busy !== null}>{busy === 'leak' ? <Loader2 size={16} className="spin" /> : <ShieldCheck size={16} />} اجرای تست اتصال و نشتی</button>
              {leak && (
                <div className={`leak-result wizard-leak ${leak.passed ? 'passed' : 'failed'}`}>
                  <div className="leak-head">{leak.passed ? <CheckCircle2 size={18} /> : <TriangleAlert size={18} />}<strong>{leak.passed ? 'تأیید fail-closed' : 'نیاز به بررسی'}</strong></div>
                  <div className="leak-grid">
                    <div><span>IP پروکسی</span><strong className="mono">{leak.proxiedExitIp || '—'}</strong></div>
                    <div><span>IP مستقیم</span><strong className="mono">{leak.directExitIp || '—'}</strong></div>
                    <div><span>خروجی متفاوت</span><strong>{leak.distinctExitIps === null ? 'نامشخص' : leak.distinctExitIps ? 'بله' : 'نه'}</strong></div>
                    <div><span>بدون fallback</span><strong>{leak.noSilentFallback ? 'بله' : 'نه'}</strong></div>
                  </div>
                  {leak.notes.map((n, i) => <p className="leak-note" key={i}>{n}</p>)}
                </div>
              )}
              {!leak && !busy && <div className="wizard-placeholder"><ShieldCheck size={24} /><p>تا انجام تست واقعی fail-closed، مرحلهٔ بعد باز نمیشود.</p></div>}
            </div>
          )}

          {step === 8 && (
            <div className="wizard-content">
              <div className="eyebrow">مرحله ۸ · محافظت از حافظه</div>
              <h1>حدود منابع</h1>
              <p className="wizard-lead">پیشفرضها برای ماشین ۴ گیگابایتی امن هستند. هشدار فعالیت پسزمینه را کم میکند؛ وضعیت بحرانی تسک سنگین را متوقف میکند.</p>
              <div className="wizard-form row-3">
                <label className="field"><span>هشدار زیر (MB)</span><input type="number" value={limits.warningAvailableMb} onChange={e => setLimits(l => ({ ...l, warningAvailableMb: Number(e.target.value) }))} dir="ltr" /></label>
                <label className="field"><span>بحرانی زیر (MB)</span><input type="number" value={limits.criticalAvailableMb} onChange={e => setLimits(l => ({ ...l, criticalAvailableMb: Number(e.target.value) }))} dir="ltr" /></label>
                <label className="field"><span>بازیابی بالای (MB)</span><input type="number" value={limits.recoveryAvailableMb} onChange={e => setLimits(l => ({ ...l, recoveryAvailableMb: Number(e.target.value) }))} dir="ltr" /></label>
              </div>
              <div className="wizard-info"><span>همزمانی پژوهش</span><strong>یک تسک سنگین</strong><span>مرورگر</span><strong>یک پروفایل پایا</strong><span>مدل محلی</span><strong>ندارد</strong></div>
              <button className="btn btn-ghost" onClick={() => void saveLimits()} disabled={busy !== null}>{busy === 'limits' ? <Loader2 size={15} className="spin" /> : <MemoryStick size={15} />} ذخیرهٔ محدودیتها</button>
            </div>
          )}

          {step === 9 && (
            <div className="wizard-content">
              <div className="eyebrow">مرحله ۹ · بررسی کامل</div>
              <h1>دیاگنوستیک نهایی</h1>
              <p className="wizard-lead">اتصال هوش مصنوعی، سلامت سایفون، عدم نشتی، تلگرام، مرورگر، حافظه و دیسک را کامل بررسی میکنیم.</p>
              <button className="btn btn-primary" onClick={() => void runFullDiagnostics()} disabled={busy !== null}>{busy === 'diagnostics' ? <Loader2 size={16} className="spin" /> : <ShieldCheck size={16} />} اجرای دیاگنوستیک کامل</button>
              {diagnostics && <DiagnosticsPreview diagnostics={diagnostics} />}
            </div>
          )}

          {step === 10 && (
            <div className="wizard-content finish-content">
              <div className="finish-orb"><Rocket size={38} /></div>
              <div className="eyebrow">آماده</div>
              <h1>ثبتنام کامل شد، {ownerName.trim() || 'مالک'}.</h1>
              <p className="wizard-lead">AppFactory آماده است. اولین چرخه نیازهای عمومی را بررسی میکند، لیستینگهای واقعی فروشگاهها را میبیند و گزارش محلی میسازد. اگر شواهد کم باشد، ممکن است کمتر از پنج فرصت — یا حتی هیچ فرصتی — برنگرداند.</p>
              <div className="finish-summary">
                <div><CheckCircle2 size={15} /> OpenCode و DeepSeek تأیید شد</div>
                <div><CheckCircle2 size={15} /> پروکسی سایفون تأیید شد</div>
                <div><CheckCircle2 size={15} /> سیاست fail-closed تست شد</div>
                <div className={telegramSkipped ? 'muted' : ''}>{telegramSkipped ? <TriangleAlert size={15} /> : <CheckCircle2 size={15} />} تلگرام {telegramSkipped ? 'صریحاً رد شد' : 'تأیید شد'}</div>
              </div>
              <div className="wizard-note"><ShieldCheck size={15} /> حالا وارد شو و از شکارچی ایده شروع کن. هیچ گزارشی برای پر کردن صفحه ساخته نمیشود.</div>
            </div>
          )}

          <footer className="wizard-footer">
            <button className="btn btn-ghost" onClick={() => setStep(s => Math.max(1, s - 1))} disabled={step === 1 || busy !== null}><ArrowRight size={15} /> قبلی</button>
            <div className="wizard-dots">{STEPS.map((_, i) => <span key={i} className={i + 1 === step ? 'active' : i + 1 < step ? 'done' : ''} />)}</div>
            {step < 10 ? (
              <button className="btn btn-primary" onClick={() => setStep(s => Math.min(10, s + 1))} disabled={!canNext() || busy !== null}>ادامه <ArrowLeft size={15} /></button>
            ) : (
              <button className="btn btn-primary" onClick={() => void finish()} disabled={busy !== null}>{busy === 'finish' ? <Loader2 size={15} className="spin" /> : <Rocket size={15} />} ورود به AppFactory</button>
            )}
          </footer>
        </main>
      </div>
    </div>
  );
}

function ResultRow({ ok, label, detail }: { ok: boolean; label: string; detail: string }) {
  return <div className={`result-row ${ok ? 'ok' : 'bad'}`}>{ok ? <CheckCircle2 size={16} /> : <XCircle size={16} />}<span>{label}</span><strong>{detail}</strong></div>;
}

function DiagnosticsPreview({ diagnostics }: { diagnostics: Diagnostics }) {
  return (
    <div className="wizard-diag">
      <div className="wizard-diag-summary">
        <Badge tone="ok">{diagnostics.summary.pass} موفق</Badge>
        <Badge tone="warn">{diagnostics.summary.warn} هشدار</Badge>
        <Badge tone="danger">{diagnostics.summary.fail} خطا</Badge>
        <span className="muted small">تولید {formatDate(diagnostics.generatedAt)}</span>
      </div>
      <div className="wizard-diag-grid">
        {diagnostics.checks.map(check => (
          <div className={`wizard-diag-row ${check.status}`} key={check.id}>
            <StatusDot tone={check.status === 'pass' ? 'ok' : check.status === 'fail' ? 'danger' : 'warn'} />
            <div><strong>{check.label}</strong><p>{check.detail}</p></div>
          </div>
        ))}
      </div>
      <div className="wizard-machine">{diagnostics.machine.cpu.model} · {formatMb(diagnostics.machine.memory.totalMb)} RAM · {diagnostics.machine.disk.freeGb} GB آزاد</div>
    </div>
  );
}
