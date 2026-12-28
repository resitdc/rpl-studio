import type { ButtonHTMLAttributes, ReactNode } from 'react';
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
  const classes = [styles.iconButton, active ? styles.active : '', className]
    .filter(Boolean)
    .join(' ');

  return (
    <button
      type="button"
      className={classes}
      aria-label={label}
      title={label}
      {...rest}
    >
      {icon}
    </button>
  );
}
