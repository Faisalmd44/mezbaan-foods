import { ReceiptData } from '../types';
import { formatPrice } from './format';

function loadLogoImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function wrapText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.split(' ');
  const lines: string[] = [];
  let current = '';
  for (const w of words) {
    const test = current ? `${current} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && current) {
      lines.push(current);
      current = w;
    } else {
      current = test;
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [text];
}

export async function generateReceiptPngDataUrl(
  receipt: ReceiptData
): Promise<string> {
  const width = 620;
  const padX = 44;
  const innerWidth = width - padX * 2;
  const gstinText =
    receipt.gstin !== undefined ? receipt.gstin.trim() : '07AAAAA0000A1Z5';

  // Measure dynamic height first
  const measureCanvas = document.createElement('canvas');
  const mCtx = measureCanvas.getContext('2d')!;
  mCtx.font = 'bold 24px monospace';

  let itemBlockHeight = 0;
  for (const line of receipt.lines) {
    const wrapped = wrapText(mCtx, line.name, innerWidth - 130);
    itemBlockHeight += wrapped.length * 30 + 34;
  }

  const extraLines =
    (receipt.customerName ? 34 : 0) +
    (gstinText ? 30 : 0) +
    (receipt.discountAmount > 0 ? 34 : 0) +
    (receipt.paymentMode === 'CASH' && receipt.cashReceived != null ? 34 : 0) +
    (receipt.paymentMode === 'CASH' && receipt.changeGiven != null ? 34 : 0);

  const height = 560 + itemBlockHeight + extraLines;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  // White crisp receipt background + subtle border
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  ctx.strokeStyle = '#E2E4E8';
  ctx.lineWidth = 4;
  ctx.strokeRect(12, 12, width - 24, height - 24);

  // Top accent bar
  ctx.fillStyle = '#1E1E24';
  ctx.fillRect(12, 12, width - 24, 10);

  let y = 52;

  // Logo
  const logo = await loadLogoImage('/mezbaan-logo.png');
  if (logo) {
    const logoSize = 72;
    ctx.drawImage(logo, (width - logoSize) / 2, y, logoSize, logoSize);
    y += logoSize + 14;
  } else {
    ctx.fillStyle = '#1E1E24';
    ctx.font = 'bold 34px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('MEZBAAN', width / 2, y + 26);
    y += 42;
  }

  // Subtitle & GSTIN
  ctx.textAlign = 'center';
  ctx.fillStyle = '#374151';
  ctx.font = 'bold 21px monospace';
  ctx.fillText('Fast Food & Quick Bites', width / 2, y);
  y += 28;

  if (gstinText) {
    ctx.fillStyle = '#6B7280';
    ctx.font = '19px monospace';
    ctx.fillText(`GSTIN: ${gstinText}`, width / 2, y);
    y += 30;
  }

  const drawDashedDivider = () => {
    y += 10;
    ctx.save();
    ctx.setLineDash([8, 6]);
    ctx.strokeStyle = '#9CA3AF';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(padX, y);
    ctx.lineTo(width - padX, y);
    ctx.stroke();
    ctx.restore();
    y += 26;
  };

  const drawLeftRight = (
    left: string,
    right: string,
    bold = false,
    size = 21,
    color = '#111827'
  ) => {
    ctx.fillStyle = color;
    ctx.font = `${bold ? 'bold ' : ''}${size}px monospace`;
    ctx.textAlign = 'left';
    ctx.fillText(left, padX, y);
    ctx.textAlign = 'right';
    ctx.fillText(right, width - padX, y);
    y += size + 12;
  };

  drawDashedDivider();

  const dateObj = new Date(receipt.timestamp || Date.now());
  const dateFormatted = dateObj.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  });

  drawLeftRight('Bill No:', receipt.billNumber, true, 21);
  drawLeftRight('Date:', dateFormatted, false, 20, '#374151');
  drawLeftRight('Cashier:', receipt.staffName || 'Admin', false, 20, '#374151');
  if (receipt.customerName) {
    drawLeftRight('Customer:', receipt.customerName, true, 20, '#111827');
  }

  drawDashedDivider();

  drawLeftRight('ITEM / QTY X RATE', 'TOTAL', true, 20, '#4B5563');
  y += 4;

  for (const line of receipt.lines) {
    ctx.fillStyle = '#111827';
    ctx.font = 'bold 23px monospace';
    ctx.textAlign = 'left';
    const nameLines = wrapText(ctx, line.name, innerWidth - 135);
    for (const nl of nameLines) {
      ctx.fillText(nl, padX, y);
      y += 29;
    }

    ctx.fillStyle = '#4B5563';
    ctx.font = '20px monospace';
    ctx.textAlign = 'left';
    ctx.fillText(
      `${line.qty} x ₹${formatPrice(line.unitPrice)}`,
      padX,
      y
    );

    ctx.fillStyle = '#111827';
    ctx.font = 'bold 22px monospace';
    ctx.textAlign = 'right';
    ctx.fillText(`₹${formatPrice(line.lineTotal)}`, width - padX, y);
    y += 34;
  }

  drawDashedDivider();

  drawLeftRight('Subtotal:', `₹${formatPrice(receipt.subtotal)}`, false, 21, '#374151');
  if (receipt.discountAmount > 0) {
    drawLeftRight(
      'Discount:',
      `-₹${formatPrice(receipt.discountAmount)}`,
      false,
      21,
      '#059669'
    );
  }
  const gstLabel =
    receipt.taxRate > 0 && receipt.taxAmount > 0
      ? `GST (${receipt.taxRate}%):`
      : 'GST (0%):';
  drawLeftRight(
    gstLabel,
    `₹${formatPrice(receipt.taxAmount || 0)}`,
    false,
    21,
    '#6B7280'
  );

  y += 6;
  drawLeftRight('TOTAL:', `₹${formatPrice(receipt.total)}`, true, 30, '#000000');
  drawDashedDivider();

  drawLeftRight('Payment Mode:', receipt.paymentMode, true, 22, '#111827');
  if (receipt.paymentMode === 'CASH' && receipt.cashReceived != null) {
    drawLeftRight('Cash Received:', `₹${formatPrice(receipt.cashReceived)}`, false, 20);
  }
  if (receipt.paymentMode === 'CASH' && receipt.changeGiven != null) {
    drawLeftRight('Change:', `₹${formatPrice(receipt.changeGiven)}`, false, 20);
  }

  y += 18;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#111827';
  ctx.font = 'bold 21px monospace';
  ctx.fillText('Thank you for dining with', width / 2, y);
  y += 28;
  ctx.fillText('MEZBAAN!', width / 2, y);
  y += 32;
  ctx.fillStyle = '#6B7280';
  ctx.font = '18px monospace';
  ctx.fillText('* * * HAVE A GREAT DAY * * *', width / 2, y);

  return canvas.toDataURL('image/png');
}
