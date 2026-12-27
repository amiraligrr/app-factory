import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Loader2, RefreshCw, Sparkles } from 'lucide-react';
import type { Candidate, Overview, PageKey } from './lib/types';
import { api } from './lib/api';
import { usePolling } from './lib/hooks';
import { ToastProvider, useToast } from './lib/toast';
import { Sidebar, Topbar } from './components/Shell';
import { SetupWizard } from './components/Wizard';
import { Spinner } from './components/ui';

const OverviewPage = lazy(() => import('./pages/Overview'));
const ProjectsPage = lazy(() => import('./pages/Projects'));
const WorkersPage = lazy(() => import('./pages/Workers'));
const TasksPage = lazy(() => import('./pages/Tasks'));
const PipelinePage = lazy(() => import('./pages/Pipeline'));
const MonetizationPage = lazy(() => import('./pages/Monetization'));
const MyketPublishingPage = lazy(() => import('./pages/MyketPublishing'));
const ArionIntegrationsPage = lazy(() => import('./pages/ArionIntegrations'));
const AnalyticsPage = lazy(() => import('./pages/Analytics'));
const ActivityPage = lazy(() => import('./pages/Activity'));
const ResearchHubPage = lazy(() => import('./pages/ResearchHub'));
const HunterPage = lazy(() => import('./pages/Hunter'));
const HistoryPage = lazy(() => import('./pages/History'));
const BuildsPage = lazy(() => import('./pages/Builds'));
const AppsPage = lazy(() => import('./pages/Apps'));
const OpportunitiesPage = lazy(() => import('./pages/Opportunities'));
const TelegramPage = lazy(() => import('./pages/Telegram'));
const NetworkPage = lazy(() => import('./pages/Network'));
const ResourcesPage = lazy(() => import('./pages/Resources'));
const SettingsPage = lazy(() => import('./pages/Settings'));
const EvolutionPage = lazy(() => import('./pages/Evolution'));
const RequestsPage = lazy(() => import('./pages/Requests'));

const PAGE_META: Record<PageKey, { title: string; subtitle: string }> = {
  overview: { title: 'داشبورد', subtitle: 'مرکز فرماندهی کارخانهٔ توزیع‌شدهٔ اپلیکیشن' },
  projects: { title: 'پروژه‌ها', subtitle: 'پروندهٔ کامل پروژه‌ها از ایده تا انتشار' },
  ideas: { title: 'ایده‌ها', subtitle: 'ایده‌های کشف و اعتبارسنجی‌شده' },
  research: { title: 'پژوهش', subtitle: 'کشف پیوستهٔ فرصت بر پایهٔ شواهد واقعی' },
  workers: { title: 'شبکهٔ ورکرها', subtitle: 'کامپیوترهای متصل، ظرفیت و تله‌متری زنده' },
  tasks: { title: 'صف وظایف', subtitle: 'توزیع هوشمند وظایف بین ورکرها' },
  pipeline: { title: 'خط تولید', subtitle: 'از ایده تا انتشار در یک نگاه' },
  applications: { title: 'اپلیکیشن‌ها', subtitle: 'خروجی‌های آمادهٔ نصب و انتشار' },
  monetization: { title: 'درآمد و قیمت‌گذاری', subtitle: 'قیمت‌گذاری هوشمند، IAP و تبلیغات' },
  myket: { title: 'انتشار مایکت', subtitle: 'ارسال و پایش خودکار در مایکت' },
  arion: { title: 'یکپارچه‌سازی ARION', subtitle: 'هویت، تحلیل، تبلیغات و اکوسیستم ARION' },
  analytics: { title: 'تحلیل‌ها', subtitle: 'شاخص‌های کلان تولید و شبکه' },
  activity: { title: 'تاریخچهٔ فعالیت', subtitle: 'رویدادها، ممیزی و تاریخچهٔ کامل' },
  settings: { title: 'تنظیمات', subtitle: 'پیکربندی هسته، مدل، شبکه و یکپارچه‌سازی‌ها' },
  hunter: { title: 'شکارچی ایده', subtitle: 'کشف فرصت بر پایهٔ شواهد واقعی' },
  history: { title: 'تاریخچهٔ پژوهش', subtitle: 'جلسات ماندگار و ردپای ممیزی' },
  builds: { title: 'ساخت اپلیکیشن', subtitle: 'از تأیید فرصت تا APK' },
  apps: { title: 'اپ‌های من', subtitle: 'خروجی‌های آمادهٔ نصب و انتشار' },
  evolution: { title: 'تکامل خودکار', subtitle: 'یادگیری پیوسته و ارتقای کیفیت' },
  requests: { title: 'کلیدها و درخواست‌ها', subtitle: 'کلیدهای API، تپسل و پرداخت درون‌برنامه‌ای' },
  opportunities: { title: 'فرصت‌ها', subtitle: 'ایده‌های امتیازدهی‌شده با منبع قابل بازکردن' },
  telegram: { title: 'تلگرام', subtitle: 'کنترل خصوصی از راه دور' },
  network: { title: 'شبکه و پروکسی', subtitle: 'خروجی سایفون و سیاست fail-closed' },
  resources: { title: 'منابع', subtitle: 'محافظت از حافظه، CPU و پردازش‌ها' },
};

function isPage(value: string): value is PageKey { return value in PAGE_META; }

function App() {
  const toast = useToast();
  const initialHash = window.location.hash.replace(/^#\/?/, '');
  const initialParts = initialHash.split('/');
  const [page, setPage] = useState<PageKey>(isPage(initialParts[0]) ? initialParts[0] : 'overview');
  const [menuOpen, setMenuOpen] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [openCandidateId, setOpenCandidateId] = useState<string | null>(initialParts[0] === 'opportunities' && initialParts[1] ? initialParts[1] : null);
  const [openProjectId, setOpenProjectId] = useState<string | null>(initialParts[0] === 'projects' && initialParts[1] ? initialParts[1] : null);
  const [theme, setTheme] = useState<'dark' | 'light'>(() => (localStorage.getItem('appfactory-theme') === 'light' ? 'light' : 'dark'));
  const { data: overview, error, loading, refresh } = usePolling<Overview>(() => api.get('/overview'), 5000);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    try { localStorage.setItem('appfactory-theme', theme); } catch { /* ignore */ }
  }, [theme]);

  const navigate = (next: PageKey) => {
    setPage(next);
    if (next !== 'projects') setOpenProjectId(null);
    if (next !== 'ideas' && next !== 'opportunities') setOpenCandidateId(null);
    window.location.hash = `/${next}`;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  const openProject = (projectId: string) => {
    setOpenProjectId(projectId);
    setPage('projects');
    window.location.hash = `/projects/${projectId}`;
  };

  useEffect(() => {
    const onHash = () => {
      const parts = window.location.hash.replace(/^#\/?/, '').split('/');
      if (isPage(parts[0])) setPage(parts[0]);
      if (parts[0] === 'opportunities' && parts[1]) setOpenCandidateId(parts[1]);
      if (parts[0] === 'projects' && parts[1]) setOpenProjectId(parts[1]);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable) return;
      if (event.key.toLowerCase() === 'n' && !event.metaKey && !event.ctrlKey && !event.altKey) navigate('research');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (overview && !overview.setup.setupComplete) setWizardOpen(true);
  }, [overview?.setup.setupComplete]);

  const openCandidate = (candidate: Candidate) => {
    setOpenCandidateId(candidate.id);
    setPage('ideas');
    window.location.hash = `/ideas/${candidate.id}`;
  };

  const showWizard = wizardOpen || (overview ? (!overview.setup.setupComplete || !overview.setup.ownerName) : false);
  const pageNode = useMemo(() => {
    switch (page) {
      case 'overview': return <OverviewPage data={overview} loading={loading} error={error} onNavigate={navigate} onOpenCandidate={openCandidate} onOpenProject={openProject} refresh={refresh} />;
      case 'projects': return <ProjectsPage initialProjectId={openProjectId} search={search} refreshOverview={refresh} />;
      case 'ideas': return <OpportunitiesPage initialCandidateId={openCandidateId} clearInitial={() => setOpenCandidateId(null)} refreshOverview={refresh} />;
      case 'research': return <ResearchHubPage overview={overview} refreshOverview={refresh} />;
      case 'workers': return <WorkersPage />;
      case 'tasks': return <TasksPage />;
      case 'pipeline': return <PipelinePage onNavigate={navigate} onOpenProject={openProject} />;
      case 'applications': return <AppsPage />;
      case 'monetization': return <MonetizationPage />;
      case 'myket': return <MyketPublishingPage />;
      case 'arion': return <ArionIntegrationsPage />;
      case 'analytics': return <AnalyticsPage />;
      case 'activity': return <ActivityPage />;
      case 'settings': return <SettingsPage onOpenWizard={() => setWizardOpen(true)} refreshOverview={refresh} onNavigate={navigate} />;
      case 'hunter': return <HunterPage overview={overview} refreshOverview={refresh} />;
      case 'history': return <HistoryPage />;
      case 'builds': return <BuildsPage refreshOverview={refresh} />;
      case 'apps': return <AppsPage />;
      case 'evolution': return <EvolutionPage refreshOverview={refresh} />;
      case 'requests': return <RequestsPage refreshOverview={refresh} />;
      case 'opportunities': return <OpportunitiesPage initialCandidateId={openCandidateId} clearInitial={() => setOpenCandidateId(null)} refreshOverview={refresh} />;
      case 'telegram': return <TelegramPage overview={overview} refreshOverview={refresh} />;
      case 'network': return <NetworkPage />;
      case 'resources': return <ResourcesPage />;
      default: return null;
    }
  }, [page, overview, loading, error, refresh, openCandidateId, openProjectId, search]);

  if (!overview) {
    return (
      <div className="boot-screen">
        <div className="boot-atmosphere" />
        <div className="boot-card glass-card">
          <div className="brand-mark large"><Sparkles size={26} /></div>
          <div className="eyebrow">AUTONOMOUS APP PRODUCTION NETWORK</div>
          <h1>AppFactory</h1>
          {loading ? (
            <div className="boot-loading"><Loader2 size={17} className="spin" /><span>اتصال به هستهٔ مرکزی…</span></div>
          ) : (
            <>
              <div className="boot-error"><AlertTriangle size={18} /><span>{error || 'هستهٔ AppFactory در دسترس نیست.'}</span></div>
              <p className="boot-help">هسته را با <code>./scripts/docker.sh up</code> یا start-windows.ps1 اجرا کن، سپس دوباره تلاش کن.</p>
              <button className="btn btn-primary" onClick={() => void refresh()}><RefreshCw size={15} /> تلاش مجدد</button>
            </>
          )}
        </div>
        <div className="boot-foot">React · Fastify · SQLite · OpenCode · ARION</div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <div className="app-atmosphere" aria-hidden="true"><span className="atmo atmo-a" /><span className="atmo atmo-b" /><span className="atmo atmo-c" /></div>
      <Sidebar page={page} onNavigate={navigate} overview={overview} open={menuOpen} onClose={() => setMenuOpen(false)} />
      <div className="main-shell">
        <Topbar overview={overview} onMenu={() => setMenuOpen(true)} onNavigate={navigate} search={search} onSearch={setSearch} theme={theme} onToggleTheme={() => setTheme(t => t === 'dark' ? 'light' : 'dark')} />
        {error && <div className="global-error"><AlertTriangle size={15} /> {error}<button onClick={() => void refresh()}>تلاش مجدد</button></div>}
        <main className="main-content">
          <Suspense fallback={<div className="page-loading"><Spinner label="بارگذاری رابط کاربری" /></div>}>
            {pageNode}
          </Suspense>
        </main>
      </div>
      {showWizard && (
        <SetupWizard
          initialStep={!overview.setup.ownerName ? 1 : (overview.setup.setupStep || 1)}
          onComplete={() => { setWizardOpen(false); void refresh(); toast.push('راه‌اندازی کامل شد. هسته آماده است.', 'success'); }}
        />
      )}
    </div>
  );
}

export default function Root() {
  return (
    <ToastProvider>
      <App />
    </ToastProvider>
  );
}
