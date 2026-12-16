import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import ErrorBoundary from './components/ErrorBoundary.tsx';
import './index.css';

// Proactively unregister any legacy/stale service workers and clear outdated caches
if (typeof window !== 'undefined') {
  try {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.getRegistrations().then((registrations) => {
        for (const registration of registrations) {
          registration.unregister().catch(() => {});
        }
      }).catch(() => {});
    }
    if ('caches' in window) {
      caches.keys().then((keys) => {
        for (const key of keys) {
          caches.delete(key).catch(() => {});
        }
      }).catch(() => {});
    }
  } catch (e) {}

  // One-time schema migration for stale pre-fix local email caches (never touches auth)
  try {
    const CACHE_SCHEMA_VERSION = '2026-12-13-v3';
    if (localStorage.getItem('tg_cache_schema_version') !== CACHE_SCHEMA_VERSION) {
      const keysToClear: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (
          k &&
          (k.startsWith('tg_mail_emails') ||
            k.startsWith('tg_store_emails') ||
            k.startsWith('email_body_cache_'))
        ) {
          keysToClear.push(k);
        }
      }
      for (const k of keysToClear) {
        localStorage.removeItem(k);
      }
      localStorage.setItem('tg_cache_schema_version', CACHE_SCHEMA_VERSION);
    }
  } catch (e) {}
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary fallbackTitle="Tonygists Mail encountered a display error">
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
