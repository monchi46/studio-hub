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
    <div className={`studio-panel rounded-xl ${PAD_MAP[padding]} ${className}`} {...rest}>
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
    <div className={`oled-well rounded-lg ${className}`} {...rest}>
      {children}
    </div>
  );
}
