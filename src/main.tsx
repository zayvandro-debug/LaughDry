import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import ErrorBoundary from './components/ErrorBoundary.tsx';
import './index.css';
import {SyncMonitorService} from './services/syncMonitorService';

// Log runtime errors explicitly to SyncMonitorService instead of swallowing quota or application errors silently.
window.addEventListener('error', (e) => {
  const msg = String(e.message || '').toLowerCase();
  const filename = String(e.filename || '').toLowerCase();
  if (
    msg.includes('resizeobserver') ||
    msg.includes('loop completed') ||
    msg.includes('loop limit exceeded') ||
    (filename.includes('@vite/client') && msg.includes('websocket'))
  ) {
    e.preventDefault();
    return;
  }
  SyncMonitorService.recordError('window.error', e.error || e.message || 'Unknown error', e.filename || null);
  console.error('[LaughDry Runtime Error]', e.message || e.error || 'Unknown error', {
    filename: e.filename,
    lineno: e.lineno,
    colno: e.colno,
  });
});

window.addEventListener('unhandledrejection', (e) => {
  const reasonMsg = String((e.reason && (e.reason.message || e.reason)) || e.reason || '').toLowerCase();
  const reasonStack = String((e.reason && e.reason.stack) || '').toLowerCase();
  if (
    reasonStack.includes('@vite/client') &&
    (reasonMsg.includes('websocket') || reasonMsg.includes('closed without opened'))
  ) {
    e.preventDefault();
    return;
  }
  SyncMonitorService.recordError('unhandledrejection', e.reason);
  console.error('[LaughDry Unhandled Rejection]', e.reason);
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);

// Register Progressive Web App (PWA) Service Worker
if ('serviceWorker' in navigator && (import.meta as any).env?.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js')
      .then((registration) => {
        console.log('LaughDry Service Worker registered successfully with scope:', registration.scope);
      })
      .catch((error) => {
        console.error('LaughDry Service Worker registration failed:', error);
      });
  });
}

