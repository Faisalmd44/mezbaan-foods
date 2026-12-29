import { cn } from './cn';
import { FOCUS_RING, SWITCH_HIT, switchThumbClass, switchTrackClass } from './styles';

export interface SwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  /** Read by screen readers; also shown as a tooltip. */
  label: string;
  disabled?: boolean;
  className?: string;
}

/** On/off switch with a 44px tap area. */
export function Switch({ checked, onChange, label, disabled, className }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(SWITCH_HIT, FOCUS_RING, className)}
    >
      <span aria-hidden="true" className={switchTrackClass(checked)}>
        <span className={switchThumbClass(checked)} />
      </span>
    </button>
  );
}
