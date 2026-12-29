import { getDarkMode } from './data/devicePrefs';

if (getDarkMode()) {
  document.documentElement.classList.add('dark');
}
import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.tsx'
import './index.css'
import { startSqliteMirror } from './data/sqlite/boot'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)

// SQLite (Android only), in the background after first render:
// mirror business data, then read it from SQLite. localStorage is still
// written first as a safety net. See src/data/sqlite/boot.ts.
setTimeout(() => {
  startSqliteMirror().then((r) =>
    console.info('[sqlite] mirror:', r.mirror.state, '| reads from SQLite:', r.reads?.ok ?? false, r.reads ? `(${r.reads.loadMs} ms)` : '')
  );
}, 1500);

