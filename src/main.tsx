import { getDarkMode } from './data/devicePrefs';

if (getDarkMode()) {
  document.documentElement.classList.add('dark');
}
import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.tsx'
import './index.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
)
