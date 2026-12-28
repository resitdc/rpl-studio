import type { InputHTMLAttributes } from 'react';
import { cn } from '@/utils/cn';
import styles from './Input.module.scss';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  hasError?: boolean;
}

export function Input({ hasError = false, className, ...rest }: InputProps) {
  return (
    <input
      className={cn(styles.input, hasError && styles.error, className)}
      {...rest}
    />
  );
}
