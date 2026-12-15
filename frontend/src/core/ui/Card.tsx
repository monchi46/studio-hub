import type { HTMLAttributes, ReactNode } from "react";

export interface SurfaceCardProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
  padding?: "none" | "sm" | "md" | "lg";
}

const PAD_MAP = {
  none: "",
  sm: "p-4",
  md: "p-5",
  lg: "p-6",
};

export function SurfaceCard({
  children,
  padding = "md",
  className = "",
  ...rest
}: SurfaceCardProps) {
  return (
    <div
      className={`rounded-[20px] border border-[var(--border)] bg-[var(--group)] ${PAD_MAP[padding]} ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
}

export function OledDisplay({
  children,
  className = "",
  ...rest
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={`rounded-[14px] border border-[var(--separator)] bg-[#101012] ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
}
