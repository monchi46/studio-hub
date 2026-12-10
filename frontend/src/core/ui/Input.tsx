import { forwardRef, type InputHTMLAttributes, type ReactNode } from "react";
import { Search, X } from "lucide-react";

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  hint?: string;
  error?: string | null;
  leftIcon?: ReactNode;
  rightSlot?: ReactNode;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { id, label, hint, error, leftIcon, rightSlot, className = "", ...rest },
  ref
) {
  return (
    <div className="w-full">
      {label && (
        <label
          htmlFor={id}
          className="mb-1.5 block text-xs font-medium tracking-tight text-[var(--text-secondary)]"
        >
          {label}
        </label>
      )}
      <div className="relative flex items-center">
        {leftIcon && (
          <span className="pointer-events-none absolute left-3 text-[var(--text-muted)]">
            {leftIcon}
          </span>
        )}
        <input
          ref={ref}
          id={id}
          aria-invalid={Boolean(error)}
          className={`min-h-[38px] w-full rounded-xl border bg-[var(--bg-surface)] px-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-colors duration-150 ease-out focus:border-[var(--accent)] focus:outline-none disabled:opacity-50 ${
            leftIcon ? "pl-9" : ""
          } ${rightSlot ? "pr-9" : ""} ${
            error ? "border-[var(--untitled-red)]/60" : "border-[var(--border-subtle)] hover:border-[var(--border-strong)]"
          } ${className}`}
          {...rest}
        />
        {rightSlot && <span className="absolute right-2.5 flex items-center">{rightSlot}</span>}
      </div>
      {error ? (
        <p role="alert" className="mt-1.5 text-xs text-[var(--untitled-red)]">
          {error}
        </p>
      ) : hint ? (
        <p className="mt-1.5 text-[11px] text-[var(--text-muted)]">{hint}</p>
      ) : null}
    </div>
  );
});

export interface SearchInputProps extends Omit<InputProps, "leftIcon" | "onChange"> {
  value: string;
  onChange: (value: string) => void;
}

export function SearchInput({ value, onChange, placeholder = "Buscar...", ...rest }: SearchInputProps) {
  return (
    <Input
      type="search"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      leftIcon={<Search className="h-3.5 w-3.5" />}
      rightSlot={
        value ? (
          <button
            type="button"
            onClick={() => onChange("")}
            aria-label="Limpiar búsqueda"
            className="rounded-full p-1 text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-3 w-3" />
          </button>
        ) : undefined
      }
      {...rest}
    />
  );
}
