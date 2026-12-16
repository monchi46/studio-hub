import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Plus, Search, Smartphone, Trash2, X } from "lucide-react";
import { useGlobalPlayer } from "../../core/audio/PlayerContext";
import { CatMascot, ConfirmDialog } from "../../core/ui";
import {
  createBeatProject,
  deleteBeatProject,
  fetchBeatProjects,
  peekBeatProjectsCache,
  searchBeatTracks,
  uploadBeatProjectCover,
} from "../../lib/api";
import type { BeatProject, BeatTrackSearchItem } from "../../lib/types";
import { BeatTagChips, CollaboratorsBox } from "./BeatMeta";
import {
  DEFAULT_DISC_URL,
  FEATURED_COVERS,
} from "../../untitled-ui-kit/featuredCovers";
import {
  DEFAULT_MASCOT_COVER_ID,
  MASCOT_COVERS,
  isMascotCoverUrl,
  resolveBeatCoverUrl,
} from "./mascotCovers";
import { BeatsBottomNav } from "./BeatsBottomNav";
import { BeatsMiniPlayer } from "./BeatsMiniPlayer";

export default function BeatsLibraryPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { beatMeta, isPlaying } = useGlobalPlayer();

  const [projects, setProjects] = useState<BeatProject[]>(
    () => peekBeatProjectsCache()?.items ?? []
  );
  const [query, setQuery] = useState("");
  // Search expand: el buscador se desenrolla al tocarlo (y se queda
  // abierto mientras haya texto); Nuevo se encoge a solo «+».
  const [searchFocused, setSearchFocused] = useState(false);
  const searchExpanded = searchFocused || query.trim().length > 0;
  const [searchItems, setSearchItems] = useState<BeatTrackSearchItem[] | null>(null);
  const [searchFacets, setSearchFacets] = useState<{ tags: string[]; keys: string[]; collaborators: string[] }>({ tags: [], keys: [], collaborators: [] });
  const [filterTag, setFilterTag] = useState("");
  const [filterKey, setFilterKey] = useState("");
  const [filterCollab, setFilterCollab] = useState("");
  const [filterBpm, setFilterBpm] = useState("");
  const searching = Boolean(query.trim() || filterTag || filterKey || filterCollab || filterBpm);
  const [loading, setLoading] = useState(() => peekBeatProjectsCache() === null);
  const [showCreate, setShowCreate] = useState(searchParams.get("new") === "1");
  const [showMobileGuide, setShowMobileGuide] = useState(false);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  // Portada inicial: por defecto el GIF del gato con cascos; también se
  // puede elegir cualquier otro GIF del gato o una featured.
  const [selectedCoverId, setSelectedCoverId] = useState<string>(DEFAULT_MASCOT_COVER_ID);
  const [projectToDelete, setProjectToDelete] = useState<BeatProject | null>(null);
  const [deletingProject, setDeletingProject] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadProjects = useCallback(async () => {
    // Con caché se pinta al instante y se revalida sin skeleton.
    const hasCache = peekBeatProjectsCache() !== null;
    if (!hasCache) setLoading(true);
    setError(null);
    try {
      const res = await fetchBeatProjects({ force: hasCache });
      setProjects(res.items);
    } catch (err) {
      if (!hasCache) {
        setError(err instanceof Error ? err.message : "No se pudieron cargar los proyectos");
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  useEffect(() => {
    let active = true;
    const bpmRanges: Record<string, { bpm_min?: number; bpm_max?: number }> = {
      "≤120": { bpm_max: 120 },
      "121-140": { bpm_min: 121, bpm_max: 140 },
      "141-160": { bpm_min: 141, bpm_max: 160 },
      "160+": { bpm_min: 161 },
    };
    const timer = setTimeout(() => {
      void searchBeatTracks({
        q: query.trim() || undefined,
        tag: filterTag || undefined,
        musical_key: filterKey || undefined,
        collaborator: filterCollab || undefined,
        ...(bpmRanges[filterBpm] ?? {}),
      })
        .then((res) => {
          if (!active) return;
          setSearchFacets(res.facets);
          setSearchItems(searching ? res.items : null);
        })
        .catch(() => {
          if (active && searching) setSearchItems([]);
        });
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query, filterTag, filterKey, filterCollab, filterBpm, searching]);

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
      // Preset del gato: se guarda en cover_finish ("mascot:<variante>"),
      // sin subir nada. Featured: se crea sin preset y se sube como antes.
      const isMascotCover = selectedCoverId.startsWith("mascot:");
      const res = await createBeatProject({
        title: title.trim(),
        description: description.trim() || undefined,
        cover_finish: isMascotCover ? selectedCoverId : undefined,
      });

      const chosenCover = isMascotCover
        ? undefined
        : FEATURED_COVERS.find((c) => c.id === selectedCoverId);
      if (chosenCover) {
        try {
          const resp = await fetch(chosenCover.url);
          const blob = await resp.blob();
          const file = new File([blob], `${chosenCover.id.replace(":", "-")}.png`, {
            type: blob.type || "image/png",
          });
          await uploadBeatProjectCover(res.project.id, file);
        } catch {
          // Si falla la subida opcional de portada inicial, continuamos al proyecto
        }
      }

      setTitle("");
      setDescription("");
      setSelectedCoverId(DEFAULT_MASCOT_COVER_ID);
      setShowCreate(false);
      navigate(`/beats/${res.project.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo crear el proyecto");
    } finally {
      setCreating(false);
    }
  }

  async function handleConfirmDeleteProject() {
    if (!projectToDelete || deletingProject) return;
    setDeletingProject(true);
    try {
      await deleteBeatProject(projectToDelete.id);
      setProjects((prev) => prev.filter((p) => p.id !== projectToDelete.id));
      setProjectToDelete(null);
    } catch (err) {
      setProjectToDelete(null);
      setError(err instanceof Error ? err.message : "Error al eliminar");
    } finally {
      setDeletingProject(false);
    }
  }

  return (
    <div
      className="beats-theme yt-enter min-h-dvh pb-32"
      data-theme="dark"
      data-beats-theme="dark"
    >
      <main className="mx-auto max-w-5xl px-4 pb-12 pt-4 sm:px-6">
        <div className="beats-library-header flex items-center justify-between gap-3 sm:items-end sm:gap-4">
          <div className="flex min-w-0 items-center gap-3 sm:gap-3.5">
            <CatMascot variant="cascos" size={64} className="beats-library-cat shrink-0" />
            <div className="min-w-0">
              <h1 className="yt-h1">Mis Beats</h1>
              {!loading && (
                <p className="mt-1.5 font-sans text-[13px] text-[var(--label-2)] tabular-nums">
                  {filteredProjects.length}{" "}
                  {filteredProjects.length === 1 ? "proyecto" : "proyectos"}
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowMobileGuide(true)}
            className="yt-pill-btn shrink-0"
          >
            <Smartphone className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Añadir al móvil</span>
            <span className="sm:hidden">Móvil</span>
          </button>
        </div>

        {/* Search expand: el buscador se desenrolla al tocarlo, la lupa se
            aparta a la izquierda y Nuevo se encoge a solo «+». */}
        <div className="mt-5 mb-7 flex items-stretch gap-2">
          <div
            data-expanded={searchExpanded}
            className="yt-field beats-library-search mh-search-expand min-w-0"
            style={{ flexGrow: searchExpanded ? 1 : 0.62, flexBasis: 0 }}
          >
            <Search className="mh-search-icon h-[17px] w-[17px] shrink-0 text-[var(--label-3)]" />
            <input
              type="search"
              enterKeyHint="search"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onFocus={() => setSearchFocused(true)}
              onBlur={() => setSearchFocused(false)}
              placeholder="Buscar beats, tags, key, @colab…"
              aria-label="Buscar beats por nombre, tags, BPM, key o colaboración"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Limpiar búsqueda"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[var(--fill-2)] text-[var(--label-2)] md:h-6 md:w-6"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            data-compact={searchExpanded}
            aria-label="Nuevo proyecto"
            className="beats-pill-blue mh-search-new shrink-0 !min-h-[44px] !px-3.5 sm:!px-4 md:!min-h-[38px]"
          >
            <Plus className="h-3.5 w-3.5 shrink-0" />
            <span className="mh-search-new-label">
              <span className="hidden min-[480px]:inline">Nuevo proyecto</span>
              <span className="min-[480px]:hidden">Nuevo</span>
            </span>
          </button>
        </div>


        {/* Filtros rápidos: tags, key, colaboración y BPM */}
        <div className="-mx-4 mb-6 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
          {[
            ...searchFacets.tags.map((t) => ({ label: `#${t}`, active: filterTag === t, toggle: () => setFilterTag(filterTag === t ? "" : t) })),
            ...searchFacets.keys.map((k) => ({ label: k, active: filterKey === k, toggle: () => setFilterKey(filterKey === k ? "" : k) })),
            ...searchFacets.collaborators.map((c) => ({ label: `@${c}`, active: filterCollab === c, toggle: () => setFilterCollab(filterCollab === c ? "" : c) })),
            ...["≤120", "121-140", "141-160", "160+"].map((r) => ({ label: `${r} BPM`, active: filterBpm === r, toggle: () => setFilterBpm(filterBpm === r ? "" : r) })),
          ].map((chip) => (
            <button
              key={chip.label}
              type="button"
              onClick={chip.toggle}
              className="min-h-[44px] shrink-0 rounded-full border px-3.5 text-[13px] font-medium sm:min-h-[36px]"
              style={{
                backgroundColor: chip.active ? "#fff" : "var(--untitled-bg-surface)",
                borderColor: "var(--untitled-border-subtle)",
                color: chip.active ? "#000" : "var(--untitled-label-primary)",
              }}
            >
              {chip.label}
            </button>
          ))}
          {searching && (
            <button
              type="button"
              onClick={() => { setQuery(""); setFilterTag(""); setFilterKey(""); setFilterCollab(""); setFilterBpm(""); }}
              className="min-h-[44px] shrink-0 rounded-full px-3 text-[13px] text-[var(--untitled-label-secondary)] sm:min-h-[36px]"
            >
              Limpiar
            </button>
          )}
        </div>

        {error && (
          <div className="mb-6 flex items-center gap-3 rounded-[12px] border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-[var(--untitled-red)]">
            <CatMascot variant="error" size={44} className="-my-1" />
            <span>{error}</span>
          </div>
        )}

        {searching ? (
          <div className="space-y-3">
            <p className="text-[13px] text-[var(--label-2)]">
              {searchItems === null ? "Buscando…" : `${searchItems.length} ${searchItems.length === 1 ? "beat" : "beats"}`}
            </p>
            {(searchItems ?? []).map((track) => (
              <div
                key={track.id}
                role="button"
                tabIndex={0}
                onClick={() => navigate(`/beats/${track.project_id}`)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") navigate(`/beats/${track.project_id}`);
                }}
                className="block w-full cursor-pointer rounded-[16px] border px-4 py-3.5 text-left"
                style={{ backgroundColor: "var(--untitled-bg-surface)", borderColor: "var(--untitled-border-subtle)" }}
              >
                <span className="block truncate text-[15px] font-medium text-[var(--untitled-label-primary)]">{track.title}</span>
                <span className="mt-0.5 block truncate text-[12px] text-[var(--untitled-label-secondary)]">
                  {track.project_title}
                  {track.bpm ? ` · ${track.bpm} BPM` : ""}
                  {track.musical_key ? ` · ${track.musical_key}` : ""}
                </span>
                {(track.style_tags?.length || track.collaborators_instagram?.length) ? (
                  <span className="mt-2 flex flex-wrap items-center gap-2">
                    <BeatTagChips track={track} />
                    <CollaboratorsBox handles={track.collaborators_instagram} compact />
                  </span>
                ) : null}
              </div>
            ))}
            {searchItems !== null && searchItems.length === 0 && (
              <p className="py-10 text-center text-sm text-[var(--untitled-label-secondary)]">Sin beats con ese filtro.</p>
            )}
          </div>
        ) : loading ? (
          <div className="space-y-6">
            <div className="flex flex-col items-center justify-center gap-2 py-2">
              <CatMascot variant="loading" size={76} interactive={false} />
              <span className="font-sans tabular-nums text-xs text-[var(--label-2)]">Cargando proyectos…</span>
            </div>
            <div className="grid grid-cols-2 gap-x-6 gap-y-9 md:grid-cols-4">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="space-y-2.5">
                  <div className="yt-skel aspect-square !rounded-[16px]" />
                  <div className="yt-skel h-3.5 w-3/4 !rounded-full" />
                </div>
              ))}
            </div>
          </div>
        ) : filteredProjects.length === 0 ? (
          <div
            className="flex flex-col items-center justify-center rounded-[20px] border px-6 py-16 text-center"
            style={{
              backgroundColor: "var(--untitled-bg-surface)",
              borderColor: "var(--untitled-border-subtle)",
            }}
          >
            <div className="mb-3">
              <CatMascot variant="cansado" size={88} />
            </div>
            <h2 className="text-[22px] font-medium tracking-tight text-[var(--untitled-label-primary)]">
              {query.trim() ? "Sin resultados" : "Crea tu primer proyecto"}
            </h2>
            <p className="mt-2 max-w-sm text-[14px] text-[var(--untitled-label-secondary)]">
              {query.trim()
                ? `Nada coincide con "${query.trim()}".`
                : "Elige una portada o genera visuales con shaders WebGL y sube tus pistas."}
            </p>
            {!query.trim() && (
              <button
                type="button"
                onClick={() => setShowCreate(true)}
                className="beats-btn-blue mt-6"
              >
                <Plus className="h-4 w-4" />
                New project
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-x-6 gap-y-9 md:grid-cols-3 lg:grid-cols-4">
            {filteredProjects.map((project, index) => {
              const coverSrc = resolveBeatCoverUrl({
                cover_url: project.cover_url,
                cover_finish: project.cover_finish,
                seed: project.id,
              });
              const coverIsMascot = isMascotCoverUrl(coverSrc);
              const isProjPlaying = isPlaying && beatMeta?.projectId === project.id;

              return (
                <div
                  key={project.id}
                  role="link"
                  tabIndex={0}
                  onClick={() => navigate(`/beats/${project.id}`)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") navigate(`/beats/${project.id}`);
                  }}
                  className="group relative flex cursor-pointer flex-col focus-visible:outline-offset-4"
                >
                  <div className="relative aspect-square">
                    {/* CD asomando detrás cuando el proyecto suena o en hover */}
                    <img
                      src={DEFAULT_DISC_URL}
                      alt=""
                      style={{
                        animation: "untitledSpinDisc 7s linear infinite",
                        animationPlayState: isProjPlaying ? "running" : "paused",
                      }}
                      className={`pointer-events-none absolute right-0 top-[4%] z-0 h-[92%] w-[92%] object-contain transition-transform duration-500 ease-out ${
                        isProjPlaying
                          ? "translate-x-5"
                          : "translate-x-0 group-hover:translate-x-3"
                      }`}
                    />

                    <div
                      className="mh-skel-reveal relative z-10 h-full w-full overflow-hidden rounded-[16px] border shadow-lg"
                      style={
                        {
                          "--i": index,
                          backgroundColor: coverIsMascot
                            ? "#000000"
                            : "var(--untitled-bg-surface)",
                          borderColor: "var(--untitled-border-subtle)",
                        } as CSSProperties
                      }
                    >
                      <img
                        src={coverSrc}
                        alt={project.title}
                        className={`h-full w-full transition-transform duration-500 ease-out group-hover:scale-[1.02] ${
                          coverIsMascot
                            ? "object-contain [image-rendering:pixelated]"
                            : "object-cover"
                        }`}
                        loading={index < 4 ? "eager" : "lazy"}
                        decoding="async"
                      />

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setProjectToDelete(project);
                        }}
                        aria-label="Eliminar proyecto"
                        className="absolute right-2.5 top-2.5 flex h-11 w-11 items-center justify-center rounded-full bg-black/65 text-white backdrop-blur-md transition-opacity hover:text-[var(--untitled-red)] focus-visible:opacity-100 md:opacity-0 md:group-hover:opacity-100 md:h-8 md:w-8"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <div
                    className="mh-fade-up mt-3 px-0.5"
                    style={{ "--i": index } as CSSProperties}
                  >
                    <p className="truncate text-[15px] font-medium text-[var(--untitled-label-primary)]">
                      {project.title}
                    </p>
                    <p
                      className="mt-0.5 text-[12px] text-[var(--untitled-label-secondary)] tabular-nums"
                      style={{ fontFamily: "var(--font-sans)", fontVariantNumeric: "tabular-nums" }}
                    >
                      {project.track_count} {project.track_count === 1 ? "track" : "tracks"}
                      {!project.is_public ? " · Private" : ""}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </main>

      {/* Modal Nuevo Proyecto con selector de portadas Featured de [untitled] */}
      {showCreate && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/65 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowCreate(false);
          }}
        >
          <div
            className="max-h-[92dvh] w-full max-w-md overflow-y-auto overscroll-contain rounded-t-[20px] border p-6 pb-[max(1.5rem,env(safe-area-inset-bottom,0px))] shadow-2xl sm:rounded-[20px] sm:pb-6"
            style={{
              backgroundColor: "var(--untitled-bg-primary)",
              borderColor: "var(--untitled-border-subtle)",
              color: "var(--untitled-label-primary)",
            }}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <CatMascot variant="feliz_caotico" size={40} />
                <h2 className="text-[19px] font-medium">New project</h2>
              </div>
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                style={{ backgroundColor: "var(--untitled-bg-surface)" }}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-[var(--untitled-label-primary)] md:h-8 md:w-8"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleCreate(e)} className="mt-5 space-y-4">
              {error && (
                <p className="rounded-xl bg-red-500/10 px-3 py-2 text-xs text-[var(--untitled-red)]">
                  {error}
                </p>
              )}
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[var(--untitled-label-secondary)]">
                  Title
                </label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="untitled project"
                  style={{
                    backgroundColor: "var(--untitled-bg-surface)",
                    borderColor: "var(--untitled-border-subtle)",
                    color: "var(--untitled-label-primary)",
                  }}
                  className="w-full rounded-[12px] border px-3.5 py-2.5 text-[14px] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[var(--untitled-label-secondary)]">
                  Notes / Description (optional)
                </label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Notes for collaborators…"
                  style={{
                    backgroundColor: "var(--untitled-bg-surface)",
                    borderColor: "var(--untitled-border-subtle)",
                    color: "var(--untitled-label-primary)",
                  }}
                  className="w-full rounded-[12px] border px-3.5 py-2.5 text-[13.5px] focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-2 block text-xs font-medium text-[var(--untitled-label-secondary)]">
                  Portada inicial (dentro del proyecto puedes abrir WebGL Shaders / Camera)
                </label>
                <p className="mb-1.5 text-[11px] text-[var(--untitled-label-secondary)]">
                  Gatito GIF
                </p>
                <div className="flex snap-x gap-2 overflow-x-auto overscroll-x-contain pb-1.5">
                  {MASCOT_COVERS.map((cov) => (
                    <button
                      key={cov.id}
                      type="button"
                      title={cov.label}
                      aria-label={cov.label}
                      aria-pressed={selectedCoverId === cov.id}
                      onClick={() => setSelectedCoverId(cov.id)}
                      className="h-12 w-12 shrink-0 overflow-hidden rounded-[10px] bg-black transition-transform"
                      style={{
                        border:
                          selectedCoverId === cov.id
                            ? "2px solid var(--untitled-label-primary)"
                            : "1px solid var(--untitled-border-subtle)",
                      }}
                    >
                      <img
                        src={cov.url}
                        alt=""
                        className="h-full w-full object-contain [image-rendering:pixelated]"
                      />
                    </button>
                  ))}
                </div>
                <p className="mb-1.5 mt-2 text-[11px] text-[var(--untitled-label-secondary)]">
                  Featured
                </p>
                <div className="flex snap-x gap-2 overflow-x-auto overscroll-x-contain pb-1.5">
                  {FEATURED_COVERS.slice(0, 14).map((cov) => (
                    <button
                      key={cov.id}
                      type="button"
                      title={cov.label || "Featured"}
                      aria-pressed={selectedCoverId === cov.id}
                      onClick={() => setSelectedCoverId(cov.id)}
                      className="h-12 w-12 shrink-0 overflow-hidden rounded-[10px] transition-transform"
                      style={{
                        border:
                          selectedCoverId === cov.id
                            ? "2px solid var(--untitled-label-primary)"
                            : "1px solid var(--untitled-border-subtle)",
                      }}
                    >
                      <img src={cov.url} alt="" className="h-full w-full object-cover" />
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="beats-pill-outline"
                >
                  Cancel
                </button>
                <button type="submit" disabled={creating} className="beats-pill-blue">
                  {creating ? "Creating…" : "Create"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Guía: Añadir al móvil */}
      {showMobileGuide && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowMobileGuide(false);
          }}
        >
          <div
            className="max-h-[88dvh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-t-[20px] border p-6 pb-[max(1.5rem,env(safe-area-inset-bottom,0px))] shadow-xl sm:rounded-[20px] sm:pb-6"
            style={{
              backgroundColor: "var(--untitled-bg-primary)",
              borderColor: "var(--untitled-border-subtle)",
              color: "var(--untitled-label-primary)",
            }}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Smartphone className="h-5 w-5 text-[var(--untitled-yellow)]" />
                <h2 className="text-[18px] font-medium">Añadir MonchiHub Beats al móvil</h2>
              </div>
              <button
                type="button"
                onClick={() => setShowMobileGuide(false)}
                style={{ backgroundColor: "var(--untitled-bg-surface)" }}
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full md:h-7 md:w-7"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-[var(--untitled-label-secondary)]">
              Instala MonchiHub en tu pantalla de inicio para abrir tus proyectos a pantalla
              completa como una app nativa.
            </p>

            <div className="mt-5 space-y-3">
              <div
                className="rounded-[14px] p-4"
                style={{ backgroundColor: "var(--untitled-bg-surface)" }}
              >
                <h3 className="text-sm font-medium">iPhone / iPad (Safari)</h3>
                <ol className="mt-2 space-y-1.5 text-xs leading-relaxed text-[var(--untitled-label-secondary)]">
                  <li>1. Abre <strong>monchihub.vercel.app</strong> desde <strong>Safari</strong>.</li>
                  <li>2. Pulsa el botón <strong>Compartir</strong> abajo en el centro.</li>
                  <li>3. Elige <strong>“Añadir a pantalla de inicio”</strong> y pulsa <strong>Añadir</strong>.</li>
                </ol>
              </div>

              <div
                className="rounded-[14px] p-4"
                style={{ backgroundColor: "var(--untitled-bg-surface)" }}
              >
                <h3 className="text-sm font-medium">Android (Chrome)</h3>
                <ol className="mt-2 space-y-1.5 text-xs leading-relaxed text-[var(--untitled-label-secondary)]">
                  <li>1. Abre <strong>monchihub.vercel.app</strong> en <strong>Chrome</strong>.</li>
                  <li>2. Pulsa <strong>⋮</strong> arriba a la derecha y elige <strong>“Instalar aplicación”</strong>.</li>
                </ol>
              </div>
            </div>

            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setShowMobileGuide(false)}
                className="beats-btn-blue"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={projectToDelete !== null}
        title="Eliminar proyecto"
        message={
          projectToDelete
            ? `¿Eliminar "${projectToDelete.title}"? Se borrará el proyecto completo con todas sus pistas.`
            : ""
        }
        busy={deletingProject}
        onConfirm={() => void handleConfirmDeleteProject()}
        onClose={() => setProjectToDelete(null)}
      />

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
