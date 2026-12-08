import React from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { LocaleProvider, StoreProvider } from './store.js';
import './styles.css';

const el = document.getElementById('root');
if (!el) throw new Error('#root missing');

createRoot(el).render(
  <LocaleProvider>
    <StoreProvider>
      <App />
    </StoreProvider>
  </LocaleProvider>,
);

// Service worker caches the app shell only — never API or socket traffic.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  });
}
