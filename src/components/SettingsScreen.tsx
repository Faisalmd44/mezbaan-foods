// Settings (Phase 6g: rebuilt with the kit). Same settings, permissions and
// restore rules as before; adds the read-only Audit Log viewer.
import { getGoogleSheetUrl, setGoogleSheetUrl, syncFullBackupToGoogleSheet, fetchBackupFromGoogleSheet } from '../utils/googleSheetSync';
import React, { useMemo, useState } from 'react';
import { Staff } from '../types';
import {
  CheckCircle2, CloudDownload, Mic, CloudUpload, Download, ScrollText, Info, Minus, Moon, Percent, Plus, Printer, RotateCcw, ShieldCheck, Sun, Upload, SlidersVertical, Sheet
} from 'lucide-react';
import {
  exportAppDataJSON, restoreAppDataJSON, type RestoreResult,
  getLowStockThreshold, saveLowStockThreshold, getGstEnabled, saveGstEnabled, getGstRate, saveGstRate,
  getRestaurantGstin, saveRestaurantGstin, getMenuItems, getCategories
} from '../data/storage';
import { bluetoothPrinterService } from '../utils/bluetoothPrinterService';
import { authController } from '../auth/authController';
import { KhataConversionCard } from './KhataConversionCard';
import { AuditLogSheet } from './AuditLogSheet';
import { getDarkMode, setDarkMode as saveDarkMode, getVoiceLanguage, setVoiceLanguage, type VoiceLanguage } from '../data/devicePrefs';
import { saveTextFile } from '../utils/saveFile';
import { loadAuditLog } from '../audit/audit';
import { Badge, Button, Card, CardHeader, Chip, Input, Switch, cn } from '../ui';
import { FOCUS_RING, buttonClass } from '../ui/styles';

function restoreFailureText(result: RestoreResult): string {
  const unchanged = result.error && result.error.includes('could not undo')
    ? ' Some data may have changed; restore your latest backup file.'
    : ' Your current data was not changed.';
  return `Restore failed: ${result.error || 'unknown reason'}.${unchanged}`;
}

interface SettingsScreenProps {
  currentStaff: Staff;
  onOpenPrinterModal: () => void;
  onResetOfficialMenu: () => void;
}

const GST_PRESETS = [0, 5, 12, 18];
const STOCK_PRESETS = [3, 5, 8, 10];

function Row({ title, hint, children, htmlFor }: { title: string; hint?: React.ReactNode; children: React.ReactNode; htmlFor?: string }) {
  return (
    <div className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="min-w-0 sm:max-w-[60%]">
        {htmlFor ? (
          <label htmlFor={htmlFor} className="block text-sm font-semibold text-ink">
            {title}
          </label>
        ) : (
          <p className="text-sm font-semibold text-ink">{title}</p>
        )}
        {hint && <p className="mt-0.5 text-[13px] text-muted">{hint}</p>}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

const StatusLine = ({ status }: { status: { ok: boolean; text: string } }) => (
  <p
    role={status.ok ? 'status' : 'alert'}
    className={cn('rounded-control border px-3 py-2 text-[13px] font-medium', status.ok ? 'border-success/25 bg-success-soft text-success' : 'border-danger/25 bg-danger-soft text-danger')}
  >
    {status.text}
  </p>
);

export const SettingsScreen: React.FC<SettingsScreenProps> = ({ currentStaff, onOpenPrinterModal, onResetOfficialMenu }) => {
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
  const [fileStatus, setFileStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [savedFeedback, setSavedFeedback] = useState<string | null>(null);
  const [darkMode, setDarkMode] = useState<boolean>(() => getDarkMode());
  const [voiceLang, setVoiceLang] = useState<VoiceLanguage>(() => getVoiceLanguage());
  const chooseVoiceLang = (lang: VoiceLanguage) => {
    setVoiceLang(lang);
    setVoiceLanguage(lang);
  };
  const [showAudit, setShowAudit] = useState(false);
  const isAdmin = currentStaff.role === 'ADMIN';

  const menuCounts = useMemo(() => ({ items: getMenuItems().length, categories: getCategories().length }), []);
  const auditCount = useMemo(() => loadAuditLog().length, [showAudit]);
  const sheetLinked = Boolean(getGoogleSheetUrl());

  const showFeedback = (msg: string) => {
    setSavedFeedback(msg);
    setTimeout(() => setSavedFeedback(null), 2800);
  };

  const handleToggleDarkMode = (next: boolean) => {
    setDarkMode(next);
    saveDarkMode(next);
    document.documentElement.classList.toggle('dark', next);
    showFeedback(next ? 'Dark Mode enabled for night shift' : 'Light Mode enabled');
  };

  const printerState = bluetoothPrinterService.getState();

  const handleToggleGst = (next: boolean) => {
    setGstEnabledState(next);
    saveGstEnabled(next); // also writes the legacy mezban_apply_gst key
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
    if (!isAdmin) return;
    const trimmed = gstinInput.trim().toUpperCase();
    if (trimmed !== '' && !/^[0-9A-Z]{15}$/.test(trimmed)) {
      setGstinError('GSTIN must be 15 letters/numbers (or left blank)');
      return;
    }
    setGstinError(null);
    setGstin(trimmed);
    setGstinInput(trimmed);
    saveRestaurantGstin(trimmed);
    showFeedback(trimmed ? `GSTIN updated to ${trimmed}` : 'GSTIN cleared');
  };

  const saveSheetUrl = () => {
    const trimmed = sheetUrlInput.trim();
    setGoogleSheetUrl(trimmed);
    setSyncStatus({ ok: Boolean(trimmed), text: trimmed ? 'URL saved. Tap "Back up now" to test the connection.' : 'URL cleared.' });
  };

  const restoreFromSheet = async () => {
    const targetUrl = sheetUrlInput.trim() || getGoogleSheetUrl();
    if (!targetUrl) {
      setSyncStatus({ ok: false, text: 'Please paste your Google Apps Script Web App URL first.' });
      return;
    }
    if (!window.confirm('Restore all bills, menu, staff, attendance & khata from Google Sheet? Current device data will be replaced with cloud backup.')) return;
    if (!(await authController.requirePermission('data.restore', 'restoring data'))) return;
    setGoogleSheetUrl(targetUrl);
    setIsSyncingSheet(true);
    setSyncStatus({ ok: true, text: 'Fetching backup from Google Sheet…' });
    try {
      const jsonStr = await fetchBackupFromGoogleSheet();
      if (!jsonStr) {
        setSyncStatus({ ok: false, text: 'No valid backup found on Google Sheet (check doGet in Apps Script).' });
      } else {
        // Atomic restore: validates the whole backup and writes every key or nothing at all.
        const result = restoreAppDataJSON(jsonStr);
        if (result.ok) {
          const skipped = result.warnings.length ? ` Note: ${result.warnings.join('; ')}.` : '';
          setSyncStatus({ ok: true, text: `Restored from Google Sheet (${result.restored.join(', ')}). Reloading app…${skipped}` });
          setTimeout(() => window.location.reload(), result.warnings.length ? 8000 : 1500);
        } else {
          setSyncStatus({ ok: false, text: restoreFailureText(result) });
        }
      }
    } catch (err: any) {
      setSyncStatus({ ok: false, text: 'Restore failed: ' + (err?.message || 'Unknown error') });
    } finally {
      setIsSyncingSheet(false);
    }
  };

  const syncToSheet = async () => {
    const targetUrl = sheetUrlInput.trim() || getGoogleSheetUrl();
    if (!targetUrl) {
      setSyncStatus({ ok: false, text: 'Please paste your Google Apps Script Web App URL first.' });
      return;
    }
    setGoogleSheetUrl(targetUrl);
    setIsSyncingSheet(true);
    setSyncStatus({ ok: true, text: 'Connecting to Google Sheet…' });
    try {
      const res = await syncFullBackupToGoogleSheet();
      setSyncStatus(res.ok ? { ok: true, text: 'Backed up. Open your Google Sheet and check the FullBackup / Sales tabs.' } : { ok: false, text: res.message || 'Sync failed. Check the URL and that the Apps Script allows "Anyone".' });
    } catch (err: any) {
      setSyncStatus({ ok: false, text: 'Error: ' + (err?.message || 'Unknown error') });
    } finally {
      setIsSyncingSheet(false);
    }
  };

  // Phase 6g: same file as before, but saved through the app's file saver,
  // so on the phone it really lands in Downloads (a browser-style download
  // link does nothing inside the Android app).
  const exportBackup = async () => {
    try {
      const where = await saveTextFile(`Mezbaan_Backup_${new Date().toISOString().slice(0, 10)}.json`, exportAppDataJSON());
      setFileStatus({ ok: true, text: `Backup saved: ${where}` });
    } catch (e: any) {
      setFileStatus({ ok: false, text: `Backup could not be saved: ${e?.message || e}` });
    }
  };

  const restoreFromFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!(await authController.requirePermission('data.restore', 'restoring data'))) {
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = (ev) => {
      const result = restoreAppDataJSON(ev.target?.result as string);
      if (result.ok) {
        const skipped = result.warnings.length ? `\n\nNote: ${result.warnings.join('\n')}` : '';
        alert(`Data restored successfully! The app will reload now.${skipped}`);
        window.location.reload();
      } else {
        setFileStatus({ ok: false, text: restoreFailureText(result) });
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <div className="pos-content-scroll bg-canvas">
      <div className="mx-auto w-full max-w-2xl space-y-4 px-4 pt-4 sm:px-6 sm:pt-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-[22px] font-bold leading-8 tracking-tight text-ink">Settings</h2>
            <p className="text-[13px] text-muted">Tax, stock warnings, printers, backups and the audit log</p>
          </div>
          <Badge tone="success" className="mt-1">
            <ShieldCheck className="h-3.5 w-3.5" /> {currentStaff.role}
          </Badge>
        </div>

        {savedFeedback && (
          <p role="status" className="flex items-center gap-2 rounded-control border border-success/25 bg-success-soft px-3 py-2 text-[13px] font-semibold text-success">
            <CheckCircle2 className="h-4 w-4 shrink-0" /> {savedFeedback}
          </p>
        )}

        {/* Appearance */}
        <Card padding="lg">
          <CardHeader
            icon={darkMode ? <Moon /> : <Sun />}
            title="Dark mode"
            subtitle="Comfortable dark screen for late-night work"
            action={<Switch checked={darkMode} onChange={handleToggleDarkMode} label={darkMode ? 'Turn dark mode off' : 'Turn dark mode on'} />}
          />
        </Card>

        {/* Phase 7b: voice billing (this phone only) */}
        <Card padding="lg">
          <CardHeader icon={<Mic />} title="Voice billing" subtitle="Language the AI assistant's mic listens in, on this phone" />
          <div className="mt-3 grid grid-cols-2 gap-2" role="group" aria-label="Voice language">
            <Chip block selected={voiceLang === 'hi-IN'} onClick={() => chooseVoiceLang('hi-IN')}>
              हिंदी / Hinglish
            </Chip>
            <Chip block selected={voiceLang === 'en-IN'} onClick={() => chooseVoiceLang('en-IN')}>
              English
            </Chip>
          </div>
          <p className="mt-3 text-[13px] text-muted">
            Hindi also understands English dish names ("do zinger burger, ek coke"). If the phone has no voice for the chosen language, the mic tries the other one.
          </p>
          <p className="mt-2 text-[13px] text-muted">
            <span className="font-semibold text-ink">Without internet:</span> download the offline pack once. On most phones: Google app → profile photo → Settings → Voice → Offline speech recognition → add Hindi (India) and English (India).
          </p>
        </Card>

        {/* Tax & billing */}
        <Card padding="lg">
          <CardHeader icon={<Percent />} title="Tax & billing" subtitle="GST on bills and printed receipts" />
          <div className="mt-2 divide-y divide-line">
            <Row title="Add GST to bills" hint={`When off, bills are calculated at 0% tax. Now: ${gstEnabled ? `${gstRate}% added` : 'off'}.`}>
              <Switch checked={gstEnabled} onChange={handleToggleGst} label={gstEnabled ? 'Turn GST off' : 'Turn GST on'} />
            </Row>
            <Row title="GST rate" hint="Used in billing and on printed receipts." htmlFor="gst-percentage-input">
              <Input
                id="gst-percentage-input"
                aria-label="GST Percentage"
                numeric
                type="number"
                min="0"
                max="100"
                step="0.5"
                value={gstRateInput}
                onChange={(e) => handleGstRateChange(e.target.value)}
                onBlur={handleGstRateBlur}
                suffix="%"
                wrapperClassName="w-24 space-y-0"
                className="text-right font-semibold"
              />
              {GST_PRESETS.map((p) => (
                <Chip key={p} selected={gstRate === p} onClick={() => handleGstRatePreset(p)} className="px-3 tabular-nums">
                  {p}%
                </Chip>
              ))}
            </Row>
            <div className="py-3">
              <div className="flex items-center gap-2">
                <label htmlFor="restaurant-gstin-input" className="text-sm font-semibold text-ink">
                  GSTIN
                </label>
                {!isAdmin && (
                  <Badge size="sm" tone="neutral">
                    Admin only
                  </Badge>
                )}
              </div>
              <div className="mt-2 flex items-start gap-2">
                <Input
                  id="restaurant-gstin-input"
                  aria-label="Restaurant GSTIN Number"
                  maxLength={15}
                  disabled={!isAdmin}
                  value={gstinInput}
                  onChange={(e) => {
                    setGstinInput(e.target.value.toUpperCase());
                    if (gstinError) setGstinError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleSaveGstin();
                    }
                  }}
                  placeholder="15 letters/numbers, or blank"
                  error={gstinError ?? undefined}
                  hint="Printed on receipts. Leave blank if not GST-registered."
                  wrapperClassName="flex-1"
                  className="font-mono-thermal uppercase"
                />
                {isAdmin && (
                  <Button variant="secondary" onClick={handleSaveGstin} disabled={gstinInput.trim().toUpperCase() === gstin}>
                    Save
                  </Button>
                )}
              </div>
            </div>
          </div>
        </Card>

        {/* Stock alert */}
        <Card padding="lg">
          <CardHeader icon={<SlidersVertical />} title="Low stock warning" subtitle="Menu items at or below this count show an amber badge in Billing and Menu" />
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <div className="flex items-center rounded-control border border-line bg-surface">
              <Button variant="ghost" size="icon" aria-label="One less" onClick={() => handleThresholdChange(lowStockThreshold - 1)} disabled={lowStockThreshold <= 1}>
                <Minus className="h-4 w-4" />
              </Button>
              <span className="min-w-16 text-center text-sm font-bold tabular-nums text-ink" aria-live="polite">
                {lowStockThreshold} <span className="font-normal text-muted">units</span>
              </span>
              <Button variant="ghost" size="icon" aria-label="One more" onClick={() => handleThresholdChange(lowStockThreshold + 1)} disabled={lowStockThreshold >= 100}>
                <Plus className="h-4 w-4" />
              </Button>
            </div>
            {STOCK_PRESETS.map((p) => (
              <Chip key={p} selected={lowStockThreshold === p} onClick={() => handleThresholdChange(p)} className="px-3.5 tabular-nums">
                {p}
              </Chip>
            ))}
          </div>
        </Card>

        {/* Printer */}
        <Card padding="lg" className="space-y-4">
          <CardHeader
            icon={<Printer />}
            title="Thermal printer"
            subtitle="Bluetooth ESC/POS receipt printer"
            action={
              <Button variant="secondary" onClick={onOpenPrinterModal}>
                Manage
              </Button>
            }
          />
          <div className="flex items-center gap-3 rounded-control bg-surface-2 px-3 py-2.5">
            <span className={cn('h-2.5 w-2.5 shrink-0 rounded-full', printerState.activePrinter?.isConnected ? 'bg-success' : 'bg-warning')} aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-semibold text-ink">{printerState.activePrinter?.name || 'No printer chosen yet'}</p>
              <p className="text-[12px] text-muted">
                {printerState.activePrinter?.isConnected ? 'Connected' : 'Not connected'} · Paper {printerState.defaultPaperWidth === 'MM80' ? '80mm' : '58mm'} · Auto-print{' '}
                {printerState.autoPrintOnOrder ? 'on' : 'off'}
              </p>
            </div>
          </div>
        </Card>

        {/* Google Sheet backup */}
        <Card padding="lg" className="space-y-4">
          <CardHeader
            icon={<Sheet />}
            title="Google Sheet backup"
            subtitle="Every new bill is sent automatically; you can also back up everything now"
            action={<Badge tone={sheetLinked ? 'success' : 'warning'}>{sheetLinked ? 'Linked' : 'Not linked'}</Badge>}
          />
          <div className="flex items-end gap-2">
            <Input
              label="Apps Script Web App URL (ends with /exec)"
              type="url"
              value={sheetUrlInput}
              onChange={(e) => {
                setSheetUrlInput(e.target.value);
                setSyncStatus(null);
              }}
              placeholder="https://script.google.com/macros/s/.../exec"
              wrapperClassName="flex-1"
            />
            <Button variant="secondary" onClick={saveSheetUrl}>
              Save
            </Button>
          </div>
          {syncStatus && <StatusLine status={syncStatus} />}
          <div className="grid gap-2 sm:grid-cols-2">
            <Button size="lg" loading={isSyncingSheet} leftIcon={<CloudUpload className="h-5 w-5" />} onClick={syncToSheet}>
              Back up now
            </Button>
            <Button variant="secondary" size="lg" disabled={isSyncingSheet} leftIcon={<CloudDownload className="h-5 w-5" />} onClick={restoreFromSheet}>
              Restore from Sheet
            </Button>
          </div>
          <p className="text-[12px] text-muted">Restore replaces this phone's data with the Sheet backup. Needs an Admin PIN. PINs are never in backups.</p>
        </Card>

        {/* File backup */}
        <Card padding="lg" className="space-y-4">
          <CardHeader icon={<Download />} title="Backup file" subtitle="Keep a copy on the phone, so data survives a reinstall" />
          <div className="grid gap-2 sm:grid-cols-2">
            <Button size="lg" leftIcon={<Download className="h-5 w-5" />} onClick={exportBackup}>
              Save backup file
            </Button>
            <label className={cn(buttonClass({ variant: 'secondary', size: 'lg' }), 'cursor-pointer')}>
              <Upload className="h-5 w-5" />
              Restore from file
              <input type="file" accept=".json" className="sr-only" onChange={restoreFromFile} />
            </label>
          </div>
          {fileStatus && <StatusLine status={fileStatus} />}
        </Card>

        {/* Phase 4a: khata sales in revenue (review + one-time conversion) */}
        <KhataConversionCard />

        {/* Audit log */}
        <Card padding="lg">
          <CardHeader
            icon={<ScrollText />}
            title="Audit log"
            subtitle={`${auditCount} entries: money changes, deletes, restores, setting changes and sign-ins`}
            action={
              <Button variant="secondary" onClick={() => setShowAudit(true)}>
                Open
              </Button>
            }
          />
        </Card>

        {/* About & reset */}
        <Card padding="lg" className="space-y-3">
          <CardHeader icon={<Info />} title="About this outlet" />
          <dl className="divide-y divide-line text-[13px]">
            <div className="flex justify-between gap-3 py-2">
              <dt className="text-muted">Restaurant</dt>
              <dd className="font-semibold text-ink">MEZBAAN Quick Service</dd>
            </div>
            <div className="flex justify-between gap-3 py-2">
              <dt className="text-muted">Menu</dt>
              <dd className="font-semibold tabular-nums text-ink">
                {menuCounts.items} items in {menuCounts.categories} categories
              </dd>
            </div>
            <div className="flex justify-between gap-3 py-2">
              <dt className="text-muted">Data</dt>
              <dd className="font-semibold text-success">Saved on this phone · works offline</dd>
            </div>
          </dl>
          <Row title="Restore official menu" hint="Puts back the official MEZBAAN items, categories and photos. Bills and sales are not touched.">
            <button
              type="button"
              onClick={() => {
                if (window.confirm('Restore official MEZBAAN menu baseline? This ensures all official items and photo mappings are freshly synchronized.')) {
                  onResetOfficialMenu();
                  showFeedback('Official MEZBAAN menu restored');
                }
              }}
              className={cn(buttonClass({ variant: 'secondary' }), FOCUS_RING)}
            >
              <RotateCcw className="h-4 w-4" /> Restore menu
            </button>
          </Row>
        </Card>
      </div>

      {showAudit && <AuditLogSheet onClose={() => setShowAudit(false)} />}
    </div>
  );
};
