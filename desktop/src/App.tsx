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
  overview: { title: 'نمای کلی', subtitle: 'مرکز فرماندهی پژوهش خودمختار تو' },
  hunter: { title: 'شکارچی ایده', subtitle: 'کشف فرصت بر پایهٔ شواهد واقعی' },
  history: { title: 'تاریخچهٔ پژوهش', subtitle: 'جلسات ماندگار و ردپای ممیزی' },
  builds: { title: 'ساخت اپلیکیشن', subtitle: 'از تأیید فرصت تا APK' },
  apps: { title: 'اپ‌های من', subtitle: 'خروجی‌های آمادهٔ نصب و انتشار' },
  evolution: { title: 'تکامل خودکار', subtitle: 'یادگیری پیوسته و ارتقای پرامپت‌ها، تم‌ها و کیفیت اپ‌ها' },
  requests: { title: 'کلیدها و درخواست‌ها', subtitle: 'صف کلیدهای API، تبلیغات تپسل و خرید درون‌برنامه‌ای' },
  opportunities: { title: 'فرصتها', subtitle: 'ایدههای امتیازدهیشده با منبع قابل بازکردن' },
  telegram: { title: 'تلگرام', subtitle: 'کنترل خصوصی از راه دور با Long Polling' },
  network: { title: 'شبکه', subtitle: 'خروجی سایفون و سیاست fail-closed' },
  resources: { title: 'منابع', subtitle: 'محافظت از حافظه، CPU و پردازشها' },
  settings: { title: 'تنظیمات', subtitle: 'پیکربندی هسته و دادهها' },
};

function isPage(value: string): value is PageKey {
  return value in PAGE_META;
}

function App() {
  const toast = useToast();
  const initialHash = window.location.hash.replace(/^#\/?/, '');
  const initialParts = initialHash.split('/');
  const [page, setPage] = useState<PageKey>(isPage(initialParts[0]) ? initialParts[0] : 'overview');
  const [menuOpen, setMenuOpen] = useState(false);
  const [wizardOpen, setWizardOpen] = useState(false);
  const [openCandidateId, setOpenCandidateId] = useState<string | null>(initialParts[0] === 'opportunities' && initialParts[1] ? initialParts[1] : null);
  const { data: overview, error, loading, refresh } = usePolling<Overview>(() => api.get('/overview'), 6000);

  const navigate = (next: PageKey) => {
    setPage(next);
    window.location.hash = `/${next}`;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  useEffect(() => {
    const onHash = () => {
      const parts = window.location.hash.replace(/^#\/?/, '').split('/');
      if (isPage(parts[0])) setPage(parts[0]);
      if (parts[0] === 'opportunities' && parts[1]) setOpenCandidateId(parts[1]);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable) return;
      if (event.key.toLowerCase() === 'n' && !event.metaKey && !event.ctrlKey && !event.altKey) navigate('hunter');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (overview && !overview.setup.setupComplete) setWizardOpen(true);
  }, [overview?.setup.setupComplete]);

  const openCandidate = (candidate: Candidate) => {
    setOpenCandidateId(candidate.id);
    setPage('opportunities');
    window.location.hash = `/opportunities/${candidate.id}`;
  };

  const meta = PAGE_META[page];
  const showWizard = wizardOpen || (overview ? (!overview.setup.setupComplete || !overview.setup.ownerName) : false);
  const pageNode = useMemo(() => {
    switch (page) {
      case 'overview':
        return <OverviewPage data={overview} loading={loading} error={error} onNavigate={navigate} onOpenCandidate={openCandidate} refresh={refresh} />;
      case 'hunter':
        return <HunterPage overview={overview} refreshOverview={refresh} />;
      case 'history':
        return <HistoryPage />;
      case 'builds':
        return <BuildsPage refreshOverview={refresh} />;
      case 'apps':
        return <AppsPage />;
      case 'evolution':
        return <EvolutionPage refreshOverview={refresh} />;
      case 'requests':
        return <RequestsPage refreshOverview={refresh} />;
      case 'opportunities':
        return <OpportunitiesPage initialCandidateId={openCandidateId} clearInitial={() => setOpenCandidateId(null)} refreshOverview={refresh} />;
      case 'telegram':
        return <TelegramPage overview={overview} refreshOverview={refresh} />;
      case 'network':
        return <NetworkPage />;
      case 'resources':
        return <ResourcesPage />;
      case 'settings':
        return <SettingsPage onOpenWizard={() => setWizardOpen(true)} refreshOverview={refresh} />;
      default:
        return null;
    }
  }, [page, overview, loading, error, refresh, openCandidateId]);

  if (!overview) {
    return (
      <div className="boot-screen">
        <div className="boot-atmosphere" />
        <div className="boot-card glass-card">
          <div className="brand-mark large"><Sparkles size={26} /></div>
          <div className="eyebrow">AUTONOMOUS APP INTELLIGENCE</div>
          <h1>AppFactory</h1>
          {loading ? (
            <div className="boot-loading"><Loader2 size={17} className="spin" /><span>Connecting to the local core…</span></div>
          ) : (
            <>
              <div className="boot-error"><AlertTriangle size={18} /><span>{error || 'The local core is not reachable.'}</span></div>
              <p className="boot-help">Start the backend with <code>./start.sh</code> from the AppFactory folder, then retry. The core binds only to 127.0.0.1.</p>
              <button className="btn btn-primary" onClick={() => void refresh()}><RefreshCw size={15} /> Retry connection</button>
            </>
          )}
        </div>
        <div className="boot-foot">Tauri 2 · React · Fastify · SQLite · OpenCode</div>
      </div>
    );
  }

  return (
    <div className="app-shell">
      <div className="app-atmosphere" aria-hidden="true"><span className="atmo atmo-a" /><span className="atmo atmo-b" /><span className="atmo atmo-c" /></div>
      <Sidebar page={page} onNavigate={navigate} overview={overview} open={menuOpen} onClose={() => setMenuOpen(false)} />
      <div className="main-shell">
        <Topbar title={meta.title} subtitle={meta.subtitle} overview={overview} onMenu={() => setMenuOpen(true)} onNavigate={navigate} />
        {error && <div className="global-error"><AlertTriangle size={15} /> {error}<button onClick={() => void refresh()}>Retry</button></div>}
        <main className="main-content">
          <Suspense fallback={<div className="page-loading"><Spinner label="Loading interface" /></div>}>
            {pageNode}
          </Suspense>
        </main>
      </div>
      {showWizard && (
        <SetupWizard
          initialStep={!overview.setup.ownerName ? 1 : (overview.setup.setupStep || 1)}
          onComplete={() => { setWizardOpen(false); void refresh(); toast.push('Setup complete. The core is ready.', 'success'); }}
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
