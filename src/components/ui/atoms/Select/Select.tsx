import type { SelectHTMLAttributes } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/utils/cn';
import styles from './Select.module.scss';

export interface SelectProps
  extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'> {
  size?: 'sm' | 'md';
  fullWidth?: boolean;
  wrapperClassName?: string;
}

export function Select({
  size = 'md',
  fullWidth = false,
  className,
  wrapperClassName,
  children,
  ...props
}: SelectProps) {
  return (
    <div
      className={cn(
        styles.wrapper,
        fullWidth && styles.fullWidth,
        wrapperClassName,
      )}
    >
      <select
        className={cn(
          styles.select,
          size === 'sm' && styles.sizeSm,
          className,
        )}
        {...props}
      >
        {children}
      </select>
      <ChevronDown size={14} className={styles.chevron} aria-hidden="true" />
    </div>
  );
}
