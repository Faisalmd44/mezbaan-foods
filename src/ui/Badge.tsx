import type { HTMLAttributes } from 'react';
import { cn } from './cn';
import { BADGE_DOTS, badgeClass, type BadgeSize, type BadgeTone } from './styles';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  size?: BadgeSize;
  /** Small coloured dot before the text, e.g. for "Paid" / "Due". */
  dot?: boolean;
}

/** Pill-shaped status label. Numbers inside use tabular figures. */
export function Badge({ tone = 'neutral', size = 'md', dot = false, className, children, ...rest }: BadgeProps) {
  return (
    <span className={cn(badgeClass({ tone, size }), className)} {...rest}>
      {dot && <span aria-hidden="true" className={cn('h-1.5 w-1.5 rounded-full', BADGE_DOTS[tone])} />}
      {children}
    </span>
  );
}
