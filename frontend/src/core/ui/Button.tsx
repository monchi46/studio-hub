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
    "bg-[#ffffff] text-[#000000] font-[580] border border-[#ffffff] hover:bg-[#e5e5ea] hover:border-[#e5e5ea] active:scale-[0.98] disabled:bg-[#262629] disabled:text-[var(--label-3)] disabled:border-transparent",
  secondary:
    "bg-[var(--fill-2)] text-[var(--text)] font-[560] border border-[var(--border)] hover:bg-[#363638] hover:border-[var(--border-hi)] active:scale-[0.98]",
  ghost:
    "bg-transparent text-[var(--label-2)] font-[560] border border-transparent hover:bg-[var(--fill)] hover:text-[var(--text)] active:scale-[0.98]",
  danger:
    "bg-[rgba(255,138,128,0.12)] text-[var(--err)] font-[560] border border-[rgba(255,138,128,0.32)] hover:bg-[rgba(255,138,128,0.20)] active:scale-[0.98]",
  oled:
    "bg-[var(--group)] text-[var(--label-2)] font-[560] border border-[var(--border)] hover:bg-[var(--fill-2)] hover:text-[var(--text)] hover:border-[var(--border-hi)] active:scale-[0.98]",
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  // En móvil (<768px) todo botón es táctil >=44px; en escritorio, como siempre.
  sm: "min-h-[44px] px-3.5 text-[12.5px] gap-1.5 rounded-full md:min-h-[32px]",
  md: "min-h-[44px] px-4 text-[13.5px] gap-2 rounded-full md:min-h-[38px]",
  lg: "min-h-[48px] px-5 text-[14.5px] gap-2 rounded-full md:min-h-[44px]",
  icon: "h-11 w-11 p-0 rounded-full justify-center md:h-8 md:w-8",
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
      className={`inline-flex items-center justify-center whitespace-nowrap select-none tracking-[-0.01em] transition-all duration-150 ease-out cursor-pointer disabled:opacity-40 disabled:pointer-events-none ${VARIANT_CLASSES[variant]} ${SIZE_CLASSES[size]} ${className}`}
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
