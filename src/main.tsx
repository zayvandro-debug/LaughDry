import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Log runtime errors explicitly instead of swallowing quota or application errors silently.
window.addEventListener('error', (e) => {
  const msg = String(e.message || '').toLowerCase();
  const filename = String(e.filename || '').toLowerCase();
  if (
    msg.includes('resizeobserver') ||
    msg.includes('loop completed') ||
    msg.includes('loop limit exceeded') ||
    (filename.includes('@vite/client') && msg.includes('websocket'))
  ) {
    // Browser layout quirk or Vite dev HMR WebSocket disconnect in preview proxy (not an application error)
    e.preventDefault();
    return;
  }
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
    // Vite dev HMR WebSocket is disabled/proxied in AI Studio preview (not an application failure)
    e.preventDefault();
    return;
  }
  console.error('[LaughDry Unhandled Rejection]', e.reason);
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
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

