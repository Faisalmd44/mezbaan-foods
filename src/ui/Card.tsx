import { forwardRef, type ButtonHTMLAttributes, type HTMLAttributes, type ReactNode } from 'react';
import { cn } from './cn';
import { cardClass, type CardPadding } from './styles';

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  padding?: CardPadding;
}

/** White (or dark slate) surface with a 1px border and 16px corners. No heavy shadow. */
export const Card = forwardRef<HTMLDivElement, CardProps>(function Card({ padding = 'md', className, ...rest }, ref) {
  return <div ref={ref} className={cn(cardClass({ padding }), className)} {...rest} />;
});

export interface CardButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  padding?: CardPadding;
}

/** A whole card that is tappable, e.g. a dashboard tile that opens a screen. */
export const CardButton = forwardRef<HTMLButtonElement, CardButtonProps>(function CardButton(
  { padding = 'md', className, type = 'button', ...rest },
  ref,
) {
  return <button ref={ref} type={type} className={cn(cardClass({ padding, interactive: true }), className)} {...rest} />;
});

export interface CardHeaderProps {
  title: ReactNode;
  subtitle?: ReactNode;
  /** Small icon shown in a tinted square on the left. */
  icon?: ReactNode;
  /** Button or badge on the right. */
  action?: ReactNode;
  className?: string;
}

export function CardHeader({ title, subtitle, icon, action, className }: CardHeaderProps) {
  return (
    <div className={cn('flex items-start gap-3', className)}>
      {icon && (
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-control bg-brand-soft text-brand-text [&>svg]:h-5 [&>svg]:w-5">
          {icon}
        </div>
      )}
      <div className="min-w-0 flex-1">
        <h3 className="text-[15px] font-semibold leading-6 text-ink">{title}</h3>
        {subtitle && <p className="mt-0.5 text-[13px] leading-5 text-muted">{subtitle}</p>}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </div>
  );
}
