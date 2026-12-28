import React from 'react';
import ReactDOM from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import { App } from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { pushClientLog } from './utils/logStore';
import './index.css';

if (typeof window !== 'undefined') {
  window.addEventListener('error', (event) => {
    const msg = String(event.message || '').trim();
    // Ignore opaque cross-origin "Script error." emitted by third-party embeds or extensions
    if (msg === 'Script error.' || msg === 'Script error') {
      event.preventDefault();
      return;
    }
    pushClientLog({
      source: 'client',
      level: 'error',
      stage: 'اجرای مرورگر',
      title: 'خطای جاوااسکریپت در کلاینت',
      detail: `${msg || 'خطای ناشناخته'}${event.filename ? `\nفایل: ${event.filename}:${event.lineno || 0}` : ''}`,
      suggestion: 'اگر این خطا تکرار شد، آن را از صفحه لاگ زنده به چت‌بات هوش مصنوعی ارسال کنید.',
    });
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const msg =
      reason instanceof Error
        ? reason.message
        : typeof reason === 'string'
          ? reason
          : 'وعده (Promise) بدون مدیریت با خطا مواجه شد.';
    if (msg.includes('SendBeforeConnectError') || msg.includes('WebSocket')) {
      event.preventDefault();
      return;
    }
    pushClientLog({
      source: 'client',
      level: 'error',
      stage: 'اجرای مرورگر',
      title: 'درخواست ناموفق یا خطای ناهمگام',
      detail: msg,
    });
  });
}

if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
  let inIframe = false;
  try {
    inIframe = window.self !== window.top;
  } catch {
    inIframe = true;
  }
  registerSW({
    immediate: true,
    onRegisterError(err) {
      if (inIframe) return;
      pushClientLog({
        source: 'client',
        level: 'warning',
        stage: 'سرویس‌ورکر PWA',
        title: 'ثبت سرویس‌ورکر انجام نشد',
        detail: err instanceof Error ? err.message : 'ثبت سرویس‌ورکر در این مرورگر/قاب مسدود است.',
      });
    },
  });
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
