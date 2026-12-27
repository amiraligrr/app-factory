import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource-variable/vazirmatn';
import App from './App';
import './styles/tokens.css';
import './styles/base.css';
import './styles/components.css';
import './styles/pages.css';
import './styles/wizard.css';
import './styles/rtl.css';
import './styles/liquid-glass.css';
import './styles/neon-dashboard.css';

// Open external links in the system browser when running inside Tauri.
document.addEventListener('click', event => {
  const target = event.target as Element | null;
  const anchor = target?.closest('a');
  if (!anchor) return;
  const href = anchor.getAttribute('href') || '';
  if (!/^https?:\/\//i.test(href)) return;
  if (window.__TAURI_INTERNALS__) {
    event.preventDefault();
    void import('@tauri-apps/api/core').then(({ invoke }) => invoke('open_url', { url: href })).catch(() => undefined);
  }
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
