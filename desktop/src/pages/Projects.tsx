import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight, BadgeCheck, CheckCircle2, ChevronLeft, Clock3, Code2, Cpu,
  ExternalLink, FolderKanban, GitBranch, Layers, Palette, RefreshCw, Rocket, Search,
  ShieldCheck, Smartphone, Sparkles, Store, Users, Wallet, X, Zap,
} from 'lucide-react';
import type { ProjectDetail, ProjectRecord } from '../lib/types';
import { api } from '../lib/api';
import { usePolling } from '../lib/hooks';
import { relativeTime } from '../lib/format';
import { useToast } from '../lib/toast';
import { statusFa, statusTone, toman } from './Overview';

const ROLE_FA: Record<string, string> = {
  idea_validation: 'اعتبارسنجی ایده', product_planning: 'برنامه‌ریزی محصول', android_development: 'ساخت اندروید',
  qa_testing: 'تست و کیفیت', monetization_setup: 'درآمد و قیمت', market_research: 'پژوهش بازار',
  store_publishing: 'انتشار فروشگاه', ui_ux_design: 'طراحی UI/UX', screenshot_generation: 'اسکرین‌شات',
  content_generation: 'تولید محتوا', maintenance: 'نگهداری', backend_development: 'توسعه بک‌اند', idea_discovery: 'کشف ایده',
};

export function roleFa(role: string): string { return ROLE_FA[role] || role; }

function formatJson(obj: unknown): string {
  try { return JSON.stringify(obj ?? {}, null, 2); } catch { return '{}'; }
}

function ProjectDetailView({ id, onBack }: { id: string; onBack: () => void }) {
  const { data, error, refresh, loading } = usePolling<{ project: ProjectDetail }>(() => api.get(`/projects/${encodeURIComponent(id)}`), 5000);
  const project = data?.project;
  if (loading && !project) return <div className="page-loading"><RefreshCw size={16} className="spin" /> بارگذاری پروژه…</div>;
  if (error || !project) return <div className="inline-error">{error || 'پروژه پیدا نشد'} <button className="neo-btn sm" onClick={onBack}>بازگشت</button></div>;
  const palette = Array.isArray(project.design.palette) ? project.design.palette as string[] : [];
  const pricing = project.pricing as Record<string, unknown>;
  const checks = Array.isArray(project.qa.checks) ? project.qa.checks as Array<Record<string, unknown>> : [];
  const qaPassed = project.qa.status === 'passed';
  return (
    <div className="neo-page">
      <div className="neo-page-head">
        <div className="neo-row" style={{ alignItems: 'flex-start', gap: 12 }}>
          <button className="neo-icon-btn" onClick={onBack} aria-label="بازگشت"><ArrowRight size={16} /></button>
          <span className="neo-app-icon lg" style={{ ['--icon-a' as string]: palette[0] || '#8b5cf6', ['--icon-b' as string]: palette[1] || '#0ea5e9' }}>{project.appName?.[0] || 'A'}</span>
          <div>
            <h1 style={{ fontSize: 22, fontWeight: 720 }}>{project.appName || project.title}</h1>
            <div className="neo-row neo-small neo-muted" style={{ marginTop: 4 }}>
              <span className="neo-code">{project.packageName || 'package pending'}</span>
              <span className={`neo-pill ${statusTone(project.status)}`}>{statusFa(project.status)}</span>
              <span className="neo-pill info">نسخه {project.version}</span>
              {project.sourceNodeId && <span className="neo-pill"><Cpu size={10} /> {project.sourceNodeId}</span>}
              {!!project.score && <span className="neo-pill">امتیاز {project.score}</span>}
            </div>
          </div>
        </div>
        <div className="neo-page-actions">
          <button className="neo-btn sm" onClick={() => void refresh()}><RefreshCw size={13} /> به‌روزرسانی</button>
          {!!project.packageName && <button className="neo-btn sm" onClick={() => window.open(`https://myket.ir/app/${encodeURIComponent(project.packageName)}`, '_blank')}><ExternalLink size={13} /> صفحهٔ مایکت</button>}
        </div>
      </div>

      <div className="neo-detail-grid">
        <div className="neo-col">
          <section className="neo-card">
            <div className="neo-card-head"><h3><Sparkles size={16} /> شناسنامهٔ محصول</h3></div>
            <div className="neo-form-grid">
              <div>
                <div className="neo-small neo-dim" style={{ marginBottom: 4 }}>ایدهٔ اصلی</div>
                <p style={{ fontSize: 12, lineHeight: 1.9 }}>{project.originalIdea || project.title || '—'}</p>
                {project.problem && <p className="neo-small neo-muted" style={{ marginTop: 6 }}><b>مسئله:</b> {project.problem}</p>}
              </div>
              <div>
                <div className="neo-small neo-dim" style={{ marginBottom: 4 }}>ایدهٔ بهبودیافته / راهکار نهایی</div>
                <p style={{ fontSize: 12, lineHeight: 1.9 }}>{project.improvedIdea || project.solution || '—'}</p>
                {project.targetAudience && <p className="neo-small neo-muted" style={{ marginTop: 6 }}><b>مخاطب:</b> {project.targetAudience}</p>}
              </div>
            </div>
            {!!project.features.length && (
              <div style={{ marginTop: 12 }}>
                <div className="neo-small neo-dim" style={{ marginBottom: 6 }}>قابلیت‌های محصول ({project.features.length})</div>
                <div className="neo-chip-list">{project.features.slice(0, 18).map((f, i) => <span className="neo-tag" key={i}>{f}</span>)}</div>
              </div>
            )}
          </section>

          <section className="neo-card">
            <div className="neo-card-head"><h3><Palette size={16} /> هویت طراحی و تجربهٔ کاربری</h3></div>
            <div className="neo-row" style={{ marginBottom: 10 }}>
              {palette.map((c, i) => <span key={i} className="neo-pill" style={{ gap: 6 }}><i style={{ width: 10, height: 10, borderRadius: 3, background: c, display: 'inline-block' }} />{c}</span>)}
              {!!project.design.themeId && <span className="neo-pill info">{String(project.design.themeId)}</span>}
              {!!project.design.designDirection && <span className="neo-small neo-muted">{String(project.design.designDirection)}</span>}
            </div>
            <pre className="neo-pre">{formatJson(project.design.designDNA || {})}</pre>
          </section>

          <section className="neo-card">
            <div className="neo-card-head">
              <h3><ShieldCheck size={16} /> کنترل کیفیت (QA)</h3>
              <span className={`neo-pill ${qaPassed ? 'ok' : project.qa.status ? 'bad' : 'warn'}`}>{qaPassed ? 'قبول' : project.qa.status === 'failed' ? 'نیاز به تعمیر' : 'در انتظار'}</span>
            </div>
            {checks.length > 0 ? (
              <div className="neo-check-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 7 }}>
                {checks.map((c, i) => (
                  <div key={i} className="neo-row" style={{ padding: '7px 9px', borderRadius: 10, border: '1px solid var(--stroke)', background: 'var(--panel-soft)', justifyContent: 'space-between' }}>
                    <span className="neo-small">{String(c.label || c.id)}</span>
                    <span className={`neo-pill ${c.pass ? 'ok' : 'bad'}`}>{c.pass ? 'پاس' : 'خطا'}</span>
                  </div>
                ))}
              </div>
            ) : <div className="neo-small neo-muted">{String(project.qa.summary || 'گزارش کیفیت هنوز ثبت نشده است.')}</div>}
            {!!project.qaReports?.length && (
              <div style={{ marginTop: 10 }}>
                <div className="neo-small neo-dim" style={{ marginBottom: 4 }}>گزارش‌های QA ({project.qaReports.length})</div>
                {project.qaReports.slice(0, 5).map(r => (
                  <div key={r.id} className="neo-row neo-small" style={{ justifyContent: 'space-between', padding: '6px 0', borderTop: '1px solid var(--stroke)' }}>
                    <span className={`neo-pill ${r.status === 'passed' ? 'ok' : 'bad'}`}>{r.status === 'passed' ? 'قبول' : 'رد'}</span>
                    <span className="neo-muted" style={{ flex: 1 }}>{r.summary || r.workerId || '—'}</span>
                    <span className="neo-dim">{relativeTime(r.createdAt)}</span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="neo-card">
            <div className="neo-card-head"><h3><Wallet size={16} /> درآمد، قیمت و محصولات</h3></div>
            <div className="neo-row" style={{ marginBottom: 8 }}>
              <span className="neo-pill ok">{Number(pricing.priceToman) ? `${Number(pricing.priceToman).toLocaleString('fa-IR')} تومان` : 'قیمت‌گذاری نشده'}</span>
              {!!pricing.strategy && <span className="neo-pill info">{String(pricing.strategy)}</span>}
              {pricing.adSupported !== undefined && <span className="neo-pill">{pricing.adSupported ? 'تبلیغات فعال' : 'بدون تبلیغ'}</span>}
            </div>
            {!!pricing.reason && <p className="neo-small neo-muted" style={{ lineHeight: 1.9 }}>{String(pricing.reason)}</p>}
            {Array.isArray(pricing.premiumFeatures) && !!pricing.premiumFeatures.length && (
              <div className="neo-chip-list" style={{ marginTop: 8 }}>{(pricing.premiumFeatures as string[]).map((f, i) => <span key={i} className="neo-tag">{f}</span>)}</div>
            )}
            <pre className="neo-pre" style={{ marginTop: 10 }}>{formatJson({ monetization: project.monetization, pricing })}</pre>
          </section>

          <section className="neo-card">
            <div className="neo-card-head"><h3><Clock3 size={16} /> تایم‌لاین پروژه</h3><span className="neo-small neo-dim">{project.events?.length || 0} رویداد</span></div>
            {project.events?.length ? (
              <div className="neo-timeline">
                {project.events.slice(0, 30).map(ev => (
                  <div key={ev.id} className="neo-timeline-item">
                    <span className="neo-timeline-dot" />
                    <div style={{ flex: 1 }}>
                      <div className="neo-small" style={{ color: 'var(--text-soft)' }}>{ev.message}</div>
                      <div className="neo-small neo-dim">{relativeTime(ev.ts)} · {ev.nodeId} {ev.stage ? `· ${ev.stage}` : ''}</div>
                    </div>
                  </div>
                ))}
              </div>
            ) : <div className="neo-small neo-muted">هنوز رویدادی ثبت نشده است.</div>}
          </section>
        </div>

        <div className="neo-col">
          <section className="neo-card">
            <div className="neo-card-head"><h3><GitBranch size={16} /> وظایف شبکه</h3><span className="neo-small neo-dim">{project.tasks?.length || 0}</span></div>
            {project.tasks?.length ? project.tasks.slice(0, 12).map(t => (
              <div key={t.id} style={{ padding: '7px 0', borderTop: '1px solid var(--stroke)' }}>
                <div className="neo-between">
                  <span className="neo-small" style={{ fontWeight: 600 }}>{t.title}</span>
                  <span className={`neo-pill ${statusTone(t.status)}`}>{statusFa(t.status)}</span>
                </div>
                <div className="neo-small neo-dim" style={{ marginTop: 3 }}>{roleFa(t.role)} · {t.workerName || t.workerId || 'بدون ورکر'} · {t.progress}%</div>
                {!!t.error && <div className="neo-small" style={{ color: 'var(--red)', marginTop: 3 }}>{t.error.slice(0, 140)}</div>}
              </div>
            )) : <div className="neo-small neo-muted">وظیفه‌ای ثبت نشده است.</div>}
          </section>

          <section className="neo-card">
            <div className="neo-card-head"><h3><Store size={16} /> مایکت</h3><span className={`neo-pill ${statusTone(String(project.myket?.status || project.status))}`}>{statusFa(String(project.myket?.status || project.status))}</span></div>
            <dl className="neo-kv">
              <dt>لینک مایکت</dt><dd>{project.myket?.myketUrl ? <a href={String(project.myket.myketUrl)} target="_blank" rel="noreferrer">{String(project.myket.myketUrl)}</a> : '—'}</dd>
              <dt>مرحلهٔ انتشار</dt><dd>{String(project.myket?.deployStage || '—')}</dd>
              <dt>خطای انتشار</dt><dd>{String(project.myket?.deployError || project.myket?.error || '—')}</dd>
            </dl>
          </section>

          <section className="neo-card">
            <div className="neo-card-head"><h3><BadgeCheck size={16} /> ARION</h3><span className={`neo-pill ${project.arion?.connectionStatus === 'connected' ? 'ok' : 'warn'}`}>{project.arion?.connectionStatus === 'connected' ? 'متصل' : 'نامشخص'}</span></div>
            <dl className="neo-kv">
              <dt>App ID</dt><dd className="neo-code">{String(project.arion?.appId || '—')}</dd>
              <dt>Redirect</dt><dd className="neo-code">{String(project.arion?.redirectUri || '—')}</dd>
              <dt>Schema</dt><dd>{String(project.arion?.schemaName || 'app_action')}</dd>
            </dl>
            <pre className="neo-pre" style={{ marginTop: 8 }}>{formatJson({ arion: project.arion, myket: project.myket })}</pre>
          </section>

          <section className="neo-card">
            <div className="neo-card-head"><h3><Users size={16} /> ورکرها و خروجی‌ها</h3></div>
            <div className="neo-chip-list" style={{ marginBottom: 8 }}>{(project.workers || []).map(w => <span key={w} className="neo-tag">{w}</span>)}</div>
            {!!project.workspaceRef && <div className="neo-small neo-muted" style={{ wordBreak: 'break-all' }}><Code2 size={12} /> {project.workspaceRef}</div>}
            <div className="neo-small neo-dim" style={{ marginTop: 6 }}>اسکرین‌شات‌ها: {project.screenshots?.length || 0} · خروجی‌ها: {project.artifactRefs?.length || 0}</div>
            {!!project.screenshots?.length && (
              <div className="neo-screenshot-grid" style={{ marginTop: 8 }}>
                {project.screenshots.slice(0, 10).map((s, i) => <div key={i} className="neo-screenshot" title={String(s.path || s.name || '')}>{String(s.name || s.path || `shot ${i + 1}`)}</div>)}
              </div>
            )}
            {!!project.artifactRefs?.length && (
              <div style={{ marginTop: 8 }}>
                {project.artifactRefs.slice(0, 8).map((a, i) => <div key={i} className="neo-small neo-muted" style={{ wordBreak: 'break-all' }}>{String(a.kind || '')}: {String(a.path || a.name || '')}</div>)}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

export default function ProjectsPage({ initialProjectId, search = '', refreshOverview }: { initialProjectId?: string | null; search?: string; refreshOverview?: () => void }) {
  const [selected, setSelected] = useState<string | null>(initialProjectId || null);
  const [q, setQ] = useState(search);
  const [status, setStatus] = useState('');
  useEffect(() => { if (initialProjectId) setSelected(initialProjectId); }, [initialProjectId]);
  useEffect(() => { if (search) setQ(search); }, [search]);
  const query = useMemo(() => {
    const params = new URLSearchParams();
    if (status) params.set('status', status);
    if (q.trim()) params.set('search', q.trim());
    return params.toString() ? `?${params.toString()}` : '';
  }, [status, q]);
  const { data, error, loading, refresh } = usePolling<{ projects: ProjectRecord[]; stats: Record<string, unknown> }>(() => api.get(`/projects${query}`), 5000);
  if (selected) return <ProjectDetailView id={selected} onBack={() => { setSelected(null); window.location.hash = '/projects'; refreshOverview?.(); }} />;
  const projects = data?.projects || [];
  const statuses = ['', 'idea', 'validated', 'planned', 'building', 'qa_passed', 'ready_for_publish', 'under_review', 'published', 'needs_repair', 'failed'];
  return (
    <div className="neo-page">
      <div className="neo-page-head">
        <div>
          <h1>پروژه‌ها</h1>
          <p>پروندهٔ کامل هر اپ از ایدهٔ اولیه تا انتشار — همگام با همهٔ ورکرهای شبکه</p>
        </div>
        <div className="neo-page-actions">
          <span className="neo-pill info">{projects.length} پروژه</span>
          <button className="neo-btn sm" onClick={() => void refresh()}><RefreshCw size={13} /> به‌روزرسانی</button>
        </div>
      </div>
      <div className="neo-card">
        <div className="neo-toolbar">
          <div className="neo-search" style={{ margin: 0, maxWidth: 320 }}>
            <Search size={14} />
            <input value={q} onChange={e => setQ(e.target.value)} placeholder="جستجو در نام، پکیج یا ایده..." />
            {q && <button onClick={() => setQ('')} aria-label="پاک کردن"><X size={13} /></button>}
          </div>
          <select className="neo-select" value={status} onChange={e => setStatus(e.target.value)}>
            {statuses.map(s => <option key={s} value={s}>{s ? statusFa(s) : 'همهٔ وضعیت‌ها'}</option>)}
          </select>
        </div>
      </div>
      {error && <div className="inline-error">{error}</div>}
      {loading && !data ? <div className="page-loading"><RefreshCw size={16} className="spin" /> بارگذاری پروژه‌ها…</div> : projects.length ? (
        <div className="neo-card">
          <div className="neo-table-wrap">
            <table className="neo-table">
              <thead><tr><th>پروژه</th><th>پکیج</th><th>وضعیت</th><th>امتیاز</th><th>قیمت</th><th>منبع</th><th>به‌روزرسانی</th><th /></tr></thead>
              <tbody>
                {projects.map(p => {
                  const palette = Array.isArray(p.design.palette) ? p.design.palette as string[] : [];
                  return (
                    <tr key={p.id} style={{ cursor: 'pointer' }} onClick={() => setSelected(p.id)}>
                      <td>
                        <div className="neo-row" style={{ flexWrap: 'nowrap' }}>
                          <span className="neo-app-icon" style={{ ['--icon-a' as string]: palette[0] || '#8b5cf6', ['--icon-b' as string]: palette[1] || '#0ea5e9', width: 30, height: 30, flexBasis: 30, fontSize: 12 }}>{p.appName?.[0] || 'A'}</span>
                          <div><div style={{ fontWeight: 600 }}>{p.appName || p.title || 'بدون نام'}</div><div className="neo-small neo-dim">{p.features.length} قابلیت · {p.workers.join('، ') || 'مرکزی'}</div></div>
                        </div>
                      </td>
                      <td><span className="neo-code">{p.packageName || '—'}</span></td>
                      <td><span className={`neo-pill ${statusTone(p.status)}`}>{statusFa(p.status)}</span></td>
                      <td>{p.score || '—'}</td>
                      <td>{Number(p.pricing.priceToman) ? `${toman(Number(p.pricing.priceToman))} تومان` : '—'}</td>
                      <td className="neo-small neo-muted">{p.sourceNodeId}</td>
                      <td className="neo-small neo-muted">{relativeTime(p.updatedAt)}</td>
                      <td><ChevronLeft size={15} /></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="neo-empty"><FolderKanban size={26} /><b>پروژه‌ای پیدا نشد</b><span>با تأیید یک ایده یا اتصال ورکر جدید، اولین پروژه شکل می‌گیرد.</span></div>
      )}
    </div>
  );
}
