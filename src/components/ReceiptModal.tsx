// Receipt popup after a sale / from Sales. Phase 6h: the frame is rebuilt with
// the kit. The printed receipt itself (ReceiptView, print stylesheet and the
// Bluetooth ESC/POS output) is unchanged, as AGENTS.md requires.
import React, { useState, useEffect } from 'react';
import { ReceiptData, PaperWidth } from '../types';
import { ReceiptView } from './ReceiptView';
import { Printer, MessageCircle, ChevronDown, RotateCcw, CheckCircle2 } from 'lucide-react';
import { formatPrice } from '../utils/format';
import { generateReceiptPngDataUrl } from '../utils/receiptImageGenerator';
import { registerPlugin } from '@capacitor/core';
import { findBill, refundableAmount, refundedAmount } from '../refunds/refunds';
import { RefundModal } from './RefundModal';
import { bluetoothPrinterService, BluetoothPrinter } from '../utils/bluetoothPrinterService';
import { Badge, Button, Chip, Modal, cn } from '../ui';
import { FOCUS_RING } from '../ui/styles';

const ShareImage = registerPlugin<{
  sharePng: (opts: { base64Data: string; fileName: string; title: string; text?: string }) => Promise<{ shared: boolean }>;
}>('ShareImage');

interface ReceiptModalProps {
  receipt: ReceiptData;
  onDismiss: () => void;
  onNewSale?: () => void;
}

export const ReceiptModal: React.FC<ReceiptModalProps> = ({ receipt, onDismiss, onNewSale }) => {
  const [printerState, setPrinterState] = useState(bluetoothPrinterService.getState());
  const [paperWidth, setPaperWidth] = useState<PaperWidth>(printerState.defaultPaperWidth || 'MM58');
  const [isPrinting, setIsPrinting] = useState(false);
  const [printStatus, setPrintStatus] = useState<string | null>(null);
  const [showPrinterSelect, setShowPrinterSelect] = useState(false);
  // Phase 4b: refunds for bills that are saved in Sales.
  const [showRefund, setShowRefund] = useState(false);
  const [refundTick, setRefundTick] = useState(0);
  const storedBill = React.useMemo(() => findBill(receipt.billNumber), [receipt.billNumber, refundTick]);
  const alreadyRefunded = storedBill ? refundedAmount(storedBill.bill.billNumber) : 0;
  const leftToRefund = storedBill ? refundableAmount(storedBill) : 0;

  useEffect(() => {
    const unsub = bluetoothPrinterService.subscribe(() => {
      setPrinterState(bluetoothPrinterService.getState());
    });
    return () => unsub();
  }, []);

  // Auto-print on order completion if enabled
  useEffect(() => {
    if (printerState.autoPrintOnOrder) {
      handleBluetoothPrint();
    }
    // Runs once when the receipt opens.
  }, []);

  const handleBluetoothPrint = async () => {
    setIsPrinting(true);
    setPrintStatus(null);
    try {
      const res = await bluetoothPrinterService.printReceipt(receipt, paperWidth);
      setPrintStatus(res.message);
      setTimeout(() => setPrintStatus(null), 4000);
    } catch {
      setPrintStatus('Failed to send print command.');
    } finally {
      setIsPrinting(false);
    }
  };

  const handleDoneNewSale = () => {
    if (onNewSale) onNewSale();
    onDismiss();
  };

  /** Plain-text receipt, used only if the image share fails (same text as before). */
  const buildShareText = (): string => {
    const gstinText = receipt.gstin !== undefined ? receipt.gstin.trim() : '07AAAAA0000A1Z5';
    const lines = [
      'MEZBAAN',
      'Fast Food & Quick Bites',
      ...(gstinText ? [`GSTIN: ${gstinText}`] : []),
      `Bill No: ${receipt.billNumber}`,
      '--------------------------------',
      ...receipt.lines.map((line) => `${line.name}  x${line.qty}  Rs.${formatPrice(line.lineTotal)}`),
      '--------------------------------',
      `Subtotal: Rs.${formatPrice(receipt.subtotal)}`,
      ...(receipt.discountAmount > 0 ? [`Discount: -Rs.${formatPrice(receipt.discountAmount)}`] : []),
      ...(receipt.taxRate > 0 && receipt.taxAmount > 0 ? [`GST (${receipt.taxRate}%): Rs.${formatPrice(receipt.taxAmount)}`] : [`GST (0%): Rs.0.00`]),
      `TOTAL: Rs.${formatPrice(receipt.total)}`,
      `Payment: ${receipt.paymentMode}`,
      ...(receipt.paymentMode === 'CASH' && receipt.cashReceived != null ? [`Cash Received: Rs.${formatPrice(receipt.cashReceived)}`] : []),
      ...(receipt.paymentMode === 'CASH' && receipt.changeGiven != null ? [`Change Returned: Rs.${formatPrice(receipt.changeGiven)}`] : []),
      '--------------------------------',
      'Thank you for visiting MEZBAAN!',
    ];
    return lines.join('\n');
  };

  const handleShareReceiptImage = async () => {
    try {
      const pngDataUrl = await generateReceiptPngDataUrl(receipt);
      const caption = `Mezbaan Invoice ${receipt.billNumber} — Total: ₹${formatPrice(receipt.total)}`;

      // Try native Android Capacitor ShareImage plugin first (sends real PNG image to WhatsApp)
      try {
        await ShareImage.sharePng({
          base64Data: pngDataUrl,
          fileName: `${receipt.billNumber || 'Mezbaan_Receipt'}.png`,
          title: `Share Receipt ${receipt.billNumber}`,
          text: caption,
        });
        return;
      } catch {
        // Fallback to Web Share API with PNG File if running in mobile browser
      }

      const res = await fetch(pngDataUrl);
      const blob = await res.blob();
      const file = new File([blob], `${receipt.billNumber || 'Mezbaan_Receipt'}.png`, { type: 'image/png' });

      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: `Mezbaan Bill ${receipt.billNumber}`, text: caption });
        return;
      }

      // Desktop / fallback download PNG
      const link = document.createElement('a');
      link.href = pngDataUrl;
      link.download = `${receipt.billNumber || 'Mezbaan_Receipt'}.png`;
      link.click();
    } catch {
      window.open(`https://wa.me/?text=${encodeURIComponent(buildShareText())}`, '_blank');
    }
  };

  const active = printerState.activePrinter;

  return (
    <>
      <Modal
        open
        size="md"
        onClose={onDismiss}
        title="Receipt"
        description={`${receipt.billNumber} · ₹${formatPrice(receipt.total)}`}
        footer={
          <div className="grid w-full grid-cols-3 gap-2">
            <Button size="lg" loading={isPrinting} leftIcon={<Printer className="h-5 w-5" />} onClick={handleBluetoothPrint}>
              {isPrinting ? 'Printing' : 'Print'}
            </Button>
            <Button variant="secondary" size="lg" leftIcon={<MessageCircle className="h-5 w-5 text-success" />} onClick={handleShareReceiptImage}>
              WhatsApp
            </Button>
            <Button variant="inverse" size="lg" onClick={handleDoneNewSale}>
              Done
            </Button>
          </div>
        }
      >
        <div className="space-y-4">
          {/* Printer + paper */}
          <div className="rounded-card border border-line">
            <div className="flex items-center gap-3 px-3 py-2">
              <span className={cn('h-2 w-2 shrink-0 rounded-full', active?.isConnected ? 'bg-success' : 'bg-warning')} aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="text-[12px] text-muted">Printer</p>
                <p className="truncate text-[13px] font-semibold text-ink">{active ? active.name : 'Thermal BT Printer'}</p>
              </div>
              {printerState.savedPrinters.length > 0 && (
                <button
                  type="button"
                  aria-expanded={showPrinterSelect}
                  onClick={() => setShowPrinterSelect(!showPrinterSelect)}
                  className={cn('inline-flex min-h-[44px] items-center gap-1 rounded-control px-2 text-[13px] font-semibold text-brand-text', FOCUS_RING)}
                >
                  Change <ChevronDown className={cn('h-4 w-4 transition-transform', showPrinterSelect && 'rotate-180')} />
                </button>
              )}
            </div>
            {showPrinterSelect && (
              <ul className="divide-y divide-line border-t border-line">
                {printerState.savedPrinters.map((p: BluetoothPrinter) => {
                  const on = active?.id === p.id;
                  return (
                    <li key={p.id}>
                      <button
                        type="button"
                        aria-pressed={on}
                        onClick={() => {
                          bluetoothPrinterService.setActivePrinter(p.id);
                          setPaperWidth(p.paperWidth);
                          setShowPrinterSelect(false);
                        }}
                        className={cn('flex min-h-[48px] w-full items-center justify-between gap-3 px-3 text-left text-[13px] hover:bg-surface-2', FOCUS_RING, on && 'font-semibold')}
                      >
                        <span className="truncate text-ink">{p.name}</span>
                        <span className="flex items-center gap-2">
                          <Badge size="sm">{p.paperWidth === 'MM58' ? '58mm' : '80mm'}</Badge>
                          {on && <CheckCircle2 className="h-4 w-4 text-success" />}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            <div className="flex items-center justify-between gap-3 border-t border-line px-3 py-2">
              <span className="text-[13px] text-muted">Paper</span>
              <div className="flex gap-2" role="group" aria-label="Paper width">
                {(['MM58', 'MM80'] as PaperWidth[]).map((w) => (
                  <Chip key={w} selected={paperWidth === w} onClick={() => setPaperWidth(w)} className="px-3 tabular-nums">
                    {w === 'MM58' ? '58mm' : '80mm'}
                  </Chip>
                ))}
              </div>
            </div>
          </div>

          {printStatus && (
            <p role="status" className="rounded-control border border-line bg-surface-2 px-3 py-2 text-[13px] font-medium text-ink">
              {printStatus}
            </p>
          )}

          {/* The receipt as it prints (unchanged layout) */}
          <div className="flex justify-center rounded-card bg-surface-2 p-3">
            <ReceiptView receipt={receipt} paperWidth={paperWidth} />
          </div>

          {/* Phase 4b: refund status / action (only for bills saved in Sales) */}
          {storedBill && (alreadyRefunded > 0 || leftToRefund > 0) && (
            <div className="flex items-center justify-between gap-3">
              <span className="text-[13px] text-muted tabular-nums">{alreadyRefunded > 0 ? `Refunded ₹${formatPrice(alreadyRefunded)}` : ''}</span>
              {leftToRefund > 0 && (
                <Button variant="ghost" className="-mr-3 text-danger" leftIcon={<RotateCcw className="h-4 w-4" />} onClick={() => setShowRefund(true)}>
                  Refund…
                </Button>
              )}
            </div>
          )}
        </div>
      </Modal>
      {showRefund && storedBill && (
        <RefundModal
          bill={storedBill}
          onClose={(done) => {
            setShowRefund(false);
            if (done) setRefundTick((t) => t + 1);
          }}
        />
      )}
    </>
  );
};
