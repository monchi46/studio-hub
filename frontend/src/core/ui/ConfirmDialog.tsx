import { useEffect, useRef, useState, type CSSProperties } from "react";
import { CatMascot } from "./CatMascot";
import { Modal } from "./Modal";

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  /** Texto con el nombre de lo que se va a eliminar. */
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Mientras se ejecuta la acción: botones deshabilitados. */
  busy?: boolean;
  busyLabel?: string;
  onConfirm: () => void;
  onClose: () => void;
}

/** Tiempo que hay que mantener pulsado para confirmar (hold to confirm). */
const HOLD_MS = 900;

/**
 * Confirmación propia de MonchiHub (sustituye a window.confirm):
 * gato llorando, Cancelar neutro con el foco inicial y Eliminar en rojo
 * con «hold to confirm»: hay que mantener pulsado y el botón se va
 * llenando; si sueltas antes, se vacía y no pasa nada. También funciona
 * manteniendo Enter/Espacio con el botón enfocado. Escape y clic fuera
 * cierran (vía Modal); con `busy` no se puede cerrar ni confirmar dos veces.
 */
export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = "Eliminar",
  cancelLabel = "Cancelar",
  busy = false,
  busyLabel = "Eliminando…",
  onConfirm,
  onClose,
}: ConfirmDialogProps) {
  const [hold, setHold] = useState(0);
  const [draining, setDraining] = useState(false);
  const rafRef = useRef<number | null>(null);
  const startRef = useRef(0);
  const doneRef = useRef(false);

  function stopRaf() {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }

  function release() {
    stopRaf();
    if (doneRef.current) return;
    // Soltar antes de tiempo: el relleno se vacía de vuelta.
    setDraining(true);
    setHold(0);
  }

  function press() {
    if (busy || doneRef.current) return;
    stopRaf();
    setDraining(false);
    startRef.current = performance.now() - hold * HOLD_MS;
    const tick = (now: number) => {
      const p = Math.min(1, (now - startRef.current) / HOLD_MS);
      setHold(p);
      if (p >= 1) {
        doneRef.current = true;
        rafRef.current = null;
        onConfirm();
        return;
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }

  // Al abrir de nuevo, el botón vuelve a cero.
  useEffect(() => {
    if (open) {
      doneRef.current = false;
      setHold(0);
      setDraining(false);
    } else {
      stopRaf();
    }
  }, [open]);

  useEffect(() => stopRaf, []);

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!busy) onClose();
      }}
      title={title}
      maxWidthClass="max-w-sm"
    >
      <div className="flex flex-col items-center text-center">
        <CatMascot variant="llorando" size={96} interactive={false} />
        <p className="mt-3 text-[14px] leading-relaxed text-[var(--label-2)]">{message}</p>
        <div className="mt-6 flex w-full justify-center gap-2">
          <button
            type="button"
            autoFocus
            disabled={busy}
            onClick={onClose}
            className="rounded-full border border-[var(--border)] bg-[var(--fill-2)] px-5 py-2.5 text-[14px] font-[560] text-[var(--text)] transition-colors hover:bg-[#363638] disabled:opacity-40"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={busy}
            aria-label={`${confirmLabel}. Mantén pulsado para confirmar`}
            onPointerDown={(e) => {
              e.preventDefault();
              press();
            }}
            onPointerUp={release}
            onPointerLeave={release}
            onPointerCancel={release}
            onContextMenu={(e) => e.preventDefault()}
            onKeyDown={(e) => {
              if ((e.key === "Enter" || e.key === " ") && !e.repeat) {
                e.preventDefault();
                press();
              }
            }}
            onKeyUp={(e) => {
              if (e.key === "Enter" || e.key === " ") release();
            }}
            onBlur={release}
            className={`mh-hold-btn rounded-full bg-[#ff453a] px-5 py-2.5 text-[14px] font-[560] text-white transition-opacity hover:opacity-90 disabled:opacity-40 ${
              draining ? "is-draining" : ""
            }`}
            style={{ "--hold": busy ? 1 : hold } as CSSProperties}
          >
            <span className="mh-hold-fill" aria-hidden="true" />
            <span className="mh-hold-label">{busy ? busyLabel : confirmLabel}</span>
          </button>
        </div>
        <p className="mt-3 text-[11.5px] text-[var(--label-3)]">
          Mantén pulsado «{confirmLabel}» para confirmar
        </p>
      </div>
    </Modal>
  );
}
