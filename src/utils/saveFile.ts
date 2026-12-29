// Saves a text file: Downloads (native BackupPlugin) on Android, a download in the browser.
import { Capacitor, registerPlugin } from '@capacitor/core';

interface BackupPluginApi {
  exportBackup(opts: { filename: string; content: string }): Promise<{ success: boolean; path: string }>;
}
const BackupPlugin = registerPlugin<BackupPluginApi>('BackupPlugin');

/** Returns where the file went. Throws if it could not be saved on the phone. */
export async function saveTextFile(filename: string, content: string): Promise<string> {
  if (Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('BackupPlugin')) {
    const r = await BackupPlugin.exportBackup({ filename, content });
    return r.path;
  }
  const blob = new Blob([content], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return `Downloads/${filename}`;
}
