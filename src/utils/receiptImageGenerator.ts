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
  // Logical thermal receipt proportions (matches on-screen ReceiptView)
  const scale = 2; // 2x crisp retina output (920px wide)
  const width = 460;
  const padX = 32;
  const innerWidth = width - padX * 2;
  const gstinText =
    receipt.gstin !== undefined ? receipt.gstin.trim() : '07AAAAA0000A1Z5';

  const logo = await loadLogoImage('/mezbaan-logo.png');

  // Calculate proportional logo dimensions (no stretching/shrinking)
  let logoDrawW = 0;
  let logoDrawH = 0;
  if (logo && logo.naturalWidth > 0 && logo.naturalHeight > 0) {
    const maxLogoW = 148;
    const maxLogoH = 62;
    const ratio = Math.min(maxLogoW / logo.naturalWidth, maxLogoH / logo.naturalHeight);
    logoDrawW = Math.round(logo.naturalWidth * ratio);
    logoDrawH = Math.round(logo.naturalHeight * ratio);
  }

  // Measure exact height using a temporary context
  const measureCanvas = document.createElement('canvas');
  const mCtx = measureCanvas.getContext('2d')!;
  mCtx.font = '600 15px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';

  let itemBlockHeight = 0;
  for (const line of receipt.lines) {
    const wrapped = wrapText(mCtx, line.name, innerWidth - 105);
    itemBlockHeight += wrapped.length * 20 + 26;
  }

  const headerHeight =
    36 + // top padding
    (logoDrawH > 0 ? logoDrawH + 10 : 34) +
    20 + // subtitle
    (gstinText ? 20 : 0) +
    24; // divider

  const metaHeight =
    22 + // Bill No
    22 + // Date
    22 + // Cashier
    (receipt.customerName ? 22 : 0) +
    24; // divider

  const tableHeaderHeight = 26;

  const totalsHeight =
    24 + // divider
    22 + // Subtotal
    (receipt.discountAmount > 0 ? 22 : 0) +
    22 + // GST
    34 + // TOTAL
    24 + // divider
    24 + // Payment Mode
    (receipt.paymentMode === 'CASH' && receipt.cashReceived != null ? 22 : 0) +
    (receipt.paymentMode === 'CASH' && receipt.changeGiven != null ? 22 : 0);

  const footerHeight = 110; // generous bottom space so nothing ever clips

  const height =
    headerHeight +
    metaHeight +
    tableHeaderHeight +
    itemBlockHeight +
    totalsHeight +
    footerHeight;

  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(scale, scale);

  const monoFont =
    'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace';

  // Soft outer background + clean white receipt card
  ctx.fillStyle = '#F3F4F6';
  ctx.fillRect(0, 0, width, height);

  const cardMargin = 10;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(cardMargin, cardMargin, width - cardMargin * 2, height - cardMargin * 2);

  ctx.strokeStyle = '#E5E7EB';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(cardMargin, cardMargin, width - cardMargin * 2, height - cardMargin * 2);

  let y = 34;

  // Proportional Logo (zero distortion)
  if (logo && logoDrawW > 0 && logoDrawH > 0) {
    ctx.drawImage(logo, (width - logoDrawW) / 2, y, logoDrawW, logoDrawH);
    y += logoDrawH + 12;
  } else {
    ctx.fillStyle = '#111827';
    ctx.font = 'bold 24px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('MEZBAAN', width / 2, y + 20);
    y += 32;
  }

  // Subtitle & GSTIN
  ctx.textAlign = 'center';
  ctx.fillStyle = '#374151';
  ctx.font = `600 14px ${monoFont}`;
  ctx.fillText('Fast Food & Quick Bites', width / 2, y);
  y += 19;

  if (gstinText) {
    ctx.fillStyle = '#6B7280';
    ctx.font = `13px ${monoFont}`;
    ctx.fillText(`GSTIN: ${gstinText}`, width / 2, y);
    y += 18;
  }

  const drawDashedDivider = () => {
    y += 8;
    ctx.save();
    ctx.setLineDash([5, 4]);
    ctx.strokeStyle = '#D1D5DB';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(padX, y);
    ctx.lineTo(width - padX, y);
    ctx.stroke();
    ctx.restore();
    y += 18;
  };

  const drawLeftRight = (
    left: string,
    right: string,
    bold = false,
    size = 14,
    color = '#111827'
  ) => {
    ctx.fillStyle = color;
    ctx.font = `${bold ? '700 ' : '400 '}${size}px ${monoFont}`;
    ctx.textAlign = 'left';
    ctx.fillText(left, padX, y);
    ctx.textAlign = 'right';
    ctx.fillText(right, width - padX, y);
    y += size + 8;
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

  drawLeftRight('Bill No:', receipt.billNumber, true, 14, '#111827');
  drawLeftRight('Date:', dateFormatted, false, 13, '#374151');
  drawLeftRight('Cashier:', receipt.staffName || 'Admin', false, 13, '#374151');
  if (receipt.customerName) {
    drawLeftRight('Customer:', receipt.customerName, true, 13, '#111827');
  }

  drawDashedDivider();

  drawLeftRight('ITEM / QTY X RATE', 'TOTAL', true, 13, '#4B5563');
  y += 2;

  for (const line of receipt.lines) {
    ctx.fillStyle = '#111827';
    ctx.font = `700 15px ${monoFont}`;
    ctx.textAlign = 'left';
    const nameLines = wrapText(ctx, line.name, innerWidth - 105);
    for (const nl of nameLines) {
      ctx.fillText(nl, padX, y);
      y += 20;
    }

    ctx.fillStyle = '#4B5563';
    ctx.font = `13.5px ${monoFont}`;
    ctx.textAlign = 'left';
    ctx.fillText(`${line.qty} x ₹${formatPrice(line.unitPrice)}`, padX, y);

    ctx.fillStyle = '#111827';
    ctx.font = `700 14.5px ${monoFont}`;
    ctx.textAlign = 'right';
    ctx.fillText(`₹${formatPrice(line.lineTotal)}`, width - padX, y);
    y += 25;
  }

  drawDashedDivider();

  drawLeftRight('Subtotal:', `₹${formatPrice(receipt.subtotal)}`, false, 14, '#374151');
  if (receipt.discountAmount > 0) {
    drawLeftRight(
      'Discount:',
      `-₹${formatPrice(receipt.discountAmount)}`,
      false,
      14,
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
    14,
    '#6B7280'
  );

  y += 4;
  drawLeftRight('TOTAL:', `₹${formatPrice(receipt.total)}`, true, 21, '#000000');
  drawDashedDivider();

  drawLeftRight('Payment Mode:', receipt.paymentMode, true, 14.5, '#111827');
  if (receipt.paymentMode === 'CASH' && receipt.cashReceived != null) {
    drawLeftRight('Cash Received:', `₹${formatPrice(receipt.cashReceived)}`, false, 13.5);
  }
  if (receipt.paymentMode === 'CASH' && receipt.changeGiven != null) {
    drawLeftRight('Change:', `₹${formatPrice(receipt.changeGiven)}`, false, 13.5);
  }

  y += 14;
  ctx.textAlign = 'center';
  ctx.fillStyle = '#111827';
  ctx.font = `700 14px ${monoFont}`;
  ctx.fillText('Thank you for dining with', width / 2, y);
  y += 19;
  ctx.fillText('MEZBAAN!', width / 2, y);
  y += 24;
  ctx.fillStyle = '#9CA3AF';
  ctx.font = `12px ${monoFont}`;
  ctx.fillText('* * * HAVE A GREAT DAY * * *', width / 2, y);

  return canvas.toDataURL('image/png');
}
