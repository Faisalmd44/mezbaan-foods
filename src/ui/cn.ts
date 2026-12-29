import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

// Teach tailwind-merge the kit's custom radius and shadow names so a caller's
// `className="rounded-none"` correctly replaces `rounded-card`.
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      radius: ['control', 'card'],
      shadow: ['pop'],
    },
  },
});

/** Combines kit classes with a caller's `className`; later classes win. */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
