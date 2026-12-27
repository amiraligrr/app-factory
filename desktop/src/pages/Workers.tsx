import { useState } from 'react';
import {
  Activity, Copy, Cpu, Gauge, HardDrive, KeyRound, Laptop, Network, Plus, RefreshCw,
  RotateCcw, Server, ShieldAlert, Trash2, Wifi, X, Zap,
} from 'lucide-react';
import type { WorkerRecord, ActivityItem } from '../lib/types';
import { api } from '../lib/api';
import { usePolling } from '../lib/hooks';
import { relativeTime } from '../lib/format';
import { useToast } from '../lib/toast';
import { roleFa } from './Projects';

interface WorkerDetail { worker: WorkerRecord; tasks: Array<Record<string, unknown>>; history: Array<{ ts: number; cpuPercent: number; availableMb: number; totalMb: number; opencodeRssMb: number; activeOpencode: number }> }

function MiniChart({ points, tone = '#a78bfa' }: { points: number[]; tone?: string }) {
  const safe = points.length ? points : [0, 0, 0, 0, 0];
  const max = Math.max(1, ...safe);
  const w = 260, h = 54;
  const pts = safe.map((v, i) => `${(i / Math.max(1, safe.length - 1)) * w},${h - (v / max) * (h - 8) - 4}`).join(' ');
  return <svg className="neo-chart" viewBox={`0 0 ${w} ${h}`} style={{ height: 54 }}><polyline points={pts} fill="none" stroke={tone} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" /></svg>;
}

export default function WorkersPage() {
  const toast = useToast();
  const { data, error, loading, refresh } = usePolling<{ workers: WorkerRecord[]; stats: Record<string, unknown> }>(() => api.get('/network/workers'), 4000);
  const { data: enrollment, refresh: refreshEnrollment } = usePolling<{ tokens: Array<Record<string, unknown>> }>(() => api.get('/network/enrollment'), 15000);
  const [addOpen, setAddOpen] = useState(false);
  const [newToken, setNewToken] = useState<{ token: string; label: string; expiresAt: number } | null>(null);
  const [platform, setPlatform] = useState<'windows' | 'linux'>('windows');
  const [label, setLabel] = useState('ورکر جدید');
  const [busy, setBusy] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const { data: detailData } = usePolling<WorkerDetail | null>(() => detailId ? api.get(`/network/workers/${encodeURIComponent(detailId)}`) : Promise.resolve(null), 4000, Boolean(detailId));

  const createEnroll = async () => {
    setBusy('enroll');
    try {
      const res = await api.post<{ token: string; label: string; expiresAt: number }>('/network/enrollment', { label, ttlHours: 24 });
      setNewToken(res);
      void refreshEnrollment();
    } catch (err) { toast.push((err as Error).message, 'error'); }
    finally { setBusy(null); }
  };
  const action = async (key: string, path: string, method: 'post' | 'del' | 'patch' = 'post', body?: unknown) => {
    setBusy(key);
    try {
      const res = method === 'post' ? await api.post<Record<string, unknown>>(path, body || {}) : method === 'del' ? await api.del<Record<string, unknown>>(path) : await api.patch<Record<string, unknown>>(path, body || {});
      if (res?.deviceToken) toast.push(`توکن جدید ساخته شد (فقط همین بار نمایش داده می‌شود): ${String(res.deviceToken).slice(0, 12)}…`, 'success');
      else toast.push('انجام شد.', 'success');
      void refresh();
    } catch (err) { toast.push((err as Error).message, 'error'); }
    finally { setBusy(null); }
  };
  const copy = (text: string) => { void navigator.clipboard?.writeText(text).then(() => toast.push('کپی شد.', 'success')).catch(() => toast.push('کپی ناموفق بود.', 'error')); };

  const workers = data?.workers || [];
  const stats = data?.stats as Record<string, number> | undefined;
  const origin = typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:8088';
  const centralHint = origin.includes('127.0.0.1') || origin.includes('localhost') ? 'http://<آی‌پی-سرور-مرکزی>:8088' : origin;
  const enrollCommand = newToken
    ? platform === 'windows'
      ? `powershell -ExecutionPolicy Bypass -File .\\scripts\\install-worker-windows.ps1 -CentralUrl "${centralHint}" -EnrollmentToken "${newToken.token}" -Name "${label}"`
      : `node scripts/worker-agent.mjs --central "${centralHint}" --enroll "${newToken.token}" --name "${label}"`
    : '';
  const detail = detailData?.worker || null;

  return (
    <div className="neo-page">
      <div className="neo-page-head">
        <div>
          <h1>شبکهٔ ورکرها</h1>
          <p>هر کامپیوتر یک Worker مستقل با OpenCode، Android SDK و ظرفیت اختصاصی است؛ مغز مرکزی کارها را هوشمندانه تقسیم می‌کند.</p>
        </div>
        <div className="neo-page-actions">
          <button className="neo-btn sm" onClick={() => void refresh()}><RefreshCw size={13} /> به‌روزرسانی</button>
          <button className="neo-btn primary" onClick={() => setAddOpen(true)}><Plus size={14} /> افزودن ورکر</button>
        </div>
      </div>

      <div className="neo-stats">
        <div className="neo-stat-card"><div className="neo-stat-top"><span className="neo-stat-icon" style={{ ['--tone' as string]: '#2ee6a6' }}><Wifi size={17} /></span><span className="neo-stat-label">ورکرهای آنلاین</span></div><div className="neo-stat-value">{stats?.online ?? 0} / {stats?.total ?? 0}</div><div className="neo-stat-foot">{stats?.offline || 0} آفلاین · {stats?.revoked || 0} لغوشده</div></div>
        <div className="neo-stat-card"><div className="neo-stat-top"><span className="neo-stat-icon" style={{ ['--tone' as string]: '#38bdf8' }}><Cpu size={17} /></span><span className="neo-stat-label">RAM شبکه</span></div><div className="neo-stat-value">{Math.round((stats?.availableRamMb || 0) / 1024)}GB</div><div className="neo-stat-foot">آزاد از {Math.round((stats?.totalRamMb || 0) / 1024)}GB · مصرف {stats?.ramUsagePercent || 0}%</div></div>
        <div className="neo-stat-card"><div className="neo-stat-top"><span className="neo-stat-icon" style={{ ['--tone' as string]: '#fbbf5a' }}><Zap size={17} /></span><span className="neo-stat-label">ظرفیت ایجنت</span></div><div className="neo-stat-value">{stats?.capacityAgents ?? 0}</div><div className="neo-stat-foot">{stats?.maxOpenCode || 0} اسلات OpenCode · {stats?.activeTasks || 0} تسک فعال</div></div>
        <div className="neo-stat-card"><div className="neo-stat-top"><span className="neo-stat-icon" style={{ ['--tone' as string]: '#a78bfa' }}><Activity size={17} /></span><span className="neo-stat-label">میانگین CPU</span></div><div className="neo-stat-value">{stats?.avgCpuPercent ?? 0}%</div><div className="neo-stat-foot">OpenCode: {stats?.opencodeRssMb || 0} MB · {workers.filter(w => w.online).length ? 'تله‌متری زنده' : 'در انتظار ورکر'}</div></div>
      </div>

      {error && <div className="inline-error">{error}</div>}
      {loading && !data ? <div className="page-loading"><RefreshCw size={16} className="spin" /> بارگذاری ورکرها…</div> : workers.length ? (
        <div className="neo-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))' }}>
          {workers.map(worker => {
            const tel = worker.telemetry as Record<string, unknown>;
            const hw = worker.hardware as Record<string, unknown>;
            const cap = worker.capacity as Record<string, unknown>;
            const total = Number(hw.totalMemMb || tel.totalMemMb || 1);
            const avail = Number(tel.availableMemMb || 0);
            const ramPct = Math.max(0, Math.min(100, Math.round(((total - avail) / total) * 100)));
            const cpu = Math.round(Number(tel.cpuPercent || 0));
            const ring = worker.online ? Math.max(4, Math.round((ramPct + cpu) / 2)) : 0;
            return (
              <div key={worker.id} className="neo-card" style={{ cursor: 'pointer' }} onClick={() => setDetailId(worker.id)}>
                <div className="neo-card-head">
                  <h3>{worker.platform === 'win32' ? <Laptop size={16} /> : <Server size={16} />} {worker.name}</h3>
                  <span className={`neo-pill ${worker.online ? (worker.status === 'busy' ? 'warn' : 'ok') : 'bad'}`}><i className={`neo-dot ${worker.online ? worker.status : 'offline'}`} /> {worker.online ? (worker.status === 'busy' ? 'مشغول' : 'آنلاین') : (worker.revokedAt ? 'لغو دسترسی' : 'آفلاین')}</span>
                </div>
                <div className="neo-system-layout" style={{ gridTemplateColumns: '88px 1fr', gap: 12 }}>
                  <div className="neo-ring" style={{ width: 82, height: 82, ['--ring-value' as string]: ring, ['--ring-color' as string]: ring > 80 ? 'var(--red)' : ring > 60 ? 'var(--amber)' : 'var(--green)' }}>
                    <div className="neo-ring-inner"><strong>{worker.online ? `${ring}%` : '—'}</strong><small>بار کاری</small></div>
                  </div>
                  <div className="neo-system-bars">
                    <div className="neo-bar-row" style={{ gridTemplateColumns: '54px 1fr 36px' }}><span>RAM</span><div className="neo-bar-track"><div className="neo-bar-fill" style={{ width: `${ramPct}%`, ['--bar-color' as string]: '#38bdf8' }} /></div><b>{ramPct}%</b></div>
                    <div className="neo-bar-row" style={{ gridTemplateColumns: '54px 1fr 36px' }}><span>CPU</span><div className="neo-bar-track"><div className="neo-bar-fill" style={{ width: `${cpu}%`, ['--bar-color' as string]: '#a78bfa' }} /></div><b>{cpu}%</b></div>
                    <div className="neo-bar-row" style={{ gridTemplateColumns: '54px 1fr 36px' }}><span>OpenCode</span><div className="neo-bar-track"><div className="neo-bar-fill" style={{ width: `${Math.min(100, (Number(worker.activeOpencode || 0) / Math.max(1, Number(cap.maxOpenCode || 1))) * 100)}%`, ['--bar-color' as string]: '#2ee6a6' }} /></div><b>{worker.activeOpencode || 0}/{Number(cap.maxOpenCode || 0)}</b></div>
                  </div>
                </div>
                <div className="neo-row" style={{ marginTop: 10 }}>
                  <span className="neo-pill">RAM: {Math.round(avail / 1024)}GB آزاد</span>
                  <span className="neo-pill">ساخت: {worker.online ? Number(cap.maxBuilds || 0) : 0} ایجنت</span>
                  <span className="neo-pill info">تست‌شده: {worker.testedMaxOpencode || 0} OpenCode</span>
                  <span className="neo-pill">دیسک: {String(tel.diskFreeGb ?? hw.freeDiskGb ?? '—')}GB</span>
                </div>
                {worker.currentTasks.length > 0 && (
                  <div style={{ marginTop: 9 }}>
                    {worker.currentTasks.map(t => (
                      <div key={t.id} style={{ marginBottom: 5 }}>
                        <div className="neo-between neo-small"><span>{t.title || roleFa(t.role)}</span><span className="neo-dim">{t.progress}%</span></div>
                        <div className="neo-progress"><i style={{ width: `${t.progress}%` }} /></div>
                      </div>
                    ))}
                  </div>
                )}
                <div className="neo-row" style={{ marginTop: 9, justifyContent: 'space-between' }}>
                  <span className="neo-small neo-dim">{worker.roles.length ? worker.roles.slice(0, 4).map(roleFa).join('، ') : 'همهٔ نقش‌ها'} · {worker.lastHeartbeat ? relativeTime(worker.lastHeartbeat) : 'بدون اتصال'}</span>
                  <div className="neo-row" onClick={e => e.stopPropagation()}>
                    <button className="neo-btn sm ghost" title="چرخش توکن" onClick={() => void action(`rot-${worker.id}`, `/network/workers/${worker.id}/rotate-token`)} disabled={busy !== null}><RotateCcw size={12} /></button>
                    {!worker.revokedAt && <button className="neo-btn sm danger" title="لغو دسترسی" onClick={() => void action(`rev-${worker.id}`, `/network/workers/${worker.id}/revoke`)} disabled={busy !== null}><ShieldAlert size={12} /></button>}
                    <button className="neo-btn sm danger" title="حذف" onClick={() => { if (confirm('این ورکر حذف شود؟')) void action(`del-${worker.id}`, `/network/workers/${worker.id}`, 'del'); }} disabled={busy !== null}><Trash2 size={12} /></button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="neo-empty">
          <Network size={28} />
          <b>هنوز ورکری ثبت نشده است</b>
          <span>روی کامپیوتر دوم اسکریپت نصب ورکر را اجرا کن تا این کامپیوتر به شبکهٔ توزیع‌شده بپیوندد. ورکرهای آفلاین هم در این صفحه نگه داشته می‌شوند.</span>
          <button className="neo-btn primary sm" onClick={() => setAddOpen(true)}><Plus size={13} /> ساخت کد ثبت‌نام ورکر</button>
        </div>
      )}

      {enrollment?.tokens?.length ? (
        <section className="neo-card">
          <div className="neo-card-head"><h3><KeyRound size={16} /> کدهای ثبت‌نام</h3><span className="neo-small neo-dim">{enrollment.tokens.length} کد</span></div>
          <div className="neo-table-wrap">
            <table className="neo-table">
              <thead><tr><th>برچسب</th><th>وضعیت</th><th>انقضا</th><th>استفاده‌شده توسط</th><th /></tr></thead>
              <tbody>
                {enrollment.tokens.slice(0, 12).map(t => (
                  <tr key={String(t.id)}>
                    <td>{String(t.label || '—')}</td>
                    <td><span className={`neo-pill ${t.active ? 'ok' : t.usedAt ? 'info' : 'bad'}`}>{t.active ? 'فعال' : t.usedAt ? 'استفاده‌شده' : t.revokedAt ? 'لغو‌شده' : 'منقضی'}</span></td>
                    <td className="neo-small neo-muted">{new Date(Number(t.expiresAt)).toLocaleString('fa-IR')}</td>
                    <td className="neo-code">{String(t.usedBy || '—')}</td>
                    <td>{t.active ? <button className="neo-btn sm danger" onClick={() => void api.del(`/network/enrollment/${String(t.id)}`).then(() => void refreshEnrollment())}>لغو</button> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ) : null}

      {addOpen && (
        <div className="neo-modal-layer" onClick={() => setAddOpen(false)}>
          <div className="neo-modal" onClick={e => e.stopPropagation()}>
            <div className="neo-modal-head"><h2><Network size={18} /> افزودن کامپیوتر به شبکه</h2><button className="neo-icon-btn" onClick={() => setAddOpen(false)}><X size={15} /></button></div>
            <p className="neo-small neo-muted" style={{ lineHeight: 1.9 }}>کد یک‌بارمصرف بساز و روی سیستم دوم اجرا کن. آن سیستم خودش به مرکز وصل می‌شود، ظرفیت OpenCode را اندازه‌گیری می‌کند و کارها را می‌گیرد.</p>
            <div className="neo-form-grid" style={{ marginTop: 10 }}>
              <label className="neo-field"><span>نام ورکر</span><input className="neo-input" value={label} onChange={e => setLabel(e.target.value)} /></label>
              <label className="neo-field"><span>سیستم‌عامل مقصد</span><select className="neo-select" value={platform} onChange={e => setPlatform(e.target.value as 'windows' | 'linux')}><option value="windows">Windows 10/11</option><option value="linux">Linux</option></select></label>
            </div>
            <div className="neo-row" style={{ marginTop: 10 }}>
              <button className="neo-btn primary" onClick={() => void createEnroll()} disabled={busy !== null}>{busy === 'enroll' ? '…' : 'ساخت کد ثبت‌نام یک‌بارمصرف'}</button>
            </div>
            {newToken && (
              <div style={{ marginTop: 12 }}>
                <div className="neo-small neo-muted" style={{ marginBottom: 5 }}>کد ثبت‌نام (فقط یک بار نمایش داده می‌شود؛ تا {new Date(newToken.expiresAt).toLocaleTimeString('fa-IR')} معتبر است):</div>
                <div className="neo-pre" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <span style={{ wordBreak: 'break-all' }}>{newToken.token}</span>
                  <button className="neo-btn sm" onClick={() => copy(newToken.token)}><Copy size={12} /> کپی</button>
                </div>
                <div className="neo-small neo-muted" style={{ margin: '10px 0 5px' }}>دستور اجرا روی سیستم دوم (پوشهٔ پروژه باید clone شده باشد):</div>
                <div className="neo-pre">{enrollCommand}</div>
                <div className="neo-row" style={{ marginTop: 8 }}>
                  <button className="neo-btn sm" onClick={() => copy(enrollCommand)}><Copy size={12} /> کپی دستور</button>
                  <span className="neo-small neo-dim">آدرس <code className="neo-code">{centralHint}</code> را با آدرس قابل‌دسترس سرور مرکزی جایگزین کن.</span>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {detailId && detail && (
        <div className="neo-modal-layer" onClick={() => setDetailId(null)}>
          <div className="neo-modal" onClick={e => e.stopPropagation()}>
            <div className="neo-modal-head"><h2><Server size={18} /> {detail.name}</h2><button className="neo-icon-btn" onClick={() => setDetailId(null)}><X size={15} /></button></div>
            <div className="neo-row" style={{ marginBottom: 10 }}>
              <span className={`neo-pill ${detail.online ? 'ok' : 'bad'}`}>{detail.online ? 'آنلاین' : 'آفلاین'}</span>
              <span className="neo-pill">{detail.osName} {detail.arch}</span>
              <span className="neo-pill">{detail.hostname}</span>
              <span className="neo-pill info">عامل نسخه {detail.agentVersion}</span>
              <span className="neo-small neo-dim">آخرین ضربان: {detail.lastHeartbeat ? relativeTime(detail.lastHeartbeat) : '—'}</span>
            </div>
            <div className="neo-card" style={{ boxShadow: 'none', padding: 10 }}>
              <div className="neo-small neo-dim">مصرف CPU ۶۰ نمونهٔ اخیر</div>
              <MiniChart points={(detailData?.history || []).map(h => h.cpuPercent || 0)} />
            </div>
            <div className="neo-form-grid" style={{ marginTop: 10 }}>
              <div className="neo-card" style={{ boxShadow: 'none' }}>
                <div className="neo-small neo-dim" style={{ marginBottom: 6 }}>سخت‌افزار و ظرفیت</div>
                <dl className="neo-kv">
                  <dt>CPU</dt><dd>{String(detail.hardware.cpuModel || '—')} ({String(detail.hardware.cpuThreads || '—')} رشته)</dd>
                  <dt>RAM کل</dt><dd>{Math.round(Number(detail.hardware.totalMemMb || 0) / 1024)} GB</dd>
                  <dt>حداکثر ساخت</dt><dd>{String(detail.capacity.maxBuilds || '—')}</dd>
                  <dt>OpenCode هم‌زمان</dt><dd>{String(detail.capacity.maxOpenCode || '—')} ({String(detail.capacity.capacitySource || '—')})</dd>
                  <dt>تست واقعی</dt><dd>{detail.testedMaxOpencode ? `${detail.testedMaxOpencode} سشن تست‌شده` : 'انجام نشده'}</dd>
                  <dt>توضیح ظرفیت</dt><dd className="neo-small">{String(detail.capacity.perSessionEstimateMb || '') ? `~${detail.capacity.perSessionEstimateMb}MB به‌ازای هر سشن` : '—'}</dd>
                </dl>
              </div>
              <div className="neo-card" style={{ boxShadow: 'none' }}>
                <div className="neo-small neo-dim" style={{ marginBottom: 6 }}>تله‌متری زنده</div>
                <dl className="neo-kv">
                  <dt>CPU</dt><dd>{Math.round(Number(detail.telemetry.cpuPercent || 0))}%</dd>
                  <dt>RAM آزاد</dt><dd>{Math.round(Number(detail.telemetry.availableMemMb || 0) / 1024)} GB</dd>
                  <dt>OpenCode RSS</dt><dd>{Number(detail.telemetry.opencodeRssMb || 0)} MB ({Number(detail.telemetry.opencodeProcesses || 0)} پروسه)</dd>
                  <dt>دیسک آزاد</dt><dd>{String(detail.telemetry.diskFreeGb ?? '—')} GB</dd>
                  <dt>خطا</dt><dd>{detail.error || '—'}</dd>
                </dl>
                <div className="neo-chip-list" style={{ marginTop: 8 }}>{detail.roles.map(r => <span key={r} className="neo-tag">{roleFa(r)}</span>)}</div>
              </div>
            </div>
            <div className="neo-card" style={{ boxShadow: 'none', marginTop: 10 }}>
              <div className="neo-small neo-dim" style={{ marginBottom: 6 }}>وظایف اخیر این ورکر</div>
              {(detailData?.tasks || []).length ? (detailData!.tasks as Array<Record<string, unknown>>).slice(0, 8).map(t => (
                <div key={String(t.id)} className="neo-row neo-small" style={{ justifyContent: 'space-between', padding: '5px 0', borderTop: '1px solid var(--stroke)' }}>
                  <span>{String(t.title || roleFa(String(t.role)))}</span>
                  <span className={`neo-pill ${String(t.status) === 'done' ? 'ok' : String(t.status) === 'failed' ? 'bad' : 'warn'}`}>{String(t.status)}</span>
                </div>
              )) : <span className="neo-small neo-muted">هنوز وظیفه‌ای اجرا نکرده است.</span>}
            </div>
            <div className="neo-row" style={{ marginTop: 10 }}>
              <button className="neo-btn sm" onClick={() => void action(`rot-${detail.id}`, `/network/workers/${detail.id}/rotate-token`)}><RotateCcw size={12} /> چرخش توکن</button>
              <button className="neo-btn sm" onClick={() => void action(`limit-${detail.id}`, `/network/workers/${detail.id}`, 'patch', { maxAgents: Math.max(1, Number(detail.capacity.maxBuilds || 1) - 1) })}><Gauge size={12} /> کاهش سقف ایجنت</button>
              <button className="neo-btn sm" onClick={() => void action(`limitup-${detail.id}`, `/network/workers/${detail.id}`, 'patch', { maxAgents: Math.min(16, Number(detail.capacity.maxBuilds || 1) + 1) })}><Gauge size={12} /> افزایش سقف ایجنت</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
