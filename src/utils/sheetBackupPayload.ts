// Backup payload sent to the Google Sheet (kept free of Capacitor imports so it can be tested).
import { exportAppDataJSON } from '../data/storage';

/**
 * Full backup (same as the file export, which already includes khata,
 * purchases, recipes, salary, attendance + attendanceByName) with inline
 * base64 menu images removed, so a Google Sheet cell's 50k-char limit is
 * not exceeded.
 */
export function buildCompactBackupJSON(): string {
  const raw = exportAppDataJSON();
  try {
    const parsed = JSON.parse(raw);
    // The Sheet copy is readable by anyone with the link: never include the
    // audit log (also too big for one cell). PINs are already excluded by the export.
    delete parsed.auditLog;
    if (Array.isArray(parsed.menuItems)) {
      parsed.menuItems = parsed.menuItems.map((item: any) => ({
        ...item,
        imageUrl: item.imageUrl && String(item.imageUrl).startsWith('data:') ? '' : item.imageUrl
      }));
    }
    return JSON.stringify(parsed);
  } catch {
    return raw;
  }
}

