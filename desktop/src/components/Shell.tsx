import {
  LayoutDashboard, Sparkles, History, Trophy, Send, Wifi, Cpu, Settings, Menu, X, Hammer, Smartphone, Dna, KeyRound,
  type LucideIcon,
} from 'lucide-react';
import type { Overview, PageKey } from '../lib/types';
import { formatMb, formatUptime } from '../lib/format';
import { StatusDot } from './ui';

export const NAV: Array<{ key: PageKey; label: string; icon: LucideIcon }> = [
  { key: 'overview', label: 'نمای کلی', icon: LayoutDashboard },
  { key: 'hunter', label: 'شکارچی ایده', icon: Sparkles },
  { key: 'history', label: 'تاریخچه پژوهش', icon: History },
  { key: 'opportunities', label: 'فرصت‌ها', icon: Trophy },
  { key: 'builds', label: 'کارگاه ساخت', icon: Hammer },
  { key: 'apps', label: 'اپ‌های من', icon: Smartphone },
  { key: 'evolution', label: 'تکامل خودکار', icon: Dna },
  { key: 'requests', label: 'کلیدها و درخواست‌ها', icon: KeyRound },
  { key: 'telegram', label: 'تلگرام', icon: Send },
  { key: 'network', label: 'شبکه', icon: Wifi },
  { key: 'resources', label: 'منابع', icon: Cpu },
  { key: 'settings', label: 'تنظیمات', icon: Settings },
];

export function Sidebar({ page, onNavigate, overview, open, onClose }: {
  page: PageKey;
  onNavigate: (page: PageKey) => void;
  overview: Overview | null;
  open: boolean;
  onClose: () => void;
}) {
  const candidateCount = overview?.stats.candidates || 0;
  const activeBuilds = overview?.buildStats?.active || 0;
  return (
    <>
      {open && <button className="sidebar-scrim" onClick={onClose} aria-label="Close menu" />}
      <aside className={`sidebar ${open ? 'sidebar-open' : ''}`}>
        <div className="brand">
          <div className="brand-mark">
            <Sparkles size={20} strokeWidth={1.7} />
            <span className="brand-orbit" />
          </div>
          <div className="brand-copy">
            <div className="brand-name">AppFactory</div>
            <div className="brand-sub">هوش خودمختار اپلیکیشن</div>
          </div>
          <button className="icon-button sidebar-close" onClick={onClose} aria-label="Close menu"><X size={18} /></button>
        </div>

        <button className="new-research" onClick={() => { onNavigate('hunter'); onClose(); }}>
          <Sparkles size={16} />
          <span>پژوهش جدید</span>
          <span className="key-hint">N</span>
        </button>

        <nav className="nav">
          <div className="nav-caption">میزکار</div>
          {NAV.map(item => {
            const Icon = item.icon;
            const active = page === item.key;
            return (
              <button
                key={item.key}
                className={`nav-item ${active ? 'active' : ''}`}
                onClick={() => { onNavigate(item.key); onClose(); }}
                aria-current={active ? 'page' : undefined}
              >
                <span className="nav-icon"><Icon size={18} strokeWidth={1.8} /></span>
                <span className="nav-label">{item.label}</span>
                {item.key === 'opportunities' && candidateCount > 0 && <span className="nav-count">{candidateCount}</span>}
                {item.key === 'builds' && activeBuilds > 0 && <span className="nav-count">{activeBuilds}</span>}
                {item.key === 'apps' && overview?.buildStats?.completed ? <span className="nav-count">{overview.buildStats.completed}</span> : null}
                {item.key === 'requests' && (overview?.requests?.pending || 0) > 0 && <span className="nav-count">{overview?.requests?.pending}</span>}
                {item.key === 'hunter' && overview?.research && ['running', 'queued', 'paused'].includes(overview.research.status) && (
                  <span className={`nav-live ${overview.research.status}`} />
                )}
              </button>
            );
          })}
        </nav>

        <div className="sidebar-bottom">
          <div className="core-mini">
            <div className="core-mini-head">
              <span className="core-mini-title">سیستم</span>
              <span className="core-mini-uptime">{overview ? formatUptime(overview.core.uptimeSec) : '—'}</span>
            </div>
            <div className="core-mini-row">
              <StatusDot tone={overview?.core.status === 'online' ? 'ok' : 'warn'} pulse />
              <span>هسته</span>
              <span className="core-mini-value">{overview?.core.status === 'online' ? 'فعال' : (overview?.core.status || 'نامشخص')}</span>
            </div>
            <div className="core-mini-row">
              <StatusDot tone={overview?.model.connected ? 'ok' : 'danger'} />
              <span>مدل هوش مصنوعی</span>
              <span className="core-mini-value">{overview?.model.connected ? 'آماده' : 'آفلاین'}</span>
            </div>
            <div className="core-mini-row">
              <StatusDot tone={overview?.network.health?.ok ? 'ok' : 'warn'} />
              <span>سایفون</span>
              <span className="core-mini-value">{overview?.network.health?.ok ? 'سالم' : 'بررسی'}</span>
            </div>
            <div className="core-mini-row">
              <StatusDot tone={overview && overview.resource.level !== 'normal' ? 'warn' : 'ok'} />
              <span>حافظه</span>
              <span className="core-mini-value">{overview ? formatMb(overview.resource.availableMb) : '—'} آزاد</span>
            </div>
          </div>
          <div className="version-line">AppFactory <span>نسخه ۰.۱.۰</span></div>
        </div>
      </aside>
    </>
  );
}

export function Topbar({ title, subtitle, overview, onMenu, onNavigate }: {
  title: string;
  subtitle: string;
  overview: Overview | null;
  onMenu: () => void;
  onNavigate: (page: PageKey) => void;
}) {
  const proxyTone = overview?.network.health?.ok ? 'ok' : 'warn';
  const ramTone = !overview ? 'neutral' : overview.resource.level === 'normal' ? 'ok' : overview.resource.level === 'warning' ? 'warn' : 'danger';
  return (
    <header className="topbar">
      <button className="icon-button mobile-menu" onClick={onMenu} aria-label="Open menu"><Menu size={20} /></button>
      <div className="topbar-titles">
        <h1>{title}</h1>
        <p>{subtitle}</p>
      </div>
      <div className="topbar-chips">
        <button className="chip" onClick={() => onNavigate('resources')} title="مصرف منابع">
          <StatusDot tone={ramTone} />
          <span className="chip-label">رم</span>
          <strong>{overview ? formatMb(overview.resource.availableMb) : '—'}</strong>
          <span className="chip-sub">آزاد</span>
        </button>
        <button className="chip" onClick={() => onNavigate('network')} title="وضعیت شبکه">
          <StatusDot tone={proxyTone} />
          <span className="chip-label">پروکسی</span>
          <strong>{overview?.network.health?.ok ? `${overview.network.health.latencyMs ?? '—'}ms` : 'قطع'}</strong>
        </button>
        <button className="chip chip-model" onClick={() => onNavigate('settings')} title="مدل فعال هوش مصنوعی">
          <span className="model-glyph">DS</span>
          <span className="chip-label">دیپ‌سیک</span>
          <strong>V4.1 Flash</strong>
        </button>
      </div>
    </header>
  );
}
