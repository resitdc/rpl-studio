import antigravityLogo from '@/assets/logos/antigravity.svg';

export interface AntigravityIconProps {
  size?: number;
  className?: string;
}

export function AntigravityIcon({
  size = 16,
  className,
}: AntigravityIconProps) {
  return (
    <img
      src={antigravityLogo}
      alt=""
      width={size}
      height={size}
      aria-hidden="true"
      draggable={false}
      className={className}
    />
  );
}
