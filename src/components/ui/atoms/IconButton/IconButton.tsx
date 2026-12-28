import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { cn } from '@/utils/cn';
import styles from './IconButton.module.scss';

export interface IconButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  icon: ReactNode;
  active?: boolean;
  label: string;
}

export function IconButton({
  icon,
  active = false,
  label,
  className,
  ...rest
}: IconButtonProps) {
  return (
    <button
      type="button"
      className={cn(styles.iconButton, active && styles.active, className)}
      aria-label={label}
      title={label}
      {...rest}
    >
      {icon}
    </button>
  );
}
