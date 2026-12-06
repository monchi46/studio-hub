import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Disc, Globe, Lock, Music, Plus, UserCheck } from "lucide-react";
import {
  AlertBanner,
  Button,
  EmptyState,
  Modal,
  Skeleton,
  SurfaceCard,
  TagBadge,
} from "../../core/ui";
import { createBeatProject, fetchBeatProjects } from "../../lib/api";
import type { BeatProject } from "../../lib/types";
import { COVER_FINISHES, resolveCoverGradient } from "./coverFinishes";

export default function BeatsLibraryPage() {
  const navigate = useNavigate();
  const [projects, setProjects] = useState<BeatProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Modal crear proyecto
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [coverFinish, setCoverFinish] = useState(COVER_FINISHES[0].id);
  const [creating, setCreating] = useState(false);

  const loadProjects = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchBeatProjects();
      setProjects(res.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudieron cargar los proyectos");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const res = await createBeatProject({
        title: title.trim(),
        description: description.trim() || undefined,
        cover_finish: coverFinish,
      });
      setCreateOpen(false);
      setTitle("");
      setDescription("");
      navigate(`/beats/${res.project.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo crear el proyecto");
    } finally {
      setCreating(false);
    }
  }

  return (
    <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
            Beats &amp; Masters
          </h1>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            Proyectos privados tipo [untitled] • Versionado v1/v2 • Comentarios con marca de tiempo
            • Enlaces compartidos
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Link
            to="/profile"
            className="oled-well inline-flex h-9 items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          >
            <UserCheck className="h-3.5 w-3.5 text-[var(--accent)]" />
            Mi Perfil / Cuota
          </Link>
          <Button
            id="beats-new-project-btn"
            variant="primary"
            leftIcon={<Plus className="h-4 w-4" />}
            onClick={() => setCreateOpen(true)}
          >
            Nuevo Proyecto
          </Button>
        </div>
      </header>

      {error && (
        <div className="mt-4">
          <AlertBanner tone="error">{error}</AlertBanner>
        </div>
      )}

      {loading ? (
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-56 w-full rounded-xl" />
          ))}
        </div>
      ) : projects.length === 0 ? (
        <SurfaceCard className="mt-6">
          <EmptyState
            icon={<Disc className="h-5 w-5" />}
            title="Aún no tienes proyectos en Beats & Masters"
            description="Crea tu primer proyecto para subir maquetas, gestionar versiones (v1, v2...) y compartir enlaces privados."
            action={
              <Button
                variant="primary"
                size="sm"
                leftIcon={<Plus className="h-3.5 w-3.5" />}
                onClick={() => setCreateOpen(true)}
              >
                Crear primer proyecto
              </Button>
            }
          />
        </SurfaceCard>
      ) : (
        <section aria-label="Proyectos de Beats" className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {projects.map((proj) => (
            <Link
              key={proj.id}
              to={`/beats/${proj.id}`}
              className="studio-panel group flex flex-col overflow-hidden rounded-xl transition-all duration-150 ease-out hover:-translate-y-0.5 hover:border-[var(--border-strong)] hover:bg-[#151820]"
            >
              <div
                className="relative h-40 w-full overflow-hidden border-b border-[var(--border-subtle)]"
                style={
                  proj.cover_url
                    ? undefined
                    : { background: resolveCoverGradient(proj.cover_finish, proj.id) }
                }
              >
                {proj.cover_url ? (
                  <img
                    src={proj.cover_url}
                    alt={proj.title}
                    className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center bg-black/20">
                    <Disc className="h-12 w-12 text-white/40" />
                  </div>
                )}

                <div className="absolute top-3 right-3 flex items-center gap-1.5">
                  {proj.has_password && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-black/70 px-2 py-0.5 font-mono text-[10px] text-amber-300 backdrop-blur">
                      <Lock className="h-2.5 w-2.5" />
                      Clave
                    </span>
                  )}
                  <TagBadge tone={proj.is_public ? "accent" : "neutral"}>
                    {proj.is_public ? (
                      <>
                        <Globe className="h-2.5 w-2.5" />
                        Compartible
                      </>
                    ) : (
                      <>
                        <Lock className="h-2.5 w-2.5" />
                        Privado
                      </>
                    )}
                  </TagBadge>
                </div>
              </div>

              <div className="flex flex-1 flex-col justify-between p-4">
                <div>
                  <h2 className="truncate text-base font-semibold text-[var(--text-primary)] group-hover:text-white">
                    {proj.title}
                  </h2>
                  {proj.description && (
                    <p className="mt-1 line-clamp-2 text-xs text-[var(--text-secondary)]">
                      {proj.description}
                    </p>
                  )}
                </div>

                <div className="mt-4 flex items-center justify-between border-t border-[var(--border-subtle)] pt-3 font-mono text-[11px] text-[var(--text-muted)]">
                  <span className="inline-flex items-center gap-1">
                    <Music className="h-3 w-3 text-[var(--accent)]" />
                    {proj.track_count} {proj.track_count === 1 ? "pista" : "pistas"}
                  </span>
                  <span>{new Date(proj.updated_at).toLocaleDateString("es-ES")}</span>
                </div>
              </div>
            </Link>
          ))}
        </section>
      )}

      {/* Modal Nuevo Proyecto */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Nuevo Proyecto de Beats"
        subtitle="Organiza tus maquetas, versiones y comparte un enlace limpio."
      >
        <form onSubmit={(e) => void handleCreate(e)} className="space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
              Título del proyecto
            </label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ej: Nocturne EP / Pack Beats Dic"
              className="h-10 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-oled)] px-3 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-[var(--text-secondary)]">
              Descripción (opcional)
            </label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Notas para colaboradores o clientes..."
              className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-oled)] p-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-2 block text-xs font-medium text-[var(--text-secondary)]">
              Acabado de portada inicial
            </label>
            <div className="grid grid-cols-3 gap-2">
              {COVER_FINISHES.map((fin) => (
                <button
                  key={fin.id}
                  type="button"
                  onClick={() => setCoverFinish(fin.id)}
                  className={`flex items-center gap-2 rounded-lg border p-2 text-left text-[11px] transition-colors ${
                    coverFinish === fin.id
                      ? "border-[var(--accent)] bg-amber-500/10 text-[var(--text-primary)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-oled)] text-[var(--text-secondary)]"
                  }`}
                >
                  <span
                    className="h-4 w-4 shrink-0 rounded"
                    style={{ background: fin.gradient }}
                  />
                  <span className="truncate">{fin.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="secondary" onClick={() => setCreateOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" variant="primary" loading={creating}>
              Crear Proyecto
            </Button>
          </div>
        </form>
      </Modal>
    </main>
  );
}
