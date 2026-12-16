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

/**
 * Confirmación propia de MonchiHub (sustituye a window.confirm):
 * gato cansado tirado en el suelo, Cancelar neutro con el foco inicial
 * y Eliminar en rojo. Escape y clic fuera cierran (vía Modal); con
 * `busy` no se puede cerrar ni confirmar dos veces.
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
            onClick={onConfirm}
            className="rounded-full bg-[#ff453a] px-5 py-2.5 text-[14px] font-[560] text-white transition-opacity hover:opacity-90 disabled:opacity-40"
          >
            {busy ? busyLabel : confirmLabel}
          </button>
        </div>
      </div>
    </Modal>
  );
}
