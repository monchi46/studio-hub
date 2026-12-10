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
    "bg-[var(--untitled-label-primary)] text-[var(--untitled-bg-primary)] font-medium border border-transparent hover:opacity-90 active:scale-[0.98]",
  secondary:
    "bg-[var(--bg-surface)] text-[var(--text-primary)] font-medium border border-[var(--border-subtle)] hover:bg-[var(--bg-surface-hover)] active:scale-[0.98]",
  ghost:
    "bg-transparent text-[var(--text-secondary)] font-medium border border-transparent hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] active:scale-[0.98]",
  danger:
    "bg-[var(--untitled-red)]/10 text-[var(--untitled-red)] font-medium border border-[var(--untitled-red)]/40 hover:bg-[var(--untitled-red)]/20 active:scale-[0.98]",
  oled:
    "bg-[var(--bg-elevated)] text-[var(--text-secondary)] font-medium border border-[var(--border-subtle)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] active:scale-[0.98]",
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: "min-h-[34px] px-3 text-xs gap-1.5 rounded-full",
  md: "min-h-[38px] px-3.5 text-xs gap-2 rounded-full",
  lg: "min-h-[42px] px-4 text-sm gap-2 rounded-full",
  icon: "h-9 w-9 p-0 rounded-full justify-center",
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
