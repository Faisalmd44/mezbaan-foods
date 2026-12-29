// Bluetooth thermal printer manager. Phase 6h: rebuilt with the kit; the
// printer service calls (scan, connect, paper width, auto-print, test) are unchanged.
import React, { useState, useEffect } from 'react';
import { bluetoothPrinterService } from '../utils/bluetoothPrinterService';
import { PaperWidth } from '../types';
import { Printer, CheckCircle2, Radio, RefreshCw, Zap, Ruler, Info } from 'lucide-react';
import { Badge, Button, Chip, EmptyState, Modal, Switch, cn } from '../ui';
import { FOCUS_RING } from '../ui/styles';

interface BluetoothPrinterModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const BluetoothPrinterModal: React.FC<BluetoothPrinterModalProps> = ({ isOpen, onClose }) => {
  const [state, setState] = useState(bluetoothPrinterService.getState());
  const [isScanning, setIsScanning] = useState(false);
  const [isTesting, setIsTesting] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [testResult, setTestResult] = useState<string | null>(null);
  const [scanMessage, setScanMessage] = useState<string | null>(null);

  useEffect(() => {
    const unsubscribe = bluetoothPrinterService.subscribe(() => {
      setState(bluetoothPrinterService.getState());
    });
    return () => unsubscribe();
  }, []);

  if (!isOpen) return null;

  const handleSelectPrinter = async (printerId: string) => {
    const printer = state.savedPrinters.find((p) => p.id === printerId);
    if (!printer) return;
    bluetoothPrinterService.setActivePrinter(printerId);
    setIsConnecting(true);
    try {
      await bluetoothPrinterService.connectPrinter(printer.address);
    } catch {
      // Connection error is non-fatal here; user can retry
    } finally {
      setIsConnecting(false);
    }
  };

  const handlePaperWidthChange = (width: PaperWidth) => {
    bluetoothPrinterService.setPaperWidth(width);
  };

  const handleScan = async () => {
    setIsScanning(true);
    setScanMessage(null);
    try {
      const devices = await bluetoothPrinterService.discoverPairedDevices();
      setScanMessage(
        devices.length > 0
          ? `Found ${devices.length} paired Bluetooth printer${devices.length === 1 ? '' : 's'}.`
          : 'No paired printers found. Pair your thermal printer in Android Bluetooth Settings first.'
      );
    } catch (err: any) {
      setScanMessage(err?.message || 'Bluetooth scan failed.');
    } finally {
      setIsScanning(false);
    }
  };

  const handleTestPrint = async () => {
    setIsTesting(true);
    setTestResult(null);
    try {
      const res = await bluetoothPrinterService.printTestReceipt();
      setTestResult(res.message);
    } catch {
      setTestResult('Test print failed.');
    } finally {
      setIsTesting(false);
    }
  };

  const active = state.activePrinter;
  // Before, this always said "Ready"; it now shows the real connection state.
  const statusBadge = isConnecting ? (
    <Badge tone="info" dot>
      Connecting…
    </Badge>
  ) : active?.isConnected ? (
    <Badge tone="success" dot>
      Connected
    </Badge>
  ) : (
    <Badge tone="warning" dot>
      {active ? 'Not connected' : 'None chosen'}
    </Badge>
  );

  return (
    <Modal
      open
      size="md"
      onClose={onClose}
      title="Thermal printer"
      description="Bluetooth ESC/POS receipt printer"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Done
          </Button>
          <Button size="lg" loading={isTesting} leftIcon={<Printer className="h-5 w-5" />} onClick={handleTestPrint}>
            {isTesting ? 'Sending' : 'Test print'}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <div className="flex items-center gap-3 rounded-card border border-line bg-surface-2 p-4">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-control bg-surface text-ink">
            <Printer className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-[12px] font-medium text-muted">Active printer</p>
            <p className="truncate text-sm font-semibold text-ink">{active?.name || 'No printer selected'}</p>
          </div>
          {statusBadge}
        </div>

        <section className="divide-y divide-line rounded-card border border-line">
          <div className="flex flex-wrap items-center justify-between gap-3 p-4">
            <div className="flex items-center gap-2.5">
              <Ruler className="h-4 w-4 text-brand" />
              <div>
                <p className="text-sm font-semibold text-ink">Paper roll</p>
                <p className="text-[12px] text-muted">Width for layout and line wrap</p>
              </div>
            </div>
            <div className="flex gap-2" role="group" aria-label="Paper roll">
              {(['MM58', 'MM80'] as PaperWidth[]).map((w) => (
                <Chip key={w} selected={state.defaultPaperWidth === w} onClick={() => handlePaperWidthChange(w)} className="tabular-nums">
                  {w === 'MM58' ? '58mm' : '80mm'}
                </Chip>
              ))}
            </div>
          </div>
          <div className="flex items-center justify-between gap-3 p-4">
            <div className="flex items-center gap-2.5">
              <Zap className="h-4 w-4 text-warning" />
              <div>
                <p className="text-sm font-semibold text-ink">Auto-print after each bill</p>
                <p className="text-[12px] text-muted">Prints as soon as the order is placed</p>
              </div>
            </div>
            <Switch
              checked={state.autoPrintOnOrder}
              onChange={(next) => bluetoothPrinterService.setAutoPrint(next)}
              label={state.autoPrintOnOrder ? 'Turn auto-print off' : 'Turn auto-print on'}
            />
          </div>
        </section>

        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-[12px] font-semibold uppercase tracking-wide text-muted">Paired printers</h3>
            <Button
              variant="ghost"
              className="-mr-3 text-brand-text"
              disabled={isScanning}
              onClick={handleScan}
              leftIcon={<RefreshCw className={cn('h-4 w-4', isScanning && 'animate-spin motion-reduce:animate-none')} />}
            >
              {isScanning ? 'Scanning…' : 'Scan / pair'}
            </Button>
          </div>

          {scanMessage && (
            <p role="status" className="flex gap-2 rounded-control border border-info/20 bg-info-soft px-3 py-2 text-[13px] text-ink">
              <Info className="mt-0.5 h-4 w-4 shrink-0 text-info" aria-hidden="true" />
              {scanMessage}
            </p>
          )}

          {state.savedPrinters.length === 0 ? (
            <EmptyState icon={<Printer />} title="No printers yet" description="Pair the printer in Android Bluetooth settings, then tap Scan / pair." />
          ) : (
            <ul className="space-y-2">
              {state.savedPrinters.map((printer) => {
                const isSelected = active?.id === printer.id;
                return (
                  <li key={printer.id}>
                    <button
                      type="button"
                      aria-pressed={isSelected}
                      onClick={() => handleSelectPrinter(printer.id)}
                      className={cn(
                        'flex min-h-[60px] w-full items-center gap-3 rounded-control border px-3 py-2 text-left transition-colors',
                        FOCUS_RING,
                        isSelected ? 'border-ink bg-surface-2' : 'border-line bg-surface hover:border-line-strong'
                      )}
                    >
                      <span className={cn('flex h-9 w-9 shrink-0 items-center justify-center rounded-control', isSelected ? 'bg-ink text-surface' : 'bg-surface-2 text-muted')}>
                        <Radio className="h-4 w-4" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span className="truncate text-sm font-semibold text-ink">{printer.name}</span>
                          <Badge size="sm" tone="neutral">
                            {printer.paperWidth === 'MM58' ? '58mm' : '80mm'}
                          </Badge>
                        </span>
                        <span className="block truncate text-[12px] text-muted">Bluetooth ESC/POS · {printer.address || 'Paired device'}</span>
                      </span>
                      {isSelected && <CheckCircle2 className="h-5 w-5 shrink-0 text-success" aria-hidden="true" />}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {testResult && (
          <p role="status" className="rounded-control border border-line bg-surface-2 px-3 py-2 text-[13px] text-ink">
            {testResult}
          </p>
        )}
      </div>
    </Modal>
  );
};
