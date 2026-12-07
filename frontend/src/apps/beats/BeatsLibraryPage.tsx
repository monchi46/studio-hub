import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Disc3, Plus, Search, Smartphone, Trash2, X } from "lucide-react";
import { useGlobalPlayer } from "../../core/audio/PlayerContext";
import { createBeatProject, deleteBeatProject, fetchBeatProjects } from "../../lib/api";
import type { BeatProject } from "../../lib/types";
import { BeatsBottomNav } from "./BeatsBottomNav";
import { BeatsMiniPlayer } from "./BeatsMiniPlayer";
import { COVER_FINISHES, finishFor, projectInitials } from "./coverFinishes";
import { useBeatsTheme } from "./theme";

export default function BeatsLibraryPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [theme] = useBeatsTheme();
  const { beatMeta } = useGlobalPlayer();

  const [projects, setProjects] = useState<BeatProject[]>([]);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(searchParams.get("new") === "1");
  const [showMobileGuide, setShowMobileGuide] = useState(false);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [coverFinish, setCoverFinish] = useState<string>(COVER_FINISHES[0].id);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  useEffect(() => {
    if (searchParams.get("new") === "1") {
      setShowCreate(true);
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, setSearchParams]);

  const filteredProjects = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter(
      (p) =>
        p.title.toLowerCase().includes(q) ||
        (p.description || "").toLowerCase().includes(q)
    );
  }, [projects, query]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    setError(null);
    setCreating(true);
    try {
      const res = await createBeatProject({
        title: title.trim(),
        description: description.trim() || undefined,
        cover_finish: coverFinish,
      });
      setTitle("");
      setDescription("");
      setShowCreate(false);
      navigate(`/beats/${res.project.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo crear el proyecto");
    } finally {
      setCreating(false);
    }
  }

  async function handleDelete(project: BeatProject) {
    if (!window.confirm(`¿Eliminar "${project.title}"?`)) return;
    try {
      await deleteBeatProject(project.id);
      setProjects((prev) => prev.filter((p) => p.id !== project.id));
    } catch (err) {
      alert(err instanceof Error ? err.message : "Error al eliminar");
    }
  }

  return (
    <div
      className="beats-theme min-h-screen pb-32"
      data-beats-theme={theme}
    >
      {/* Barra superior minimalista */}
      <header
        className="sticky top-[92px] z-20 border-b border-[var(--beats-hairline)]/30 backdrop-blur-[20px] md:top-[54px]"
        style={{ backgroundColor: "var(--beats-frost)" }}
      >
        <div className="mx-auto flex h-12 max-w-5xl items-center justify-between gap-2 px-4">
          <span className="text-[19px] font-semibold tracking-tight text-[var(--beats-ink)]">
            Beats
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowMobileGuide(true)}
              className="beats-pill-outline"
            >
              <Smartphone className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Añadir al móvil</span>
              <span className="sm:hidden">Móvil</span>
            </button>
            <button type="button" onClick={() => setShowCreate(true)} className="beats-pill-blue">
              <Plus className="h-3.5 w-3.5" />
              Nuevo proyecto
            </button>
          </div>
        </div>
      </header>

      <main>
        {/* Cabecera blanca de galería */}
        <div className="mx-auto flex max-w-5xl flex-col gap-6 px-4 pb-12 pt-10 sm:flex-row sm:items-end sm:justify-between sm:px-6 sm:pb-14 sm:pt-14">
          <div>
            <h1 className="text-[40px] font-bold leading-[1.07] tracking-[-0.02em] text-[var(--beats-ink)] sm:text-[56px]">
              Biblioteca.
            </h1>
            {!loading && (
              <p className="mt-3 text-[19px] text-[var(--beats-slate)] tabular-nums">
                {filteredProjects.length}{" "}
                {filteredProjects.length === 1 ? "proyecto" : "proyectos"}
              </p>
            )}
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--beats-steel)]" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar proyectos"
              aria-label="Buscar proyectos"
              className="w-full rounded-full border border-[var(--beats-hairline)] bg-[var(--beats-mist)] py-2.5 pl-10 pr-4 text-[15px] text-[var(--beats-ink)] placeholder-[var(--beats-steel)] focus:border-[var(--beats-accent)] focus:bg-[var(--beats-canvas)] focus:outline-none"
            />
          </div>
        </div>

        {/* Banda alterna gris suave (mist) */}
        <section
          className="min-h-[52vh] py-12 sm:py-16"
          style={{ backgroundColor: "var(--beats-mist)" }}
        >
          <div className="mx-auto max-w-5xl px-4 sm:px-6">
            <div className="mb-6 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs leading-relaxed text-[var(--beats-ink)]">
              <strong>En construcción:</strong> Por favor, sube archivos en formato{" "}
              <strong>.mp3</strong> dentro de lo posible y no subas más de <strong>50 beats</strong>{" "}
              mientras seguimos mejorando este apartado.
            </div>

            {error && (
              <div className="mb-6 rounded-2xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">
                {error}
              </div>
            )}

            {loading ? (
              <div className="grid grid-cols-2 gap-x-5 gap-y-8 md:grid-cols-4 lg:grid-cols-5">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="space-y-2">
                    <div
                      className="beats-card aspect-square animate-pulse"
                      style={{ backgroundColor: "var(--beats-control)" }}
                    />
                    <div
                      className="h-3.5 w-3/4 animate-pulse rounded-full"
                      style={{ backgroundColor: "var(--beats-control)" }}
                    />
                  </div>
                ))}
              </div>
            ) : filteredProjects.length === 0 ? (
              <div
                className="beats-card flex flex-col items-center justify-center px-6 py-20 text-center"
                style={{ backgroundColor: "var(--beats-canvas)" }}
              >
                <Disc3 className="mb-5 h-12 w-12 text-[var(--beats-steel)]" />
                <h2 className="text-[28px] font-semibold tracking-tight text-[var(--beats-ink)]">
                  {query.trim() ? "Sin resultados." : "Tu primer proyecto."}
                </h2>
                <p className="mt-3 max-w-sm text-[17px] text-[var(--beats-slate)]">
                  {query.trim()
                    ? `Nada coincide con "${query.trim()}". Prueba con otro título.`
                    : "Crea un proyecto, elige una portada y empieza a subir beats."}
                </p>
                {!query.trim() && (
                  <button
                    type="button"
                    onClick={() => setShowCreate(true)}
                    className="beats-btn-blue mt-8"
                  >
                    <Plus className="h-4 w-4" />
                    Nuevo proyecto
                  </button>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-x-5 gap-y-8 md:grid-cols-4 lg:grid-cols-5">
                {filteredProjects.map((project) => {
                  const finish = finishFor(project.id, project.cover_finish);
                  return (
                    <div
                      key={project.id}
                      role="link"
                      tabIndex={0}
                      onClick={() => navigate(`/beats/${project.id}`)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") navigate(`/beats/${project.id}`);
                      }}
                      className="beats-card group relative flex cursor-pointer flex-col focus-visible:outline-offset-4"
                    >
                      <div
                        className="beats-card relative aspect-square overflow-hidden"
                        style={project.cover_url ? { backgroundColor: "var(--beats-control)" } : { backgroundColor: finish.bg }}
                      >
                        {project.cover_url ? (
                          <img
                            src={project.cover_url}
                            alt={project.title}
                            className="h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.03]"
                            loading="lazy"
                          />
                        ) : (
                          <div
                            className="flex h-full w-full items-center justify-center"
                            style={{ color: finish.fg }}
                          >
                            <span className="text-[36px] font-bold tracking-tight opacity-70">
                              {projectInitials(project.title)}
                            </span>
                          </div>
                        )}

                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleDelete(project);
                          }}
                          aria-label="Eliminar proyecto"
                          className="absolute right-3 top-3 rounded-full bg-white/85 p-2 text-[#1d1d1f] backdrop-blur-[20px] transition-opacity hover:text-red-600 focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      <div className="mt-3 px-1">
                        <p className="truncate text-[16px] font-semibold text-[var(--beats-ink)]">
                          {project.title}
                        </p>
                        <p className="mt-1 text-[13px] text-[var(--beats-slate)] tabular-nums">
                          {project.track_count} {project.track_count === 1 ? "pista" : "pistas"}
                          {!project.is_public ? " · Privado" : ""}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      </main>

      {/* Modal Nuevo Proyecto */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 p-0 backdrop-blur-sm sm:items-center sm:p-4">
          <div
            className="beats-card w-full max-w-md p-6 shadow-xl"
            style={{ backgroundColor: "var(--beats-canvas)", color: "var(--beats-ink)" }}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-[22px] font-semibold">Nuevo proyecto</h2>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="rounded-full p-2 text-[var(--beats-slate)] hover:bg-[var(--beats-control)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleCreate(e)} className="mt-5 space-y-4">
              {error && (
                <p className="rounded-xl bg-red-50 px-3 py-2 text-xs text-red-700">{error}</p>
              )}
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--beats-slate)]">
                  Título
                </label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Ej: Nocturne EP"
                  className="w-full rounded-2xl border border-[var(--beats-hairline)] bg-[var(--beats-mist)] px-4 py-2.5 text-[15px] text-[var(--beats-ink)] focus:border-[var(--beats-accent)] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-[var(--beats-slate)]">
                  Descripción (opcional)
                </label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Notas para colaboradores..."
                  className="w-full rounded-2xl border border-[var(--beats-hairline)] bg-[var(--beats-mist)] px-4 py-2.5 text-[14px] text-[var(--beats-ink)] focus:border-[var(--beats-accent)] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-2 block text-xs font-medium text-[var(--beats-slate)]">
                  Acabado de portada
                </label>
                <div className="flex flex-wrap gap-2">
                  {COVER_FINISHES.map((fin) => (
                    <button
                      key={fin.id}
                      type="button"
                      onClick={() => setCoverFinish(fin.id)}
                      aria-label={fin.id}
                      className={`h-8 w-8 rounded-full border-2 transition-transform ${
                        coverFinish === fin.id ? "scale-110 border-[var(--beats-accent)]" : "border-transparent"
                      }`}
                      style={{ backgroundColor: fin.bg }}
                    />
                  ))}
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="beats-pill-outline"
                >
                  Cancelar
                </button>
                <button type="submit" disabled={creating} className="beats-pill-blue">
                  {creating ? "Creando..." : "Crear proyecto"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Guía: Añadir al móvil */}
      {showMobileGuide && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/45 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowMobileGuide(false);
          }}
        >
          <div
            className="beats-card max-h-[88vh] w-full max-w-lg overflow-y-auto p-6 shadow-xl"
            style={{ backgroundColor: "var(--beats-canvas)", color: "var(--beats-ink)" }}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Smartphone className="h-5 w-5 text-[var(--beats-accent)]" />
                <h2 className="text-[19px] font-semibold">Añadir Beats al móvil</h2>
              </div>
              <button
                type="button"
                onClick={() => setShowMobileGuide(false)}
                className="rounded-full p-1.5 hover:bg-[var(--beats-control)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-[var(--beats-slate)]">
              Instala Studio Hub en tu pantalla de inicio para abrir tus beats a pantalla completa como una app normal, sin navegador.
            </p>

            <div className="mt-5 space-y-4">
              <div
                className="rounded-2xl p-4"
                style={{ backgroundColor: "var(--beats-mist)" }}
              >
                <h3 className="text-sm font-semibold text-[var(--beats-ink)]">
                  iPhone / iPad (Safari)
                </h3>
                <ol className="mt-2 space-y-1.5 text-xs leading-relaxed text-[var(--beats-slate)]">
                  <li>1. Abre <strong>monchihub.vercel.app</strong> desde <strong>Safari</strong>.</li>
                  <li>2. Pulsa el botón <strong>Compartir</strong> (el cuadrado con la flecha hacia arriba, abajo en el centro).</li>
                  <li>3. Baja y elige <strong>“Añadir a pantalla de inicio”</strong>.</li>
                  <li>4. Pulsa <strong>Añadir</strong> arriba a la derecha. ¡Listo!</li>
                </ol>
              </div>

              <div
                className="rounded-2xl p-4"
                style={{ backgroundColor: "var(--beats-mist)" }}
              >
                <h3 className="text-sm font-semibold text-[var(--beats-ink)]">
                  Android (Chrome)
                </h3>
                <ol className="mt-2 space-y-1.5 text-xs leading-relaxed text-[var(--beats-slate)]">
                  <li>1. Abre <strong>monchihub.vercel.app</strong> en <strong>Google Chrome</strong>.</li>
                  <li>2. Pulsa el menú <strong>⋮</strong> arriba a la derecha.</li>
                  <li>3. Toca <strong>“Instalar aplicación”</strong> o <strong>“Añadir a pantalla de inicio”</strong>.</li>
                  <li>4. Confirma pulsando <strong>Instalar</strong>.</li>
                </ol>
              </div>
            </div>

            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setShowMobileGuide(false)}
                className="beats-btn-blue"
              >
                Entendido
              </button>
            </div>
          </div>
        </div>
      )}

      <BeatsMiniPlayer
        hasBottomNav
        onExpand={() => {
          if (beatMeta?.projectId) {
            navigate(`/beats/${beatMeta.projectId}?expand=1`);
          }
        }}
      />
      <BeatsBottomNav onCreateProject={() => setShowCreate(true)} />
    </div>
  );
}
