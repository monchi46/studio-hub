import type { ButtonHTMLAttributes, ReactNode } from "react";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "oled";
export type ButtonSize = "sm" | "md" | "lg" | "icon";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    "bg-[#F59E0B] text-[#09090B] font-semibold border border-[#FBBF24]/60 shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_2px_8px_rgba(245,158,11,0.22)] hover:bg-[#FBBF24] active:scale-[0.98]",
  secondary:
    "studio-control text-[var(--text-primary)] font-medium hover:bg-[#252A35] hover:border-[var(--border-strong)] active:scale-[0.98]",
  ghost:
    "bg-transparent text-[var(--text-secondary)] font-medium border border-transparent hover:bg-white/[0.05] hover:text-[var(--text-primary)] active:scale-[0.98]",
  danger:
    "bg-red-500/12 text-red-300 font-medium border border-red-500/30 hover:bg-red-500/20 hover:text-red-200 active:scale-[0.98]",
  oled:
    "oled-well text-[var(--text-secondary)] font-medium hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] active:scale-[0.98]",
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: "min-h-[34px] px-3 text-xs gap-1.5 rounded-lg",
  md: "min-h-[38px] px-3.5 text-xs gap-2 rounded-lg",
  lg: "min-h-[42px] px-4 text-sm gap-2 rounded-lg",
  icon: "h-9 w-9 p-0 rounded-lg justify-center",
};

export function Button({
  variant = "secondary",
  size = "md",
  loading = false,
  leftIcon,
  rightIcon,
  disabled,
  className = "",
  children,
  type = "button",
  ...rest
}: ButtonProps) {
  const isDisabled = disabled || loading;

  return (
    <button
      type={type}
      disabled={isDisabled}
      className={`inline-flex items-center justify-center select-none transition-all duration-150 ease-out cursor-pointer disabled:opacity-45 disabled:pointer-events-none ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`}
      {...rest}
    >
      {loading ? (
        <span
          aria-hidden="true"
          className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent"
        />
      ) : (
        leftIcon
      )}
      {children && <span>{children}</span>}
      {!loading && rightIcon}
    </button>
  );
}
