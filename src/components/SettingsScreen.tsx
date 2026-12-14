import { getGoogleSheetUrl, setGoogleSheetUrl, syncFullBackupToGoogleSheet, fetchBackupFromGoogleSheet } from '../utils/googleSheetSync';
import React, { useState } from 'react';
import { Staff } from '../types';
import {
  Percent,
  Sliders,
  Printer,
  RotateCcw,
  Info,
  ShieldCheck,
  Check,
  Moon,
  Sun
} from 'lucide-react';
import { exportAppDataJSON, importAppDataJSON,
  getLowStockThreshold,
  saveLowStockThreshold,
  getGstEnabled,
  saveGstEnabled,
  getGstRate,
  saveGstRate,
  getRestaurantGstin,
  saveRestaurantGstin
} from '../data/storage';
import { bluetoothPrinterService } from '../utils/bluetoothPrinterService';

interface SettingsScreenProps {
  currentStaff: Staff;
  onOpenPrinterModal: () => void;
  onResetOfficialMenu: () => void;
}

export const SettingsScreen: React.FC<SettingsScreenProps> = ({
  currentStaff,
  onOpenPrinterModal,
  onResetOfficialMenu
}) => {
  const [gstEnabled, setGstEnabledState] = useState<boolean>(() => getGstEnabled());
  const [gstRate, setGstRateState] = useState<number>(() => getGstRate());
  const [gstRateInput, setGstRateInput] = useState<string>(() => getGstRate().toString());
  const [gstin, setGstin] = useState<string>(() => getRestaurantGstin());
  const [gstinInput, setGstinInput] = useState<string>(() => getRestaurantGstin());
  const [gstinError, setGstinError] = useState<string | null>(null);
  const [lowStockThreshold, setLowStockThresholdState] = useState<number>(() => getLowStockThreshold());
  const [sheetUrlInput, setSheetUrlInput] = useState<string>(() => getGoogleSheetUrl());
  const [isSyncingSheet, setIsSyncingSheet] = useState<boolean>(false);
  const [syncStatus, setSyncStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [savedFeedback, setSavedFeedback] = useState<string | null>(null);
  const [darkMode, setDarkMode] = useState<boolean>(() => localStorage.getItem("mezbaan_dark_mode") === "true");

  const handleToggleDarkMode = () => {
    const next = !darkMode;
    setDarkMode(next);
    localStorage.setItem('mezbaan_dark_mode', String(next));
    if (next) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
    showFeedback(next ? 'Dark Mode enabled for night shift' : 'Light Mode enabled');
  };

  const printerState = bluetoothPrinterService.getState();

  const handleToggleGst = () => {
    const next = !gstEnabled;
    setGstEnabledState(next);
    saveGstEnabled(next);
    localStorage.setItem('mezban_apply_gst', String(next));
    showFeedback(next ? `GST (${gstRate}%) calculation enabled` : 'GST disabled (0%)');
  };

  const handleGstRateChange = (val: string) => {
    setGstRateInput(val);
    const parsed = parseFloat(val);
    if (!isNaN(parsed) && parsed >= 0 && parsed <= 100) {
      setGstRateState(parsed);
      saveGstRate(parsed);
    }
  };

  const handleGstRateBlur = () => {
    const parsed = parseFloat(gstRateInput);
    if (isNaN(parsed) || parsed < 0) {
      setGstRateInput(gstRate.toString());
    } else {
      const clamped = Math.max(0, Math.min(100, Math.round(parsed * 100) / 100));
      setGstRateState(clamped);
      setGstRateInput(clamped.toString());
      saveGstRate(clamped);
      showFeedback(`GST rate updated to ${clamped}%`);
    }
  };

  const handleGstRatePreset = (preset: number) => {
    setGstRateState(preset);
    setGstRateInput(preset.toString());
    saveGstRate(preset);
    showFeedback(`GST rate set to ${preset}%`);
  };

  const handleThresholdChange = (newVal: number) => {
    const clamped = Math.max(1, Math.min(100, newVal));
    setLowStockThresholdState(clamped);
    saveLowStockThreshold(clamped);
    showFeedback(`Low stock warning threshold set to ${clamped} units`);
  };

  const handleSaveGstin = () => {
    if (currentStaff.role !== 'ADMIN') return;
    const trimmed = gstinInput.trim().toUpperCase();

    if (trimmed !== '') {
      const is15AlphaNum = /^[0-9A-Z]{15}$/.test(trimmed);
      if (!is15AlphaNum) {
        setGstinError('GSTIN must be 15 alphanumeric characters (or left blank)');
        return;
      }
    }

    setGstinError(null);
    setGstin(trimmed);
    setGstinInput(trimmed);
    saveRestaurantGstin(trimmed);
    showFeedback(trimmed ? `GSTIN updated to ${trimmed}` : 'GSTIN cleared');
  };

  const handleGstinKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      handleSaveGstin();
    }
  };

  const showFeedback = (msg: string) => {
    setSavedFeedback(msg);
    setTimeout(() => {
      setSavedFeedback(null);
    }, 2800);
  };

  return (
    <div className="flex-1 overflow-y-auto p-4 max-w-2xl mx-auto w-full pb-safe-nav">
      <div className="flex items-center justify-between mb-4">
        <div>
          <h2 className="text-xl font-bold text-[#1E1E24] tracking-tight">Settings</h2>
          <p className="text-xs text-[#6B6B75] mt-0.5">
            Configure taxes, stock warnings, thermal printers, and restaurant defaults
          </p>
        </div>
        <div className="flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#1E1E24]/5 border border-[#E2E4E8] text-xs font-semibold text-[#1E1E24]">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
          <span>{currentStaff.role} Mode</span>
        </div>
      </div>

      {savedFeedback && (
        <div className="mb-4 p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs text-emerald-800 flex items-center gap-2 animate-in fade-in slide-in-from-top-1">
          <Check className="w-4 h-4 text-emerald-600 shrink-0" />
          <span className="font-semibold">{savedFeedback}</span>
        </div>
      )}

      {/* Appearance / Night Mode Card */}
      <div className="bg-white rounded-2xl border border-[#E2E4E8] p-4 shadow-xs flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#FF6B35]/10 text-[#FF6B35] flex items-center justify-center shrink-0">
            {darkMode ? <Moon className="w-5 h-5" /> : <Sun className="w-5 h-5" />}
          </div>
          <div>
            <h3 className="font-bold text-sm text-[#1E1E24]">Dark Mode (Night Theme)</h3>
            <p className="text-xs text-[#6B6B75]">
              Comfortable dark screen for late-night operations
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={handleToggleDarkMode}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all shrink-0 ${
            darkMode
              ? 'bg-[#FF6B35] text-white shadow-xs'
              : 'bg-[#1E1E24] text-white'
          }`}
        >
          {darkMode ? '🌙 ON' : '☀️ OFF'}
        </button>
      </div>



      <div className="space-y-4">
        <div className="bg-white rounded-2xl border border-[#E2E4E8] p-4 sm:p-5 shadow-xs">
          <div className="flex items-center gap-2 pb-3 mb-3 border-b border-[#E2E4E8]">
            <div className="w-8 h-8 rounded-xl bg-[#FF6B35]/10 flex items-center justify-center text-[#FF6B35]">
              <Percent className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#1E1E24]">Tax & Billing Policy</h3>
              <p className="text-[11px] text-[#6B6B75]">Goods and Services Tax computation on bills</p>
            </div>
          </div>

          <div className="flex items-center justify-between py-1">
            <div className="max-w-[75%]">
              <span className="text-xs font-bold text-[#1E1E24] block">
                Enable GST Calculation
              </span>
              <p className="text-[11px] text-[#6B6B75] mt-0.5">
                Automatically compute configured GST ({gstRate}%) on taxable food subtotal. When disabled, bills calculate at 0% tax.
              </p>
            </div>

            <button
              type="button"
              role="switch"
              aria-checked={gstEnabled}
              onClick={handleToggleGst}
              className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out focus:outline-hidden ${
                gstEnabled ? 'bg-[#1E1E24]' : 'bg-neutral-300'
              }`}
            >
              <span
                aria-hidden="true"
                className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-xs ring-0 transition duration-200 ease-in-out ${
                  gstEnabled ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </button>
          </div>

          <div className="pt-3 mt-3 border-t border-[#E2E4E8] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <label htmlFor="gst-percentage-input" className="text-xs font-bold text-[#1E1E24] block cursor-pointer">
                GST Rate Percentage (%)
              </label>
              <p className="text-[11px] text-[#6B6B75] mt-0.5">
                Configured tax rate applied across billing calculations and printed thermal receipts.
              </p>
            </div>

            <div className="flex items-center gap-2 self-end sm:self-auto">
              <div className="flex items-center bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl px-2.5 py-1 focus-within:border-[#1E1E24] focus-within:bg-white transition-colors">
                <input
                  id="gst-percentage-input"
                  name="gstPercentage"
                  aria-label="GST Percentage"
                  type="number"
                  min="0"
                  max="100"
                  step="0.5"
                  value={gstRateInput}
                  onChange={(e) => handleGstRateChange(e.target.value)}
                  onBlur={handleGstRateBlur}
                  className="w-14 bg-transparent text-sm font-bold text-[#1E1E24] text-right focus:outline-hidden"
                  placeholder="5"
                />
                <span className="text-xs font-bold text-[#6B6B75] ml-1">%</span>
              </div>

              <div className="flex gap-1">
                {[0, 5, 12, 18].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => handleGstRatePreset(preset)}
                    className={`px-2 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                      gstRate === preset
                        ? 'bg-[#1E1E24] text-white'
                        : 'bg-[#F8F9FA] text-[#6B6B75] border border-[#E2E4E8] hover:bg-neutral-100'
                    }`}
                  >
                    {preset}%
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-[#E2E4E8] p-4 sm:p-5 shadow-xs">
          <div className="flex items-center gap-2 pb-3 mb-3 border-b border-[#E2E4E8]">
            <div className="w-8 h-8 rounded-xl bg-amber-500/10 flex items-center justify-center text-amber-600">
              <Sliders className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#1E1E24]">Stock Alert Threshold</h3>
              <p className="text-[11px] text-[#6B6B75]">Low inventory warning level for kitchen items</p>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <span className="text-xs font-bold text-[#1E1E24] block">
                Warning Threshold
              </span>
              <p className="text-[11px] text-[#6B6B75] mt-0.5">
                Items with stock equal to or less than this quantity will trigger amber warning badges in Billing & Menu screens.
              </p>
            </div>

            <div className="flex items-center gap-2 self-end sm:self-auto">
              <div className="flex items-center bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl p-1">
                <button
                  type="button"
                  onClick={() => handleThresholdChange(lowStockThreshold - 1)}
                  disabled={lowStockThreshold <= 1}
                  className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-white text-[#1E1E24] disabled:opacity-30 transition-colors"
                >
                  -
                </button>
                <div className="px-3 text-center">
                  <span className="text-sm font-bold text-[#1E1E24]">{lowStockThreshold}</span>
                  <span className="text-[10px] text-[#6B6B75] ml-1 font-medium">units</span>
                </div>
                <button
                  type="button"
                  onClick={() => handleThresholdChange(lowStockThreshold + 1)}
                  disabled={lowStockThreshold >= 100}
                  className="w-7 h-7 flex items-center justify-center rounded-lg hover:bg-white text-[#1E1E24] disabled:opacity-30 transition-colors"
                >
                  +
                </button>
              </div>

              <div className="flex gap-1">
                {[3, 5, 8, 10].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => handleThresholdChange(preset)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                      lowStockThreshold === preset
                        ? 'bg-[#1E1E24] text-white'
                        : 'bg-[#F8F9FA] text-[#6B6B75] border border-[#E2E4E8] hover:bg-neutral-100'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-[#E2E4E8] p-4 sm:p-5 shadow-xs">
          <div className="flex items-center justify-between pb-3 mb-3 border-b border-[#E2E4E8]">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-blue-500/10 flex items-center justify-center text-blue-600">
                <Printer className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-[#1E1E24]">Thermal Printers</h3>
                <p className="text-[11px] text-[#6B6B75]">Bluetooth ESC/POS roll & device manager</p>
              </div>
            </div>

            <button
              type="button"
              onClick={onOpenPrinterModal}
              className="py-1.5 px-3 rounded-xl bg-[#1E1E24] text-white text-xs font-semibold hover:bg-black transition-all flex items-center gap-1 shadow-2xs"
            >
              <span>Manage Printers</span>
            </button>
          </div>

          <div className="bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl p-3 flex items-center justify-between text-xs">
            <div className="flex items-center gap-2.5">
              <span
                className={`w-2.5 h-2.5 rounded-full ${
                  printerState.activePrinter?.isConnected ? 'bg-emerald-500' : 'bg-amber-500'
                }`}
              />
              <div>
                <span className="font-bold text-[#1E1E24] block">
                  {printerState.activePrinter?.name || 'Standard Thermal Printer (Paired)'}
                </span>
                <span className="text-[11px] text-[#6B6B75]">
                  Paper: {printerState.defaultPaperWidth === 'MM80' ? '80mm Roll' : '58mm Roll'} • Auto-print:{' '}
                  {printerState.autoPrintOnOrder ? 'Enabled' : 'Off'}
                </span>
              </div>
            </div>
            <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded-sm bg-white border border-[#E2E4E8] text-[#1E1E24]">
              {printerState.defaultPaperWidth}
            </span>
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-[#E2E4E8] p-4 sm:p-5 shadow-xs">
          <div className="flex items-center gap-2 pb-3 mb-3 border-b border-[#E2E4E8]">
            <div className="w-8 h-8 rounded-xl bg-neutral-100 flex items-center justify-center text-[#1E1E24]">
              <Info className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#1E1E24]">Restaurant Profile & Reset</h3>
              <p className="text-[11px] text-[#6B6B75]">MEZBAAN outlet info and database restoration</p>
            </div>
          </div>

          <div className="space-y-2.5 text-xs text-[#6B6B75] mb-4">
            <div className="flex justify-between py-1 border-b border-[#E2E4E8]/60">
              <span>Restaurant Name:</span>
              <span className="font-bold text-[#1E1E24]">MEZBAAN Quick Service</span>
            </div>
            <div className="py-1.5 border-b border-[#E2E4E8]/60">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <label htmlFor="restaurant-gstin-input" className="text-xs text-[#6B6B75] font-medium cursor-pointer">
                    GSTIN Number:
                  </label>
                  {currentStaff.role !== 'ADMIN' && (
                    <span className="text-[10px] bg-neutral-100 text-neutral-500 px-1.5 py-0.5 rounded font-medium">
                      Admin only
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2 self-end sm:self-auto">
                  <div className="flex items-center bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl px-2.5 py-1 focus-within:border-[#1E1E24] focus-within:bg-white transition-colors">
                    <input
                      id="restaurant-gstin-input"
                      name="restaurantGstin"
                      aria-label="Restaurant GSTIN Number"
                      type="text"
                      maxLength={15}
                      disabled={currentStaff.role !== 'ADMIN'}
                      value={gstinInput}
                      onChange={(e) => {
                        setGstinInput(e.target.value.toUpperCase());
                        if (gstinError) setGstinError(null);
                      }}
                      onKeyDown={handleGstinKeyDown}
                      placeholder="07AAAAA0000A1Z5"
                      className="w-36 sm:w-40 bg-transparent text-xs font-mono font-bold text-[#1E1E24] focus:outline-hidden disabled:opacity-60 disabled:cursor-not-allowed"
                    />
                  </div>

                  {currentStaff.role === 'ADMIN' && (
                    <button
                      type="button"
                      onClick={handleSaveGstin}
                      disabled={gstinInput.trim().toUpperCase() === gstin}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all shadow-2xs ${
                        gstinInput.trim().toUpperCase() !== gstin
                          ? 'bg-[#1E1E24] text-white hover:bg-black active:scale-95 cursor-pointer'
                          : 'bg-[#F8F9FA] text-[#A0A3BD] border border-[#E2E4E8] cursor-not-allowed'
                      }`}
                    >
                      Save
                    </button>
                  )}
                </div>
              </div>

              {gstinError && (
                <p className="text-[11px] text-red-600 mt-1 font-medium sm:text-right">{gstinError}</p>
              )}
            </div>
            <div className="flex justify-between py-1 border-b border-[#E2E4E8]/60">
              <span>Menu Items:</span>
              <span className="font-bold text-[#1E1E24]">31 Items across 7 Categories</span>
            </div>
            <div className="flex justify-between py-1">
              <span>Local Storage Engine:</span>
              <span className="font-bold text-emerald-700">Offline-First Room DB (v6)</span>
            </div>
          </div>

          <div className="pt-2 border-t border-[#E2E4E8]">
            <div className="flex items-center justify-between gap-3">
              <div>
                <span className="text-xs font-bold text-[#1E1E24] block">
                  Restore Baseline Official Menu
                </span>
                <p className="text-[11px] text-[#6B6B75] mt-0.5">
                  Re-seeds the entire 31-item official MEZBAAN catalog with matched photography and categories.
                </p>
              </div>

              <button
                type="button"
                onClick={() => {
                  if (
                    window.confirm(
                      'Restore official MEZBAAN menu baseline? This ensures all 31 items and photo mappings are freshly synchronized.'
                    )
                  ) {
                    onResetOfficialMenu();
                    showFeedback('Official MEZBAAN menu successfully restored!');
                  }
                }}
                className="py-2 px-3.5 rounded-xl border border-[#E2E4E8] bg-[#F8F9FA] text-[#1E1E24] hover:bg-neutral-100 transition-all font-semibold text-xs flex items-center gap-1.5 shrink-0 shadow-2xs"
              >
                <RotateCcw className="w-3.5 h-3.5 text-neutral-500" />
                <span>Restore Menu</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    
      {/* Google Sheets Live Cloud Sync Card */}
      <div className="bg-white rounded-2xl border border-[#E2E4E8] p-5 shadow-xs mb-5">
        <div className="flex items-center justify-between mb-1">
          <h3 className="text-base font-bold text-[#1E1E24]">Google Sheets Cloud Auto-Sync</h3>
          <span className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full ${getGoogleSheetUrl() ? "bg-emerald-50 text-emerald-700 border border-emerald-200" : "bg-amber-50 text-amber-700 border border-amber-200"}`}>
            {getGoogleSheetUrl() ? "Connected" : "Not Linked"}
          </span>
        </div>
        <p className="text-xs text-[#6B6B75] mb-3.5">
          Paste your Google Apps Script Web App URL (ending with /exec). Every new bill syncs automatically, or tap Sync Now below.
        </p>

        <div className="space-y-2.5">
          <input
            type="url"
            value={sheetUrlInput}
            onChange={(e) => {
              setSheetUrlInput(e.target.value);
              setSyncStatus(null);
            }}
            placeholder="https://script.google.com/macros/s/.../exec"
            className="w-full px-3 py-2.5 bg-[#F8F9FA] border border-[#E2E4E8] rounded-xl text-xs text-[#1E1E24] focus:outline-hidden focus:border-[#1E1E24]"
          />

          {syncStatus && (
            <div className={`p-2.5 rounded-xl text-xs font-semibold border ${syncStatus.ok ? "bg-emerald-50 text-emerald-800 border-emerald-200" : "bg-red-50 text-red-700 border-red-200"}`}>
              {syncStatus.text}
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-2.5">
            <button
              type="button"
              onClick={() => {
                const trimmed = sheetUrlInput.trim();
                setGoogleSheetUrl(trimmed);
                setSyncStatus({
                  ok: Boolean(trimmed),
                  text: trimmed ? "URL saved! Now tap Sync Now to test connection." : "URL cleared."
                });
              }}
              className="flex-1 bg-[#1E1E24] active:scale-[0.98] text-white font-semibold py-2.5 px-4 rounded-xl text-xs transition-transform"
            >
              Save URL
            </button>

            <button
              type="button"
              disabled={isSyncingSheet}
              onClick={async () => {
                const targetUrl = sheetUrlInput.trim() || getGoogleSheetUrl();
                if (!targetUrl) {
                  setSyncStatus({ ok: false, text: "Please paste your Google Apps Script Web App URL first." });
                  return;
                }
                if (!window.confirm("Restore all bills, menu, staff, attendance & khata from Google Sheet? Current device data will be replaced with cloud backup.")) {
                  return;
                }
                setGoogleSheetUrl(targetUrl);
                setIsSyncingSheet(true);
                setSyncStatus({ ok: true, text: "Fetching backup from Google Sheet..." });
                try {
                  const jsonStr = await fetchBackupFromGoogleSheet();
                  if (!jsonStr) {
                    setSyncStatus({ ok: false, text: "❌ No valid backup found on Google Sheet (check doGet in Apps Script)." });
                  } else {
                    const parsed = JSON.parse(jsonStr);
                    const ok = importAppDataJSON(jsonStr);
                    if (!ok) {
                      if (Array.isArray(parsed.categories)) localStorage.setItem("mezbaan_categories", JSON.stringify(parsed.categories));
                      if (Array.isArray(parsed.menuItems)) localStorage.setItem("mezbaan_menu_items", JSON.stringify(parsed.menuItems));
                      if (Array.isArray(parsed.bills)) localStorage.setItem("mezbaan_bills", JSON.stringify(parsed.bills));
                      if (Array.isArray(parsed.staff)) localStorage.setItem("mezbaan_staff", JSON.stringify(parsed.staff));
                    }
                    if (parsed.staffKhata) localStorage.setItem("mezbaan_staff_khata_entries", JSON.stringify(parsed.staffKhata));
                    if (parsed.customerKhata) localStorage.setItem("mezbaan_customer_khata_tx", JSON.stringify(parsed.customerKhata));
                    if (parsed.attendance || parsed.attendanceByName) {
                      const restoredAtt: Record<string, Record<number, string>> =
                        parsed.attendance && typeof parsed.attendance === "object" ? { ...parsed.attendance } : {};
                      if (parsed.attendanceByName && typeof parsed.attendanceByName === "object") {
                        let currentStaff: any[] = [];
                        try {
                          currentStaff = JSON.parse(localStorage.getItem("mezbaan_staff") || "[]");
                        } catch {}
                        if (!Array.isArray(currentStaff) || currentStaff.length === 0) {
                          currentStaff = Array.isArray(parsed.staff) ? parsed.staff : [];
                        }
                        const nameToId: Record<string, number> = {};
                        for (const s of currentStaff) {
                          if (s && s.name && s.id !== undefined) {
                            nameToId[String(s.name).trim().toLowerCase()] = Number(s.id);
                          }
                        }
                        for (const [dateKey, nameMap] of Object.entries(parsed.attendanceByName as Record<string, Record<string, string>>)) {
                          if (!restoredAtt[dateKey]) restoredAtt[dateKey] = {};
                          for (const [sName, status] of Object.entries(nameMap || {})) {
                            const matchedId = nameToId[String(sName).trim().toLowerCase()];
                            if (matchedId !== undefined) {
                              restoredAtt[dateKey][matchedId] = status;
                            }
                          }
                        }
                      }
                      localStorage.setItem("mezbaan_staff_attendance", JSON.stringify(restoredAtt));
                    }
                    if (parsed.salaryPayments) localStorage.setItem("mezbaan_staff_salary_payments", JSON.stringify(parsed.salaryPayments));
                    if (parsed.itemRecipes) localStorage.setItem("mezbaan_item_recipes_v1", JSON.stringify(parsed.itemRecipes));
                    if (parsed.recipeRawUnits) localStorage.setItem("mezbaan_recipe_raw_units_v1", JSON.stringify(parsed.recipeRawUnits));
                    if (parsed.purchaseCatalog) localStorage.setItem("mezbaan_purchase_catalog_v1", JSON.stringify(parsed.purchaseCatalog));
                    if (parsed.purchaseLedger) localStorage.setItem("mezbaan_daily_purchase_ledger_v1", JSON.stringify(parsed.purchaseLedger));
                    setSyncStatus({ ok: true, text: "✅ Restored from Google Sheet! Reloading app..." });
                    setTimeout(() => window.location.reload(), 1000);
                  }
                } catch (err: any) {
                  setSyncStatus({ ok: false, text: "❌ Restore failed: " + (err?.message || "Unknown error") });
                } finally {
                  setIsSyncingSheet(false);
                }
              }}
              className="flex-1 bg-emerald-600 active:scale-[0.98] text-white font-semibold py-2.5 px-4 rounded-xl text-xs disabled:opacity-50 transition-transform"
            >
              ⬇️ Restore from Sheet
            </button>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            <button
              type="button"
              disabled={isSyncingSheet}
              onClick={async () => {
                const targetUrl = sheetUrlInput.trim() || getGoogleSheetUrl();
                if (!targetUrl) {
                  setSyncStatus({ ok: false, text: "Please paste your Google Apps Script Web App URL first." });
                  return;
                }
                setGoogleSheetUrl(targetUrl);
                setIsSyncingSheet(true);
                setSyncStatus({ ok: true, text: "Connecting to Google Sheet..." });
                try {
                  const res = await syncFullBackupToGoogleSheet();
                  if (res.ok) {
                    setSyncStatus({ ok: true, text: "✅ Synced! Open your Google Sheet and check FullBackup / Sales tabs." });
                  } else {
                    setSyncStatus({ ok: false, text: "❌ " + (res.message || "Sync failed. Check URL & Apps Script Anyone access.") });
                  }
                } catch (err: any) {
                  setSyncStatus({ ok: false, text: "❌ Error: " + (err?.message || "Unknown error") });
                } finally {
                  setIsSyncingSheet(false);
                }
              }}
              className="flex-1 bg-[#FF6B35] active:scale-[0.98] text-white font-semibold py-2.5 px-4 rounded-xl text-xs disabled:opacity-50 transition-transform"
            >
              {isSyncingSheet ? "Syncing..." : "☁️ Sync Now to Google Sheet"}
            </button>
          </div>
        </div>
      </div>

      {/* Data Backup & Restore Card */}
      <div className="bg-white rounded-2xl border border-[#E2E4E8] p-5 shadow-xs mb-5">
        <h3 className="text-base font-bold text-[#1E1E24] mb-1">Data Backup & Safety</h3>
        <p className="text-xs text-[#6B6B75] mb-4">
          Save a copy of your orders, sales records, and menu to your phone memory to prevent data loss during reinstalls.
        </p>

        <div className="flex flex-col sm:flex-row gap-3">
          <button
            type="button"
            onClick={() => {
              const json = exportAppDataJSON();
              const blob = new Blob([json], { type: "application/json" });
              const url = URL.createObjectURL(blob);
              const a = document.createElement("a");
              const dateStr = new Date().toISOString().slice(0, 10);
              a.href = url;
              a.download = `Mezbaan_Backup_${dateStr}.json`;
              document.body.appendChild(a);
              a.click();
              document.body.removeChild(a);
              URL.revokeObjectURL(url);
              alert("Backup file downloaded successfully to your phone!");
            }}
            className="flex-1 bg-[#1E1E24] hover:bg-neutral-800 text-white font-semibold py-2.5 px-4 rounded-xl text-xs flex items-center justify-center gap-2"
          >
            <span>📥 Export / Download Backup</span>
          </button>

          <label className="flex-1 bg-[#F4F5F7] hover:bg-[#E2E4E8] text-[#1E1E24] font-semibold py-2.5 px-4 rounded-xl text-xs flex items-center justify-center gap-2 cursor-pointer border border-[#E2E4E8]">
            <span>📤 Restore Data from File</span>
            <input
              type="file"
              accept=".json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                const reader = new FileReader();
                reader.onload = (ev) => {
                  const content = ev.target?.result as string;
                  if (importAppDataJSON(content)) {
                    alert("Data restored successfully! The app will reload now.");
                    window.location.reload();
                  } else {
                    alert("Invalid backup file. Please select a valid Mezbaan backup file.");
                  }
                };
                reader.readAsText(file);
              }}
            />
          </label>
        </div>
      </div>

</div>
  );
};