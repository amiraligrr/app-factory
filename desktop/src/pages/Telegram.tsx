import { useEffect, useState } from 'react';
import { Bell, Bot, CheckCircle2, Clock3, KeyRound, Loader2, Lock, MessageCircle, RefreshCw, Send, ShieldCheck, TriangleAlert, UserRound } from 'lucide-react';
import type { AppConfig, Overview, TelegramMessage } from '../lib/types';
import { api } from '../lib/api';
import { formatDate } from '../lib/format';
import { usePolling } from '../lib/hooks';
import { useToast } from '../lib/toast';
import { Badge, GlassCard, SectionHeader, Spinner, StatusDot } from '../components/ui';

interface TelegramPayload { status: Overview['telegram']; messages: TelegramMessage[] }
interface ConfigPayload { config: AppConfig }

export default function TelegramPage({ overview, refreshOverview }: { overview: Overview | null; refreshOverview: () => void }) {
  const toast = useToast();
  const { data: telegramData, loading, refresh } = usePolling<TelegramPayload>(() => api.get('/telegram'), 8000);
  const { data: configData } = usePolling<ConfigPayload>(() => api.get('/config'), 30_000);
  const [enabled, setEnabled] = useState(false);
  const [ownerId, setOwnerId] = useState('');
  const [token, setToken] = useState('');
  const [notify, setNotify] = useState({ progress: true, reports: true, errors: true, resources: true, network: true });
  const [initialized, setInitialized] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [testSent, setTestSent] = useState<string | null>(null);

  useEffect(() => {
    if (!configData || initialized) return;
    const tg = configData.config.telegram;
    setEnabled(tg.enabled);
    setOwnerId(tg.ownerUserId);
    setNotify(tg.notify);
    setInitialized(true);
  }, [configData, initialized]);

  const status = telegramData?.status || overview?.telegram;
  const messages = telegramData?.messages || [];

  const save = async (startAfter = false): Promise<boolean> => {
    setBusy('save');
    try {
      const secrets = token.trim() ? { telegramBotToken: token.trim() } : undefined;
      await api.put('/config', { telegram: { enabled: startAfter ? true : enabled, ownerUserId: ownerId.trim(), notify }, ...(secrets ? { secrets } : {}) });
      setToken('');
      toast.push('Telegram settings saved.', 'success');
      refreshOverview();
      window.setTimeout(() => { void refresh(); }, 700);
      if (startAfter) {
        try { await api.post('/telegram/start'); } catch { /* polling loop reports health */ }
        await refresh();
      }
      return true;
    } catch (err) {
      toast.push((err as Error).message, 'error');
      return false;
    } finally { setBusy(null); }
  };

  const test = async () => {
    setBusy('test');
    setTestSent(null);
    try {
      const result = await api.post<{ connection: { ok: boolean; username: string | null; error: string | null }; sent: { ok: boolean; error: string | null } }>('/telegram/test');
      if (result.connection.ok) {
        toast.push(`Bot @${result.connection.username || 'unknown'} authenticated. ${result.sent.ok ? 'Test message delivered.' : `Message failed: ${result.sent.error}`}`, result.sent.ok ? 'success' : 'error');
        setTestSent(result.sent.ok ? 'Test message delivered to the authorized owner.' : result.sent.error);
      } else {
        toast.push(result.connection.error || 'Telegram authentication failed', 'error');
        setTestSent(result.connection.error);
      }
      await refresh();
    } catch (err) {
      toast.push((err as Error).message, 'error');
    } finally { setBusy(null); }
  };

  return (
    <div className="page telegram-page">
      <div className="page-head">
        <div>
          <div className="eyebrow"><span className="eyebrow-line" /> REMOTE CONTROL CHANNEL</div>
          <h2 className="page-hero-title">تلگرام</h2>
          <p className="page-hero-sub">پولینگ طولانی از طریق پروکسی سایفون. بدون IP عمومی، بدون وب‌هوک و بدون ارسال اطلاعات حساس در پیام‌ها.</p>
        </div>
        <div className={`telegram-status-pill ${status?.running ? 'online' : ''}`}>
          <StatusDot tone={status?.running ? 'ok' : status?.configured ? 'warn' : 'neutral'} pulse={status?.running} />
          {status?.running ? 'پولینگ فعال است' : status?.configured ? 'تنظیم‌شده، متوقف' : 'تنظیم نشده'}
        </div>
      </div>

      <div className="telegram-grid">
        <GlassCard className="telegram-status-card">
          <SectionHeader eyebrow="وضعیت ربات" title={status?.botUsername ? `@${status.botUsername}` : 'دستیار خصوصی'} action={<Bot size={19} className="muted-icon" />} />
          <div className="telegram-status-rows">
            <div><span>اتصال</span><strong className={status?.running ? 'text-ok' : 'text-warn'}>{status?.running ? 'فعال' : 'آفلاین'}</strong></div>
            <div><span>مالک مجاز</span><strong>{status?.ownerConfigured ? 'تنظیم‌شده' : 'ثبت نشده'}</strong></div>
            <div><span>به‌روزرسانی دریافتی</span><strong>{status?.updatesReceived ?? 0}</strong></div>
            <div><span>فرمان اجراشده</span><strong>{status?.commandsHandled ?? 0}</strong></div>
            <div><span>آخرین پولینگ</span><strong>{status?.lastPollAt ? formatDate(status.lastPollAt) : 'هرگز'}</strong></div>
            <div><span>خروجی پروکسی</span><strong className="mono small">{status?.proxy || 'http://127.0.0.1:8081'}</strong></div>
          </div>
          {status?.lastError && <div className="inline-warning small"><TriangleAlert size={14} /> {status.lastError}</div>}
          {testSent && <div className="inline-success small"><CheckCircle2 size={14} /> {testSent}</div>}
          <div className="telegram-actions">
            <button className="btn btn-ghost btn-sm" onClick={() => void test()} disabled={busy !== null}>
              {busy === 'test' ? <Loader2 size={14} className="spin" /> : <Send size={14} />} تست و ارسال پیام
            </button>
            <button className="icon-button" onClick={() => void refresh()} title="تازه‌سازی"><RefreshCw size={15} /></button>
          </div>
          <div className="security-note"><Lock size={14} /> فقط شناسهٔ عددی مالک می‌تواند فرمان بدهد. توکن ربات و کلیدهای API هرگز از تلگرام ارسال نمی‌شوند.</div>
        </GlassCard>

        <GlassCard className="telegram-config-card">
          <SectionHeader eyebrow="اتصال" title="پیکربندی ربات" subtitle="با BotFather یک ربات بساز و شناسهٔ عددی خودت را مجاز کن." />
          <div className="form-grid">
            <label className="field field-full">
              <span>توکن ربات</span>
              <div className="input-with-icon"><KeyRound size={15} /><input type="password" value={token} onChange={e => setToken(e.target.value)} placeholder={configData?.config.telegram.hasBotToken ? `ذخیره‌شده ••••${configData.config.telegram.botTokenMasked?.slice(-4) || ''} — برای حفظ مقدار فعلی خالی بگذار` : '123456789:AA…'} autoComplete="off" /></div>
              <small>رمزنگاری‌شده ذخیره می‌شود. رابط هیچ‌وقت توکن ذخیره‌شده را برنمی‌گرداند.</small>
            </label>
            <label className="field">
              <span>شناسهٔ کاربر مجاز</span>
              <div className="input-with-icon"><UserRound size={15} /><input value={ownerId} onChange={e => setOwnerId(e.target.value.replace(/\D/g, ''))} placeholder="e.g. 123456789" inputMode="numeric" /></div>
              <small>شناسه را از ربات بگیر یا از @userinfobot استفاده کن. فقط چت خصوصی.</small>
            </label>
            <div className="field toggle-field">
              <span>فعال‌سازی پولینگ</span>
              <label className="switch-row"><input type="checkbox" checked={enabled} onChange={e => setEnabled(e.target.checked)} /><span className="switch" /><span>{enabled ? 'فعال' : 'غیرفعال'}</span></label>
              <small>تغییرات بعد از ذخیره فوراً اعمال می‌شود.</small>
            </div>
          </div>

          <div className="notify-block">
            <div className="notify-title"><Bell size={15} /> تنظیمات اعلان‌ها</div>
            <div className="notify-grid">
              {Object.entries(notify).map(([key, value]) => (
                <label className="switch-row compact" key={key}>
                  <input type="checkbox" checked={value} onChange={e => setNotify(prev => ({ ...prev, [key]: e.target.checked }))} />
                  <span className="switch" />
                  <span>{key}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="form-actions">
            <button className="btn btn-primary" onClick={() => void save(false)} disabled={busy !== null}>
              {busy === 'save' ? <Loader2 size={15} className="spin" /> : <ShieldCheck size={15} />} Save settings
            </button>
            <button className="btn btn-ghost" onClick={() => void save(true)} disabled={busy !== null || !ownerId || (!token && !configData?.config.telegram.hasBotToken)}>
              <MessageCircle size={15} /> ذخیره و شروع پولینگ
            </button>
          </div>
        </GlassCard>
      </div>

      <GlassCard className="telegram-feed">
        <SectionHeader eyebrow="پیام‌های اخیر" title="گفتگوی مالک" subtitle="۳۰ پیام آخر. مقادیر حساس ذخیره یا نمایش داده نمی‌شوند." action={<Badge tone="purple">{messages.length}</Badge>} />
        {loading && !telegramData ? <Spinner /> : messages.length ? (
          <div className="chat-feed">
            {messages.map(message => (
              <div className={`chat-message ${message.direction === 'out' ? 'out' : 'in'}`} key={message.id}>
                <div className="chat-bubble">
                  <p>{message.text}</p>
                  <span><Clock3 size={11} /> {formatDate(message.ts)}</span>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="rail-empty">هنوز پیامی نیست. ربات را تنظیم کن و از حساب مجاز /start بفرست.</div>
        )}
      </GlassCard>

      <GlassCard className="telegram-help">
        <SectionHeader eyebrow="فرمان‌ها" title="راهنمای کنترل از راه دور" />
        <div className="command-grid">
          {[
            ['/status', 'هسته، مدل، پروکسی، رم و صف'],
            ['/idea', 'خلاصهٔ آخرین فرصت'],
            ['/research [موضوع]', 'شروع چرخهٔ پژوهش واقعی'],
            ['/pause /resume /stop', 'کنترل شکارچی'],
            ['/history · /ideas', 'حافظهٔ پژوهش'],
            ['/network · /ram', 'اتصال و منابع'],
            ['/settings', 'خلاصهٔ پیکربندی با مقادیر پوشیده'],
            ['/report', 'متن کامل گزارش'],
          ].map(([command, description]) => (
            <div className="command-row" key={command}><code>{command}</code><span>{description}</span></div>
          ))}
        </div>
        <div className="security-note"><Lock size={14} /> زبان طبیعی فارسی و انگلیسی پشتیبانی می‌شود. کاربران غیرمجاز رد و ثبت می‌شوند.</div>
      </GlassCard>
    </div>
  );
}
