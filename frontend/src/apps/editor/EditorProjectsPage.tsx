import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Clapperboard, Copy, Download, Film, Image as ImageIcon, Monitor, Plus, Trash2 } from "lucide-react";
import { MASCOT_COVERS } from "../beats/mascotCovers";
import { isMonchiEditorDesktop } from "./desktopBridge";
import {
  AlertBanner,
  Button,
  CatMascot,
  ConfirmDialog,
  Modal,
  type MascotVariant,
} from "../../core/ui";
import {
  ASPECT_DIMENSIONS,
  createEmptyProject,
  formatTimecode,
  getProjectDuration,
  uid,
  type AspectRatio,
  type EditorProject,
} from "./model";
import {
  deleteEditorProject,
  duplicateEditorProject,
  listEditorProjects,
  saveEditorProject,
} from "./storage";

function formatShortDate(ts: number): string {
  try {
    return new Intl.DateTimeFormat("es-ES", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(ts));
  } catch {
    return "";
  }
}

export function EditorProjectsPage() {
  const navigate = useNavigate();
  const [projects, setProjects] = useState<EditorProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newAspect, setNewAspect] = useState<AspectRatio>("9:16");
  const [newCover, setNewCover] = useState<MascotVariant>("cascos");

  const [coverEditTarget, setCoverEditTarget] = useState<EditorProject | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<EditorProject | null>(null);
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await listEditorProjects();
      setProjects(list);
    } catch (e) {
      setError(e instanceof Error ? e.message : "No se pudieron cargar los proyectos");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreateProject(e: React.FormEvent) {
    e.preventDefault();
    const title = newTitle.trim() || "Nuevo proyecto";
    const proj = createEmptyProject(title, newCover);
    proj.aspectRatio = newAspect;
    try {
      await saveEditorProject(proj);
      setCreateOpen(false);
      setNewTitle("");
      navigate(`/editor/${proj.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo crear el proyecto");
    }
  }

  async function handleQuickNew() {
    const proj = createEmptyProject(`Proyecto ${projects.length + 1}`, "cascos");
    try {
      await saveEditorProject(proj);
      navigate(`/editor/${proj.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo crear el proyecto");
    }
  }

  async function handleChangeCover(variant: MascotVariant) {
    if (!coverEditTarget) return;
    const updated: EditorProject = {
      ...coverEditTarget,
      coverVariant: variant,
      updatedAt: Date.now(),
    };
    await saveEditorProject(updated);
    setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
    setCoverEditTarget(null);
  }

  async function handleDeleteConfirm() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteEditorProject(deleteTarget.id);
      setProjects((prev) => prev.filter((p) => p.id !== deleteTarget.id));
      setDeleteTarget(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo borrar el proyecto");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <main className="yt-enter yt-safe-x mx-auto w-full max-w-5xl px-4 pt-4 pb-8 sm:px-6">
      <header className="mb-6 flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="yt-eyebrow">MonchiHub · Editor</div>
          <h1 className="yt-h1 mt-1">Editor de vídeos</h1>
          <p className="mt-1 text-[13.5px] text-[var(--label-2)]">
            Recorta clips, pon reversa, añade tu beat y exporta MP4 con sonido directo en tu dispositivo.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="primary"
            size="md"
            leftIcon={<Plus className="h-4 w-4" />}
            onClick={() => setCreateOpen(true)}
          >
            Nuevo proyecto
          </Button>
        </div>
      </header>

      {error && (
        <div className="mb-4">
          <AlertBanner tone="error">{error}</AlertBanner>
        </div>
      )}

      {!isMonchiEditorDesktop() && (
        <section className="mb-6 flex flex-col items-start justify-between gap-4 rounded-[20px] border border-[var(--border)] bg-[var(--group)] p-4 sm:flex-row sm:items-center sm:px-5 sm:py-4">
          <div className="flex items-start gap-3.5">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[13px] border border-[var(--border)] bg-[var(--fill)] text-white">
              <Monitor className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[14.5px] font-bold text-white">
                  Monchi Editor para Windows
                </h2>
                <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10.5px] font-semibold text-white">
                  Más funciones que el navegador
                </span>
              </div>
              <p className="mt-1 text-[12.5px] leading-relaxed text-[var(--label-2)]">
                La versión web es ligera para editar rápido desde cualquier sitio. La app de escritorio
                tiene más funcionalidades y potencia: usa tu GPU (NVIDIA/AMD/Intel), exporta más rápido
                con FFmpeg nativo y mueve sin límites efectos pesados como Profundidad, Pixel persona o Slit-scan.
              </p>
            </div>
          </div>
          <Button
            type="button"
            variant="primary"
            size="md"
            leftIcon={<Download className="h-4 w-4" />}
            onClick={() => navigate("/monchi-editor")}
            className="w-full shrink-0 sm:w-auto"
          >
            Descargar para Windows
          </Button>
        </section>
      )}

      {loading ? (
        <div className="flex flex-col items-center justify-center gap-2 py-16">
          <CatMascot variant="loading" size={72} interactive={false} />
          <span className="font-mono text-xs text-[var(--label-2)]">Cargando proyectos…</span>
        </div>
      ) : projects.length === 0 ? (
        <section className="flex flex-col items-center justify-center rounded-[20px] border border-[var(--border)] bg-[var(--group)] px-6 py-14 text-center">
          <CatMascot variant="idle" size={96} interactive={false} />
          <h2 className="mt-4 text-[18px] font-[680] text-[var(--text)]">
            Aún no tienes proyectos
          </h2>
          <p className="mt-1.5 max-w-sm text-[13.5px] leading-relaxed text-[var(--label-2)]">
            Crea tu primer proyecto para añadir vídeos, fotos o un beat de tu librería. Todo se guarda automático en tu dispositivo.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            <Button
              type="button"
              variant="primary"
              size="md"
              leftIcon={<Plus className="h-4 w-4" />}
              onClick={() => void handleQuickNew()}
            >
              Empezar proyecto ahora
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="md"
              onClick={() => setCreateOpen(true)}
            >
              Elegir formato y portada
            </Button>
          </div>
        </section>
      ) : (
        <section aria-label="Proyectos del editor" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {projects.map((proj) => {
            const dur = getProjectDuration(proj.clips);
            return (
              <article
                key={proj.id}
                className="group flex flex-col overflow-hidden rounded-[18px] border border-[var(--border)] bg-[var(--group)] transition-colors hover:border-[var(--border-hi)]"
              >
                <button
                  type="button"
                  onClick={() => navigate(`/editor/${proj.id}`)}
                  className="flex flex-1 flex-col text-left"
                >
                  <div className="relative flex h-36 w-full items-center justify-center bg-[#000000] border-b border-[var(--border)]">
                    <CatMascot
                      variant={proj.coverVariant || "cascos"}
                      size={88}
                      interactive={false}
                    />
                    <span className="absolute top-2.5 left-2.5 rounded-full border border-[var(--border)] bg-[var(--surface)] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[var(--label-2)]">
                      {proj.aspectRatio}
                    </span>
                    <span className="absolute right-2.5 bottom-2.5 rounded-full bg-black/80 px-2 py-0.5 font-mono text-[11px] text-[var(--text)] tabular-nums">
                      {formatTimecode(dur, false)}
                    </span>
                  </div>

                  <div className="flex flex-1 flex-col justify-between p-4">
                    <div>
                      <h3 className="truncate text-[15px] font-[660] text-[var(--text)]">
                        {proj.title}
                      </h3>
                      <p className="mt-1 font-mono text-[11.5px] text-[var(--label-3)]">
                        {proj.clips.length} {proj.clips.length === 1 ? "clip" : "clips"} · {proj.bpm} BPM
                      </p>
                    </div>
                    <p className="mt-3 text-[11.5px] text-[var(--label-3)]">
                      {formatShortDate(proj.updatedAt)}
                    </p>
                  </div>
                </button>

                <div className="flex items-center justify-between border-t border-[var(--separator)] px-3 py-2">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setCoverEditTarget(proj)}
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full px-2.5 text-[12px] font-medium text-[var(--label-2)] transition-colors hover:bg-[var(--fill)] hover:text-[var(--text)]"
                    >
                      <ImageIcon className="h-3.5 w-3.5" />
                      Portada
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          const copy = await duplicateEditorProject(proj.id, uid("proj"));
                          if (copy) setProjects((prev) => [copy, ...prev]);
                        } catch (err) {
                          setError(err instanceof Error ? err.message : "No se pudo duplicar el proyecto");
                        }
                      }}
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full px-2.5 text-[12px] font-medium text-[var(--label-2)] transition-colors hover:bg-[var(--fill)] hover:text-[var(--text)]"
                    >
                      <Copy className="h-3.5 w-3.5" />
                      Duplicar
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(proj)}
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-full px-2.5 text-[12px] font-medium text-[#ff453a] transition-colors hover:bg-[#ff453a]/15"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Borrar
                  </button>
                </div>
              </article>
            );
          })}
        </section>
      )}

      {/* Modal: Nuevo proyecto */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Nuevo proyecto"
        subtitle="Puedes cambiar el nombre, formato o portada más adelante."
      >
        <form onSubmit={(e) => void handleCreateProject(e)} className="space-y-4">
          <div>
            <label
              htmlFor="editor-new-title"
              className="mb-1.5 block text-[12px] font-semibold uppercase tracking-[0.03em] text-[var(--label-2)]"
            >
              Nombre
            </label>
            <input
              id="editor-new-title"
              type="text"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Ej. Visual mango 150"
              className="w-full rounded-[12px] border border-[var(--border)] bg-[var(--fill)] px-3.5 py-2.5 text-[14px] text-[var(--text)] placeholder:text-[var(--label-3)] focus:border-[var(--border-hi)] focus:outline-none"
            />
          </div>

          <div>
            <span className="mb-1.5 block text-[12px] font-semibold uppercase tracking-[0.03em] text-[var(--label-2)]">
              Formato
            </span>
            <div className="grid grid-cols-3 gap-2">
              {(["9:16", "1:1", "16:9"] as AspectRatio[]).map((ar) => (
                <button
                  key={ar}
                  type="button"
                  onClick={() => setNewAspect(ar)}
                  className={`flex min-h-[44px] flex-col items-center justify-center rounded-[12px] border px-2 py-2 text-[12.5px] font-semibold transition-colors ${
                    newAspect === ar
                      ? "border-[#ffffff] bg-[#ffffff] text-[#000000]"
                      : "border-[var(--border)] bg-[var(--fill)] text-[var(--label-2)] hover:text-[var(--text)]"
                  }`}
                >
                  <span>{ar}</span>
                  <span className="text-[10px] opacity-70">
                    {ASPECT_DIMENSIONS[ar].label.split(" ")[1]}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <span className="mb-1.5 block text-[12px] font-semibold uppercase tracking-[0.03em] text-[var(--label-2)]">
              Portada del proyecto
            </span>
            <div className="grid max-h-44 grid-cols-5 gap-2 overflow-y-auto pr-1">
              {MASCOT_COVERS.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  title={c.label}
                  onClick={() => setNewCover(c.variant)}
                  className={`flex h-14 items-center justify-center rounded-[12px] border bg-[#000000] transition-colors ${
                    newCover === c.variant
                      ? "border-[#ffffff] ring-1 ring-white/40"
                      : "border-[var(--border)] hover:border-[var(--border-hi)]"
                  }`}
                >
                  <CatMascot variant={c.variant} size={42} interactive={false} />
                </button>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" size="sm" onClick={() => setCreateOpen(false)}>
              Cancelar
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="sm"
              leftIcon={<Clapperboard className="h-4 w-4" />}
            >
              Crear y abrir
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal: Cambiar portada */}
      <Modal
        open={Boolean(coverEditTarget)}
        onClose={() => setCoverEditTarget(null)}
        title="Elegir portada del proyecto"
      >
        <div className="grid grid-cols-4 gap-2 sm:grid-cols-5">
          {MASCOT_COVERS.map((c) => (
            <button
              key={c.id}
              type="button"
              title={c.label}
              onClick={() => void handleChangeCover(c.variant)}
              className={`flex h-16 items-center justify-center rounded-[12px] border bg-[#000000] transition-colors ${
                coverEditTarget?.coverVariant === c.variant
                  ? "border-[#ffffff] ring-1 ring-white/40"
                  : "border-[var(--border)] hover:border-[var(--border-hi)]"
              }`}
            >
              <CatMascot variant={c.variant} size={48} interactive={false} />
            </button>
          ))}
        </div>
      </Modal>

      {/* Confirmación de borrado con hold-to-confirm y gato */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Borrar proyecto"
        message={`¿Seguro que quieres borrar «${deleteTarget?.title ?? ""}» y sus medios guardados en este dispositivo?`}
        confirmLabel="Borrar"
        busy={deleting}
        busyLabel="Borrando…"
        onConfirm={() => void handleDeleteConfirm()}
        onClose={() => setDeleteTarget(null)}
      />

      {/* Nota discreta al pie */}
      <footer className="mt-8 flex items-center gap-2 text-[12px] text-[var(--label-3)]">
        <Film className="h-3.5 w-3.5 shrink-0" />
        <span>
          Los proyectos se editan y exportan en tu navegador sin depender de que el servidor esté despierto.
        </span>
      </footer>
    </main>
  );
}

export default EditorProjectsPage;
