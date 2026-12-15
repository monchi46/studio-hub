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
          className="mb-1.5 block text-[12px] font-semibold uppercase tracking-[0.03em] text-[var(--label-2)]"
        >
          {label}
        </label>
      )}
      <div className="relative flex items-center">
        {leftIcon && (
          <span className="pointer-events-none absolute left-3.5 text-[var(--label-3)]">
            {leftIcon}
          </span>
        )}
        <input
          ref={ref}
          id={id}
          aria-invalid={Boolean(error)}
          className={`min-h-[44px] w-full rounded-[16px] border bg-[var(--fill)] px-3.5 text-[16px] md:min-h-[42px] md:text-[14px] text-[var(--text)] placeholder:text-[var(--label-3)] transition-colors duration-150 ease-out focus:border-[rgba(255,255,255,0.42)] focus:bg-[var(--fill-2)] focus:outline-none disabled:opacity-45 ${
            leftIcon ? "pl-10" : ""
          } ${rightSlot ? "pr-12 md:pr-10" : ""} ${
            error
              ? "border-[rgba(255,138,128,0.55)]"
              : "border-[var(--border)] hover:border-[var(--border-hi)]"
          } ${className}`}
          {...rest}
        />
        {rightSlot && <span className="absolute right-0.5 flex items-center md:right-2.5">{rightSlot}</span>}
      </div>
      {error ? (
        <p role="alert" className="mt-1.5 text-xs text-[var(--err)]">
          {error}
        </p>
      ) : hint ? (
        <p className="mt-1.5 text-[11.5px] text-[var(--label-3)]">{hint}</p>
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
      enterKeyHint="search"
      autoCapitalize="none"
      autoCorrect="off"
      spellCheck={false}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      leftIcon={<Search className="h-4 w-4" />}
      rightSlot={
        value ? (
          <button
            type="button"
            onClick={() => onChange("")}
            aria-label="Limpiar búsqueda"
            className="flex h-11 w-11 items-center justify-center rounded-full bg-[var(--fill-2)] text-[var(--label-2)] transition-colors hover:bg-[#38383b] hover:text-[var(--text)] md:h-6 md:w-6"
          >
            <X className="h-3 w-3" />
          </button>
        ) : undefined
      }
      {...rest}
    />
  );
}
