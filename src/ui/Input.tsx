import { forwardRef, useId, type InputHTMLAttributes, type ReactNode } from 'react';
import { cn } from './cn';
import { inputClass } from './styles';

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'prefix'> {
  label?: ReactNode;
  /** Help text under the field. Hidden while an error is shown. */
  hint?: ReactNode;
  /** Error text under the field; also marks the field invalid for screen readers. */
  error?: ReactNode;
  /** Short text or icon inside the field on the left, e.g. "₹". */
  prefix?: ReactNode;
  /** Short text inside the field on the right, e.g. "kg". */
  suffix?: ReactNode;
  /** Money or quantity field: number keyboard and aligned digits. */
  numeric?: boolean;
  /** Classes for the outer wrapper (label + field + help text). */
  wrapperClassName?: string;
}

/** Text field with label, help text and error, at least 44px tall. */
export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { label, hint, error, prefix, suffix, numeric = false, id, className, wrapperClassName, inputMode, ...rest },
  ref,
) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const hintId = `${inputId}-hint`;
  const errorId = `${inputId}-error`;
  const describedBy = error ? errorId : hint ? hintId : undefined;

  return (
    <div className={cn('space-y-1.5', wrapperClassName)}>
      {label && (
        <label htmlFor={inputId} className="block text-[13px] font-medium text-ink">
          {label}
        </label>
      )}
      <div className="relative">
        {prefix && (
          <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-[15px] text-muted [&>svg]:h-4 [&>svg]:w-4">
            {prefix}
          </span>
        )}
        <input
          ref={ref}
          id={inputId}
          inputMode={inputMode ?? (numeric ? 'decimal' : undefined)}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          className={cn(inputClass({ invalid: !!error, numeric, hasPrefix: !!prefix, hasSuffix: !!suffix }), className)}
          {...rest}
        />
        {suffix && (
          <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-[13px] text-muted">
            {suffix}
          </span>
        )}
      </div>
      {error ? (
        <p id={errorId} className="text-[12px] font-medium text-danger">
          {error}
        </p>
      ) : hint ? (
        <p id={hintId} className="text-[12px] text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
});
