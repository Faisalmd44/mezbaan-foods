// Phase 7b: the listening screen shown in the AI window while the mic is on.
import React from 'react';
import { Mic, X, Check } from 'lucide-react';
import type { ListenPhase } from '../voice/listenSession';
import type { VoiceLanguage } from '../data/devicePrefs';
import { Button, cn } from '../ui';

export interface VoiceListenPanelProps {
  phase: ListenPhase;
  language: VoiceLanguage;
  retryReason?: 'language' | 'network';
  /** Live words while speaking. */
  partial: string;
  /** Sound level 0..1, drives the ring around the mic. */
  level: number;
  onDone: () => void;
  onCancel: () => void;
}

const LANG_LABEL: Record<VoiceLanguage, string> = { 'hi-IN': 'Hindi / Hinglish', 'en-IN': 'English' };

function statusText(phase: ListenPhase, language: VoiceLanguage, retryReason?: 'language' | 'network'): string {
  switch (phase) {
    case 'checking':
    case 'asking-permission':
      return 'Mic ki permission…';
    case 'starting':
      return 'Mic khul raha hai…';
    case 'listening':
      return 'Boliye… sun raha hoon';
    case 'hearing':
      return 'Sun raha hoon…';
    case 'processing':
      return 'Samajh raha hoon…';
    case 'retrying':
      return retryReason === 'network'
        ? 'Internet nahi hai. Offline sun raha hoon, dobara bolein'
        : `${language === 'en-IN' ? 'Hindi' : 'English'} voice nahi mili. ${LANG_LABEL[language]} mein dobara bolein`;
    default:
      return '';
  }
}

export const VoiceListenPanel: React.FC<VoiceListenPanelProps> = ({ phase, language, retryReason, partial, level, onDone, onCancel }) => {
  const live = phase === 'listening' || phase === 'hearing' || phase === 'retrying';
  // The ring grows with the voice; it stays still when the phone asks for less motion.
  const scale = live ? 1 + Math.min(1, Math.max(0, level)) * 0.45 : 1;
  return (
    <div className="rounded-card border border-line bg-surface p-4" role="region" aria-label="Listening">
      <div className="flex items-center gap-4">
        <div className="relative flex h-16 w-16 shrink-0 items-center justify-center">
          <span
            aria-hidden
            className={cn('absolute inset-0 rounded-full bg-brand-soft transition-transform duration-100 motion-reduce:transition-none', live && 'motion-safe:animate-pulse')}
            style={{ transform: `scale(${scale})` }}
          />
          <span className="relative flex h-12 w-12 items-center justify-center rounded-full bg-brand-fill text-on-brand">
            <Mic className="h-6 w-6" />
          </span>
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold text-ink" role="status" aria-live="polite">
            {statusText(phase, language, retryReason)}
          </p>
          <p className="mt-0.5 text-[12px] text-muted">{LANG_LABEL[language]} • Settings mein badlein</p>
        </div>
      </div>

      <p
        className={cn(
          'mt-3 min-h-[44px] rounded-control bg-surface-2 px-3 py-2.5 text-[14px] leading-relaxed',
          partial ? 'text-ink' : 'text-muted'
        )}
      >
        {partial || 'Jaise: "Rahul ka bill, 2 zinger burger aur ek coke, UPI"'}
      </p>

      <div className="mt-3 grid grid-cols-2 gap-2">
        <Button variant="secondary" onClick={onCancel}>
          <X className="h-4 w-4" />
          Cancel
        </Button>
        <Button onClick={onDone} disabled={phase === 'processing' || phase === 'checking' || phase === 'asking-permission'}>
          <Check className="h-4 w-4" />
          Done
        </Button>
      </div>
    </div>
  );
};
