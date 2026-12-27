import {
  LayoutDashboard, FolderKanban, Lightbulb, Search, Network, ListChecks, GitBranch,
  Smartphone, Wallet, Store, Link2, BarChart3, History, Settings, Menu, X, Bell,
  Sun, Moon, Sparkles, Cpu,
  type LucideIcon,
} from 'lucide-react';
import type { Overview, PageKey } from '../lib/types';
import { relativeTime } from '../lib/format';

export const NAV: Array<{ key: PageKey; label: string; icon: LucideIcon; countKey?: 'projects' | 'ideas' | 'workers' | 'tasks' }> = [
  { key: 'overview', label: 'داشبورد', icon: LayoutDashboard },
  { key: 'projects', label: 'پروژه‌ها', icon: FolderKanban, countKey: 'projects' },
  { key: 'ideas', label: 'ایده‌ها', icon: Lightbulb, countKey: 'ideas' },
  { key: 'research', label: 'پژوهش', icon: Search },
  { key: 'workers', label: 'شبکهٔ ورکرها', icon: Network, countKey: 'workers' },
  { key: 'tasks', label: 'صف وظایف', icon: ListChecks, countKey: 'tasks' },
  { key: 'pipeline', label: 'خط تولید', icon: GitBranch },
  { key: 'applications', label: 'اپلیکیشن‌ها', icon: Smartphone },
  { key: 'monetization', label: 'درآمد و قیمت‌گذاری', icon: Wallet },
  { key: 'myket', label: 'انتشار مایکت', icon: Store },
  { key: 'arion', label: 'یکپارچه‌سازی ARION', icon: Link2 },
  { key: 'analytics', label: 'تحلیل‌ها', icon: BarChart3 },
  { key: 'activity', label: 'تاریخچهٔ فعالیت', icon: History },
  { key: 'settings', label: 'تنظیمات', icon: Settings },
];

export function Sidebar({ page, onNavigate, overview, open, onClose }: {
  page: PageKey;
  onNavigate: (page: PageKey) => void;
  overview: Overview | null;
  open: boolean;
  onClose: () => void;
}) {
  const dist = overview?.distributed;
  const counts: Record<string, number | undefined> = {
    projects: dist?.projects.total,
    ideas: dist?.projects.totalIdeas,
    workers: dist?.workers.online,
    tasks: (dist?.tasks.queued || 0) + (dist?.tasks.running || 0),
  };
  return (
    <>
      {open && <button className="sidebar-scrim" onClick={onClose} aria-label="بستن منو" />}
      <aside className={`sidebar ${open ? 'sidebar-open' : ''}`}>
        <div className="brand">
          <div className="brand-mark">
            <img src="/appfactory-icon.png" alt="AppFactory" />
          </div>
          <div className="brand-copy">
            <div className="brand-name">AppFactory <span className="brand-version">v3.0</span></div>
            <div className="brand-sub">کارخانهٔ خودمختار اپلیکیشن</div>
          </div>
          <button className="icon-button sidebar-close" onClick={onClose} aria-label="بستن"><X size={17} /></button>
        </div>

        <nav className="nav" aria-label="ناوبری اصلی">
          <div className="nav-caption">پلتفرم تولید</div>
          {NAV.map(item => {
            const Icon = item.icon;
            const active = page === item.key;
            const count = item.countKey ? counts[item.countKey] : undefined;
            return (
              <button
                key={item.key}
                className={`nav-item ${active ? 'active' : ''}`}
                onClick={() => { onNavigate(item.key); onClose(); }}
                aria-current={active ? 'page' : undefined}
                title={item.label}
              >
                <span className="nav-icon"><Icon size={16} strokeWidth={1.85} /></span>
                <span className="nav-label">{item.label}</span>
                {!!count && <span className="nav-count">{count}</span>}
                {item.key === 'research' && overview?.research && ['running', 'queued', 'paused'].includes(overview.research.status) && <span className="nav-live" />}
              </button>
            );
          })}
        </nav>

        <div className="sidebar-bottom">
          <div className="neo-arion-card">
            <img src="/arion-banner.jpg" alt="ARION" />
            <b>ARION</b>
            <span>Powered by ARION</span>
          </div>
          <div className="version-line">AppFactory 3.0 · Distributed Network</div>
        </div>
      </aside>
    </>
  );
}

export function Topbar({
  overview, onMenu, onNavigate, search, onSearch, theme, onToggleTheme,
}: {
  overview: Overview | null;
  onMenu: () => void;
  onNavigate: (page: PageKey) => void;
  search: string;
  onSearch: (value: string) => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
}) {
  const owner = overview?.setup.ownerName?.trim() || 'Amiraligrr';
  const dist = overview?.distributed;
  const auto = overview?.autopilot;
  const activeAlerts = (dist?.projects.needsRepair || 0) + (dist?.tasks.failed || 0) + (overview?.deploy?.lastError ? 1 : 0);
  const liveLabel = auto?.enabled ? (auto.state === 'building' ? 'در حال ساخت' : auto.state === 'working' ? 'در حال کار' : 'فعال') : 'متوقف';
  return (
    <header className="topbar">
      <button className="icon-button mobile-menu" onClick={onMenu} aria-label="باز کردن منو"><Menu size={19} /></button>
      <label className="neo-search">
        <Search size={15} />
        <input
          value={search}
          onChange={e => onSearch(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') { onNavigate('projects'); } }}
          placeholder="جستجو در پروژه‌ها، اپ‌ها و ایده‌ها..."
          aria-label="جستجو"
        />
      </label>
      <div className="neo-topbar-actions">
        <span className="neo-live-pill">
          <span className={`neo-dot ${auto?.enabled ? 'online' : 'offline'}`} />
          {liveLabel}
          {dist?.workers.online ? ` · ${dist.workers.online} ورکر آنلاین` : ''}
        </span>
        <button className="neo-icon-btn" onClick={() => onNavigate('activity')} title="رویدادها و هشدارها" aria-label="رویدادها">
          <Bell size={16} />
          {activeAlerts > 0 && <span className="dot" />}
        </button>
        <button className="neo-icon-btn" onClick={onToggleTheme} title={theme === 'dark' ? 'تم روشن' : 'تم تیره'} aria-label="تغییر تم">
          {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
        </button>
        <button className="neo-user" onClick={() => onNavigate('settings')} title="تنظیمات حساب">
          <span className="neo-avatar">{(owner[0] || 'A').toUpperCase()}</span>
          <b>{owner}</b>
        </button>
      </div>
    </header>
  );
}

export function LivePulse({ overview }: { overview: Overview | null }) {
  if (!overview) return null;
  return (
    <div className="neo-row neo-small neo-muted">
      <Cpu size={13} />
      <span>{overview.autopilot?.label || 'در حال آماده‌سازی'}</span>
      <span className="neo-dim">· {relativeTime(overview.autopilot?.updatedAt || Date.now())}</span>
    </div>
  );
}

export { Sparkles };
