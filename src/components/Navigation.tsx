import React, { useState, useEffect } from 'react';
import { AppScreen, Staff } from '../types';
import { Home, Utensils, ReceiptText, BookOpen, Users, Printer, Settings as SettingsIcon, Sparkles } from 'lucide-react';
import { bluetoothPrinterService } from '../utils/bluetoothPrinterService';
import { cn } from '../ui';
import { FOCUS_RING, PRESS } from '../ui/styles';

interface NavigationProps {
  currentScreen: AppScreen;
  onNavigate: (screen: AppScreen) => void;
  currentStaff: Staff;
  onOpenPrinterModal: () => void;
  onOpenAiModal?: () => void;
  /** Phase 3: which screens the signed-in person may open (tabs they can't open are hidden). */
  canOpen?: (screen: AppScreen) => boolean;
  /** Phase 3: tapping the staff badge opens "Switch user". */
  onSwitchUser?: () => void;
}

/** Height of the bottom bar, without the phone's gesture area. Floating bars sit above it. */
export const BOTTOM_NAV_HEIGHT_PX = 64;

const iconButton = cn(
  'relative inline-flex h-11 min-w-[44px] shrink-0 items-center justify-center gap-1.5 rounded-control border border-line bg-surface px-2.5 text-ink hover:border-line-strong',
  FOCUS_RING,
  PRESS,
);

export const Navigation: React.FC<NavigationProps> = ({
  currentScreen,
  onNavigate,
  currentStaff,
  onOpenPrinterModal,
  onOpenAiModal,
  canOpen,
  onSwitchUser
}) => {
  const [activePrinter, setActivePrinter] = useState(
    bluetoothPrinterService.getState().activePrinter
  );

  useEffect(() => {
    const unsub = bluetoothPrinterService.subscribe(() => {
      setActivePrinter(bluetoothPrinterService.getState().activePrinter);
    });
    return () => unsub();
  }, []);

  // Settings lives in the header (gear), so the bottom bar keeps five tabs.
  const allNavItems: { screen: AppScreen; label: string; icon: React.FC<{ className?: string }> }[] = [
    { screen: 'HOME', label: 'Home', icon: Home },
    { screen: 'POS', label: 'Billing', icon: Utensils },
    { screen: 'SALES', label: 'Sales', icon: ReceiptText },
    { screen: 'MENU', label: 'Menu', icon: BookOpen },
    { screen: 'STAFF', label: 'Staff', icon: Users }
  ];
  const navItems = canOpen ? allNavItems.filter((i) => canOpen(i.screen)) : allNavItems;
  const showSettingsShortcut = canOpen ? canOpen('SETTINGS') : true;
  const printerLabel = activePrinter
    ? `Bluetooth printer: ${activePrinter.name} (${activePrinter.paperWidth === 'MM58' ? '58mm' : '80mm'}), ${activePrinter.isConnected ? 'connected' : 'not connected'}`
    : 'Connect Bluetooth thermal printer';

  return (
    <>
      {/* Top bar */}
      <header className="sticky top-0 z-30 border-b border-line bg-surface pt-[env(safe-area-inset-top,0px)]">
        <div className="flex h-14 items-center justify-between gap-2 px-3 sm:px-4">
          <div className="flex min-w-0 shrink items-center gap-2.5">
            <img
              src="/mezbaan-logo.png"
              alt="MEZBAAN"
              className="h-8 w-8 shrink-0 rounded-[10px] bg-ink object-contain p-1 dark:bg-canvas"
              onError={(e) => {
                (e.target as HTMLElement).style.display = 'none';
              }}
            />
            {/* Name shown only when it fits in full (no "MEZBA…"); the logo always stays. */}
            <div className="hidden shrink-0 leading-tight min-[480px]:block">
              <h1 className="whitespace-nowrap text-[15px] font-bold tracking-tight text-ink">MEZBAAN</h1>
              <p className="hidden text-[11px] text-muted md:block">Fast Food & Quick Service</p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {onOpenAiModal && (
              <button
                type="button"
                onClick={onOpenAiModal}
                aria-label="Business AI assistant"
                title="Mezbaan Business AI Assistant"
                className={cn(iconButton, 'border-ink bg-ink text-surface hover:border-ink')}
              >
                <Sparkles className="h-4 w-4 text-brand" />
                <span className="text-[12px] font-bold">AI</span>
              </button>
            )}

            <button type="button" onClick={onOpenPrinterModal} aria-label={printerLabel} title={printerLabel} className={iconButton}>
              <Printer className="h-4 w-4" />
              <span
                aria-hidden="true"
                className={cn(
                  'absolute right-1.5 top-1.5 h-2 w-2 rounded-full ring-2 ring-surface',
                  activePrinter?.isConnected ? 'bg-success' : 'bg-warning'
                )}
              />
              <span className="hidden text-[11px] font-semibold tabular-nums text-muted sm:inline">
                {activePrinter?.paperWidth === 'MM80' ? '80mm' : '58mm'}
              </span>
            </button>

            <button
              type="button"
              onClick={() => (onSwitchUser ? onSwitchUser() : onNavigate('STAFF'))}
              aria-label={`Signed in as ${currentStaff.name}. Switch user`}
              title="Switch user"
              className={cn(iconButton, 'max-w-[120px] rounded-full pl-2 pr-3 sm:max-w-none')}
            >
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand-soft text-[12px] font-bold text-brand-text">
                {currentStaff.name.trim().charAt(0).toUpperCase() || '?'}
              </span>
              <span className="truncate text-[13px] font-semibold">{currentStaff.name}</span>
            </button>

            {showSettingsShortcut && (
              <button
                type="button"
                onClick={() => onNavigate('SETTINGS')}
                aria-label="Settings"
                aria-current={currentScreen === 'SETTINGS' ? 'page' : undefined}
                title="Settings"
                className={cn(iconButton, currentScreen === 'SETTINGS' && 'border-ink bg-ink text-surface hover:border-ink')}
              >
                <SettingsIcon className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Bottom tabs */}
      <nav
        aria-label="Main"
        className="fixed bottom-0 left-0 right-0 z-40 border-t border-line bg-surface"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
      >
        <div className="mx-auto flex h-16 max-w-lg items-stretch justify-around px-2">
          {navItems.map(({ screen, label, icon: Icon }) => {
            const isSelected = currentScreen === screen;
            return (
              <button
                key={screen}
                type="button"
                onClick={() => onNavigate(screen)}
                aria-current={isSelected ? 'page' : undefined}
                className={cn(
                  'relative flex min-w-[56px] flex-1 flex-col items-center justify-center gap-1 rounded-control outline-none focus-visible:bg-surface-2',
                  'transition-colors duration-150 motion-reduce:transition-none',
                  isSelected ? 'text-ink' : 'text-muted hover:text-ink'
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'absolute top-0 h-[3px] w-8 rounded-b-full transition-opacity',
                    isSelected ? 'bg-brand opacity-100' : 'opacity-0'
                  )}
                />
                <Icon className={cn('h-[22px] w-[22px]', isSelected ? 'text-brand' : '')} />
                <span className={cn('text-[11px]', isSelected ? 'font-bold' : 'font-medium')}>{label}</span>
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
};
