import { useState } from 'react';
import type { Overview } from '../lib/types';
import HunterPage from './Hunter';
import HistoryPage from './History';

export default function ResearchHubPage({ overview, refreshOverview }: { overview: Overview | null; refreshOverview: () => void }) {
  const [tab, setTab] = useState<'hunter' | 'history'>('hunter');
  return (
    <div className="neo-page">
      <div className="neo-page-head">
        <div><h1>پژوهش و کشف ایده</h1><p>پژوهش پیوسته روی مایکت، کافه‌بازار، گوگل‌پلی و منابع وب — با حافظهٔ ماندگار و گزارش‌های مستند</p></div>
      </div>
      <div className="neo-card" style={{ padding: 10 }}>
        <div className="neo-tabs" style={{ marginBottom: 0 }}>
          <button className={`neo-tab ${tab === 'hunter' ? 'active' : ''}`} onClick={() => setTab('hunter')}>شکارچی ایده و شروع پژوهش</button>
          <button className={`neo-tab ${tab === 'history' ? 'active' : ''}`} onClick={() => setTab('history')}>تاریخچهٔ جلسات پژوهش</button>
        </div>
      </div>
      {tab === 'hunter' ? <HunterPage overview={overview} refreshOverview={refreshOverview} /> : <HistoryPage />}
    </div>
  );
}
