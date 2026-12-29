import { getDarkMode } from './data/devicePrefs';

if (getDarkMode()) {
  document.documentElement.classList.add('dark');
}
import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.tsx'
import './index.css'
import { startSqliteStore } from './data/sqlite/boot'

function renderApp() {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  )
}

/**
 * Shown only when SQLite cannot be opened AND the phone's older localStorage
 * copy is known to be out of date: starting anyway could show or overwrite
 * old data. Plain safety message, not part of the app's designed screens.
 */
function renderBlocked(reason: string) {
  const root = document.getElementById('root')!;
  root.innerHTML = '';
  const box = document.createElement('div');
  box.style.cssText = 'max-width:420px;margin:15vh auto;padding:24px;font-family:"Plus Jakarta Sans",sans-serif;color:#1E1E24;text-align:center';
  const title = document.createElement('h1');
  title.style.cssText = 'font-size:18px;font-weight:700;margin-bottom:8px';
  title.textContent = 'MEZBAAN could not open its data safely';
  const text = document.createElement('p');
  text.style.cssText = 'font-size:13px;color:#6B6B75;margin-bottom:16px';
  text.textContent = 'Your data is safe in the app database. Please close the app fully and open it again. If this keeps happening, do not uninstall the app (that deletes its data); share this message with support.';
  const detail = document.createElement('p');
  detail.style.cssText = 'font-size:11px;color:#6B6B75;margin-bottom:20px;word-break:break-word';
  detail.textContent = `Reason: ${reason}`;
  const btn = document.createElement('button');
  btn.style.cssText = 'background:#FF6B35;color:#fff;border:0;border-radius:12px;padding:10px 18px;font-weight:600;font-size:13px';
  btn.textContent = 'Try again';
  btn.onclick = () => window.location.reload();
  box.append(title, text, detail, btn);
  root.append(box);
}

// SQLite is the main store on Android (Phase 2d): open it before the first
// screen so the app never shows an out-of-date copy. In the browser this
// resolves immediately. See src/data/sqlite/boot.ts.
startSqliteStore().then((r) => {
  console.info('[sqlite] start:', r.outcome, r.reason ?? '', r.reads ? `(${r.reads.loadMs} ms, ${r.reads.keysLoaded} keys)` : '');
  if (r.outcome === 'blocked') renderBlocked(r.reason || 'unknown');
  else renderApp();
});
