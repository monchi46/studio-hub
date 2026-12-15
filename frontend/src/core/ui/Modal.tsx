import { useEffect, type ReactNode } from "react";
import { X } from "lucide-react";

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: ReactNode;
  maxWidthClass?: string;
}

export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  maxWidthClass = "max-w-lg",
}: ModalProps) {
  useEffect(() => {
    if (!open) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKeyDown);
    // La página de detrás no se desplaza al hacer scroll en el modal
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center overscroll-contain bg-black/85 p-3 transition-opacity duration-200 ease-out sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="studio-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`yt-enter max-h-[calc(100dvh-24px-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px))] w-full ${maxWidthClass} overflow-y-auto overscroll-contain rounded-[24px] border border-[var(--border-hi)] bg-[#141416] p-5 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:max-h-[calc(100dvh-32px)] sm:p-6`}
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2
              id="studio-modal-title"
              className="text-[20px] font-[720] tracking-[-0.02em] text-[var(--text)]"
            >
              {title}
            </h2>
            {subtitle && (
              <p className="mt-1 text-[13px] leading-relaxed text-[var(--label-2)]">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar ventana"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--fill-2)] text-[var(--label-2)] transition-colors hover:bg-[#38383b] hover:text-[var(--text)] md:h-8 md:w-8"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-5">{children}</div>
      </div>
    </div>
  );
}
