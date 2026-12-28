import { cn } from '@/utils/cn';
import styles from './ToggleSwitch.module.scss';

export interface ToggleSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
}

export function ToggleSwitch({
  checked,
  onChange,
  label,
  disabled = false,
}: ToggleSwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={cn(styles.track, checked && styles.checked)}
      onClick={() => onChange(!checked)}
    >
      <span className={cn(styles.thumb, checked && styles.thumbChecked)} />
    </button>
  );
}
