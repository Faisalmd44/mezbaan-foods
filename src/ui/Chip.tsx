import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { cn } from './cn';
import { chipClass } from './styles';

export interface ChipProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  selected?: boolean;
  /** Full width with 12px corners, for grids of choices (payment modes). */
  block?: boolean;
}

/** Tappable pill that can be on or off. Announces its state with aria-pressed. */
export const Chip = forwardRef<HTMLButtonElement, ChipProps>(function Chip(
  { selected = false, block = false, className, type = 'button', ...rest },
  ref,
) {
  return <button ref={ref} type={type} aria-pressed={selected} className={cn(chipClass({ selected, block }), className)} {...rest} />;
});
