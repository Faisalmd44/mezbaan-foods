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

// Phase 2b: copy business data into SQLite in the background (Android only).
// localStorage stays the source of truth; see src/data/sqlite/boot.ts.
setTimeout(() => {
  startSqliteMirror().then((status) => console.info('[sqlite] mirror:', status.state));
}, 1500);

