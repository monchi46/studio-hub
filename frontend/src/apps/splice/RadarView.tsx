import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArchiveRestore,
  Bookmark,
  ExternalLink,
  EyeOff,
  Flame,
  Globe,
  Radar,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import {
  AlertBanner,
  Button,
  EmptyState,
  OledDisplay,
  SearchInput,
  Skeleton,
  SurfaceCard,
  TagBadge,
} from "../../core/ui";
import {
  dismissRadarItem,
  fetchRadarItems,
  fetchRadarSources,
  fetchRecommendedRadarItems,
  ingestBrowserRadarItems,
  restoreRadarItem,
  searchRadarSourcesLive,
  syncRadarLive,
  toggleSaveRadarItem,
} from "../../lib/api";
import {
  candidatesToRadarItems,
  fetchLatestRedditFromBrowser,
  isNearDuplicateTitle,
  normalizeRadarUrl,
  relevanceScore,
  searchArchiveFromBrowser,
  searchRedditFromBrowser,
  searchWordPressFromBrowser,
} from "../../lib/redditBrowserClient";
import type { RadarItem, RadarSourceStat } from "../../lib/types";

const DEFAULT_SOURCES = [
  "r/Drumkits",
  "r/kitsupplyyy",
  "r/tradingdrumkits",
  "r/freedrumkits",
  "r/LoopKits",
  "r/SerumPresets",
  "r/VitalSynth",
  "r/FreeVST",
  "r/AudioProductionDeals",
  "AudioTools",
  "Kits4Beats",
];

const CATEGORIES = [
  { id: "all", label: "Todas" },
  { id: "drumkit", label: "Drumkits" },
  { id: "preset", label: "Presets" },
  { id: "pack", label: "Sample Packs" },
  { id: "plugin", label: "Plugins / VST" },
];

const DEMO_RADAR_ITEMS: RadarItem[] = [
  {
    id: "radar-demo-1",
    title: "[FREE] Analog Tape Drumkit Vol. 4 — 185 WAV One-Shots & Breaks (24-bit)",
    source: "r/Drumkits",
    category: "drumkit",
    url: "https://www.reddit.com/r/Drumkits/",
    author: "u/tape_chemist",
    thumbnail_url: null,
    summary:
      "Grabado a través de Revox B77 a 15 IPS. Incluye 42 kicks saturados, 38 snares secos, breaks a 126–134 BPM y percusión modular.",
    published_at: "2026-12-05T06:00:00Z",
    is_dismissed: false,
    is_saved: false,
  },
  {
    id: "radar-demo-2",
    title: "Obsidian UKG & Garage Serum Bank (65 Presets + MIDI Chords)",
    source: "r/SerumPresets",
    category: "preset",
    url: "https://www.reddit.com/r/SerumPresets/",
    author: "u/2step_lab",
    thumbnail_url: null,
    summary:
      "Bajos Reese filtrados, órganos M1 clásicos, leads FM y acordes séptima listos para UK Garage y Bassline.",
    published_at: "2026-12-05T03:30:00Z",
    is_dismissed: false,
    is_saved: true,
  },
  {
    id: "radar-demo-3",
    title: "Vital Spectral Tables Pack — 40 Custom Wavetables + 25 Bass Presets",
    source: "r/VitalSynth",
    category: "preset",
    url: "https://www.reddit.com/r/VitalSynth/",
    author: "u/spectral_ops",
    thumbnail_url: null,
    summary:
      "Tablas de onda generadas desde sintetizadores Buchla y Oberheim listas para arrastrar a Vital.",
    published_at: "2026-12-04T23:15:00Z",
    is_dismissed: false,
    is_saved: false,
  },
  {
    id: "radar-demo-4",
    title: "Nocturne Minimal House Sample Pack — Loops & Stems",
    source: "Kits4Beats",
    category: "pack",
    url: "https://kits4beats.com/",
    author: "Kits4Beats Editorial",
    thumbnail_url: null,
    summary:
      "Selección de grooves minimalistas, líneas de bajo sub-graves etiquetadas por tonalidad y tops limpios sin compresión excesiva.",
    published_at: "2026-12-04T21:10:00Z",
    is_dismissed: false,
    is_saved: false,
  },
  {
    id: "radar-demo-5",
    title: "Dusty Boom-Bap & Lo-Fi Breaks Vol. 2 (Free Royalty-Free)",
    source: "r/freedrumkits",
    category: "drumkit",
    url: "https://www.reddit.com/r/freedrumkits/",
    author: "u/sp1200_archive",
    thumbnail_url: null,
    summary:
      "Baterías procesadas con SP-1200 y vinilo, 90–96 BPM, chops listos para sampler.",
    published_at: "2026-12-04T11:20:00Z",
    is_dismissed: false,
    is_saved: false,
  },
];

function mergeRadarLists(
  hubItems: RadarItem[],
  browserFallback: RadarItem[],
  query = ""
): RadarItem[] {
  // Deduplica por URL normalizada y por título+fuente (mismo post repetido
  // con distinta URL), descarta lo que no contenga el término de verdad y
  // ordena: título primero, luego fecha.
  const seenUrls = new Set<string>();
  const seenTitles = new Set<string>();
  const out: RadarItem[] = [];
  for (const item of [...hubItems, ...browserFallback]) {
    const urlKey = normalizeRadarUrl(item.url);
    const titleKey = `${item.source.toLowerCase()}|${item.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()}`;
    if (seenUrls.has(urlKey) || seenTitles.has(titleKey)) continue;
    if (out.some((kept) => isNearDuplicateTitle(item, kept))) continue;
    if (query && relevanceScore(item.title, item.summary, query) === null) continue;
    seenUrls.add(urlKey);
    seenTitles.add(titleKey);
    out.push(item);
  }
  if (query) {
    out.sort(
      (a, b) =>
        (relevanceScore(a.title, a.summary, query) ?? 9) -
          (relevanceScore(b.title, b.summary, query) ?? 9) ||
        new Date(b.published_at).getTime() - new Date(a.published_at).getTime()
    );
  }
  return out;
}

export default function RadarView({ initialDemoMode = false }: { initialDemoMode?: boolean }) {
  const [items, setItems] = useState<RadarItem[]>([]);
  const [recommended, setRecommended] = useState<RadarItem[]>([]);
  const [sources, setSources] = useState<RadarSourceStat[]>(() =>
    DEFAULT_SOURCES.map((s) => ({ source: s, count: 0 }))
  );
  const [source, setSource] = useState("all");
  const [category, setCategory] = useState("all");
  const [query, setQuery] = useState("");
  const [savedOnly, setSavedOnly] = useState(false);
  const [includeDismissed, setIncludeDismissed] = useState(false);
  const [demoDismissedIds, setDemoDismissedIds] = useState<Set<string>>(() => new Set());
  const [demoSavedIds, setDemoSavedIds] = useState<Set<string>>(() => new Set(["radar-demo-2"]));
  const [demoMode, setDemoMode] = useState(initialDemoMode);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [liveSearchInfo, setLiveSearchInfo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const didInitialBrowserBoost = useRef(false);
  const loadSeqRef = useRef(0);

  const loadSources = useCallback(async () => {
    if (demoMode) {
      const counts = new Map<string, number>();
      DEMO_RADAR_ITEMS.forEach((i) => counts.set(i.source, (counts.get(i.source) ?? 0) + 1));
      setSources(DEFAULT_SOURCES.map((s) => ({ source: s, count: counts.get(s) ?? 0 })));
      return;
    }
    try {
      const res = await fetchRadarSources();
      if (res.sources.length > 0) setSources(res.sources);
    } catch {
      // Mantiene las fuentes por defecto si falla
    }
  }, [demoMode]);

  useEffect(() => {
    void loadSources();
  }, [loadSources]);

  const loadRadar = useCallback(async () => {
    const cleanQ = query.trim();
    if (demoMode) {
      let filtered = DEMO_RADAR_ITEMS.map((item) => ({
        ...item,
        is_dismissed: demoDismissedIds.has(item.id),
        is_saved: demoSavedIds.has(item.id),
      }));
      if (!includeDismissed) filtered = filtered.filter((i) => !i.is_dismissed);
      if (savedOnly) filtered = filtered.filter((i) => i.is_saved);
      if (source !== "all") filtered = filtered.filter((i) => i.source === source);
      if (category !== "all") filtered = filtered.filter((i) => i.category === category);
      if (cleanQ) {
        filtered = filtered.filter(
          (i) =>
            relevanceScore(i.title, i.summary, cleanQ) !== null
        );
      }
      setItems(filtered);
      setRecommended(
        DEMO_RADAR_ITEMS.filter((i) => !demoDismissedIds.has(i.id)).slice(0, 3)
      );
      setLiveSearchInfo(
        cleanQ.length >= 2 ? `Modo demo: ${filtered.length} resultados locales para "${cleanQ}"` : null
      );
      setLoading(false);
      setError(null);
      return;
    }

    const seq = ++loadSeqRef.current;
    setLoading(true);
    setError(null);
    try {
      if (cleanQ.length >= 2) {
        // Progresivo: primero lo ya guardado en Neon (rápido), después se
        // completa con la búsqueda en vivo del navegador y del backend en
        // cuanto cada vía responde. Nada de 16-23 s de esqueletos.
        setLiveSearchInfo(`Buscando "${cleanQ}" en las fuentes…`);
        let current: RadarItem[] = [];
        // Una vía lenta puede responder DESPUÉS del plazo: sin esta
        // bandera, su show(..., false) volvía a poner "buscando en el
        // resto de fuentes" y ya nadie lo cerraba (cuelgue de maajins).
        let finished = false;
        const show = (items: RadarItem[], done: boolean) => {
          if (done) finished = true;
          done = done || finished;
          if (seq !== loadSeqRef.current) return;
          current = mergeRadarLists(current, items, cleanQ);
          setItems(current);
          if (current.length > 0) setLoading(false);
          const uniqueSources = new Set(current.map((i) => i.source)).size;
          const kitsNote =
            done &&
            (source === "all" || source === "Kits4Beats") &&
            !current.some((i) => i.source === "Kits4Beats")
              ? " Kits4Beats bloquea la búsqueda en vivo; solo se muestran los ya guardados."
              : "";
          setLiveSearchInfo(
            done
              ? `${current.length} resultados para "${cleanQ}" en ${uniqueSources} ${uniqueSources === 1 ? "fuente" : "fuentes"}.${kitsNote}`
              : `${current.length} resultados para "${cleanQ}"… buscando en el resto de fuentes.`
          );
        };

        const neonPromise = fetchRadarItems({
          source,
          category,
          q: cleanQ,
          includeDismissed,
          savedOnly,
        })
          .then((res) => show(res.items, false))
          .catch(() => null);

        const browserPromise = savedOnly
          ? Promise.resolve()
          : Promise.all([
              searchRedditFromBrowser(cleanQ, source),
              searchArchiveFromBrowser(cleanQ, source),
              searchWordPressFromBrowser(cleanQ, source),
            ]).then(([reddit, archive, wordpress]) => {
              const candidates = [...reddit, ...archive, ...wordpress];
              if (candidates.length > 0) {
                void ingestBrowserRadarItems(candidates).catch(() => null);
                let fallbackItems = candidatesToRadarItems(candidates);
                if (category !== "all") {
                  fallbackItems = fallbackItems.filter((i) => i.category === category);
                }
                if (source !== "all") {
                  fallbackItems = fallbackItems.filter((i) => i.source === source);
                }
                show(fallbackItems, false);
              }
            });

        let hubError: unknown = null;
        const hubPromise = searchRadarSourcesLive({
          q: cleanQ,
          source,
          category,
          includeDismissed,
          savedOnly,
        })
          .then((res) => show(res.items, false))
          .catch((err) => {
            hubError = err;
          });

        // Plazo duro alineado con el backend (índice hasta 20 s): a los
        // 28 s la búsqueda se marca completada con lo que haya, y lo
        // que llegue tarde se suma sin reabrir el "buscando…".
        await Promise.race([
          Promise.allSettled([neonPromise, browserPromise, hubPromise]),
          new Promise((resolve) => setTimeout(resolve, 28000)),
        ]);
        if (seq !== loadSeqRef.current) return;
        if (hubError && current.length === 0) throw hubError;
        show([], true);
        void loadSources();
      } else {
        setLiveSearchInfo(null);
        const [res, rec] = await Promise.all([
          fetchRadarItems({
            source,
            category,
            q: cleanQ,
            includeDismissed,
            savedOnly,
          }),
          fetchRecommendedRadarItems(3),
        ]);
        if (seq !== loadSeqRef.current) return;
        setItems(res.items);
        setRecommended(rec.items);
      }
    } catch (err) {
      if (seq === loadSeqRef.current) {
        setError(err instanceof Error ? err.message : "No se pudo consultar el Radar en Neon");
      }
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  }, [
    demoMode,
    source,
    category,
    query,
    includeDismissed,
    savedOnly,
    demoDismissedIds,
    demoSavedIds,
    loadSources,
  ]);

  useEffect(() => {
    const delay = query.trim().length >= 2 ? 600 : 120;
    const timer = setTimeout(() => {
      void loadRadar();
    }, delay);
    return () => clearTimeout(timer);
  }, [loadRadar, query]);

  // Refresco complementario desde el navegador al abrir el Radar por primera vez
  useEffect(() => {
    if (demoMode || didInitialBrowserBoost.current) return;
    didInitialBrowserBoost.current = true;
    void (async () => {
      const candidates = await fetchLatestRedditFromBrowser("all");
      if (candidates.length > 0) {
        const res = await ingestBrowserRadarItems(candidates).catch(() => null);
        if (res && res.inserted > 0) {
          void loadSources();
          if (!query.trim()) {
            void loadRadar();
          }
        }
      }
    })();
  }, [demoMode, loadRadar, loadSources, query]);

  async function handleLiveSync() {
    if (demoMode) {
      setSyncNotice(
        "Modo demo activo. Inicia sesión con tu cuenta real para sincronizar las 11 fuentes en vivo."
      );
      return;
    }
    setSyncing(true);
    setSyncNotice(null);
    setError(null);
    try {
      const [browserCandidates, serverSync] = await Promise.all([
        fetchLatestRedditFromBrowser("all"),
        syncRadarLive(),
      ]);
      let browserInserted = 0;
      if (browserCandidates.length > 0) {
        const ing = await ingestBrowserRadarItems(browserCandidates).catch(() => null);
        browserInserted = ing?.inserted ?? 0;
      }
      const totalFetched = serverSync.fetched + browserCandidates.length;
      const totalInserted = serverSync.inserted + browserInserted;
      setSyncNotice(
        `Radar actualizado: ${totalFetched} publicaciones revisadas (Reddits + AudioTools + Kits4Beats), ${totalInserted} nuevas añadidas.`
      );
      await Promise.all([loadRadar(), loadSources()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo sincronizar en vivo");
    } finally {
      setSyncing(false);
    }
  }

  async function handleToggleSave(item: RadarItem) {
    if (demoMode || item.id.startsWith("radar-demo-") || item.id.startsWith("live-reddit-")) {
      setDemoSavedIds((prev) => {
        const next = new Set(prev);
        if (next.has(item.id)) next.delete(item.id);
        else next.add(item.id);
        return next;
      });
      return;
    }

    try {
      const res = await toggleSaveRadarItem(item.id);
      setItems((prev) =>
        prev
          .map((i) => (i.id === item.id ? { ...i, is_saved: res.is_saved } : i))
          .filter((i) => (!savedOnly ? true : Boolean(i.is_saved)))
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo guardar el ítem");
    }
  }

  async function handleToggleDismiss(item: RadarItem) {
    if (demoMode || item.id.startsWith("radar-demo-") || item.id.startsWith("live-reddit-")) {
      setDemoDismissedIds((prev) => {
        const next = new Set(prev);
        if (next.has(item.id)) next.delete(item.id);
        else next.add(item.id);
        return next;
      });
      setItems((prev) => prev.filter((i) => i.id !== item.id));
      return;
    }

    try {
      if (item.is_dismissed) {
        await restoreRadarItem(item.id);
      } else {
        await dismissRadarItem(item.id);
      }
      await Promise.all([loadRadar(), loadSources()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo actualizar el estado del ítem");
    }
  }

  return (
    <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-medium tracking-tight text-[var(--text-primary)]">
            Radar de Descubrimiento
          </h1>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            Últimos posts de los Reddits de producción y AudioTools con búsqueda
            unificada. Kits4Beats bloquea la búsqueda en vivo: solo guardados.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {demoMode && (
            <TagBadge tone="accent">
              <Sparkles className="h-3 w-3" />
              Feed Demo
            </TagBadge>
          )}
          <Button
            id="radar-saved-filter-btn"
            variant={savedOnly ? "primary" : "secondary"}
            size="sm"
            leftIcon={<Bookmark className={`h-3.5 w-3.5 ${savedOnly ? "fill-current" : ""}`} />}
            onClick={() => setSavedOnly((v) => !v)}
          >
            Guardados
          </Button>
          <Button
            id="radar-toggle-dismissed-btn"
            variant={includeDismissed ? "primary" : "secondary"}
            size="sm"
            leftIcon={<EyeOff className="h-3.5 w-3.5" />}
            onClick={() => setIncludeDismissed((v) => !v)}
          >
            {includeDismissed ? "Ocultar descartados" : "Descartados"}
          </Button>
          <Button
            id="radar-refresh-btn"
            variant="primary"
            size="sm"
            loading={syncing}
            leftIcon={<RefreshCw className={`h-3.5 w-3.5 ${syncing ? "animate-spin" : ""}`} />}
            onClick={() => void handleLiveSync()}
          >
            {syncing ? "Sincronizando..." : "Sincronizar ahora"}
          </Button>
        </div>
      </header>

      {syncNotice && (
        <div className="mt-4">
          <AlertBanner tone="success">{syncNotice}</AlertBanner>
        </div>
      )}

      {/* Destacados recientes (1 por fuente) */}
      {!loading && recommended.length > 0 && !savedOnly && !query.trim() && (
        <section aria-label="Recomendados del Radar" className="mt-5">
          <div className="mb-2.5 flex items-center gap-2 text-xs font-medium text-[var(--text-secondary)]">
            <Flame className="h-3.5 w-3.5 text-[var(--accent)]" />
            <span>Últimos destacados por fuente</span>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            {recommended.map((item) => (
              <a
                key={`rec-${item.id}`}
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
                className="oled-well group flex items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 transition-colors hover:border-[var(--accent)]/50"
              >
                <div className="min-w-0">
                  <span className="font-mono text-[10px] uppercase text-[var(--accent)]">
                    {item.source} • {item.category}
                  </span>
                  <p className="mt-0.5 truncate text-xs font-medium text-[var(--text-primary)] group-hover:text-[var(--text-primary)]">
                    {item.title}
                  </p>
                </div>
                <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] group-hover:text-[var(--accent)]" />
              </a>
            ))}
          </div>
        </section>
      )}

      {/* Filtros: búsqueda + categorías + fuentes */}
      <SurfaceCard padding="sm" className="mt-5 space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-[220px] flex-1">
            <SearchInput
              id="radar-search-input"
              value={query}
              onChange={setQuery}
              placeholder="Buscar en los Reddits, AudioTools y Kits4Beats (ej: serum, vital, 808, kontakt)..."
            />
            {liveSearchInfo && (
              <p className="mt-1.5 flex items-center gap-1.5 font-mono text-[11px] text-[var(--accent)]">
                <Globe className="h-3 w-3 shrink-0" />
                <span>{liveSearchInfo}</span>
              </p>
            )}
          </div>

          <OledDisplay className="flex items-center gap-1 overflow-x-auto p-1">
            {CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setCategory(cat.id)}
                className={`h-7 rounded-full px-2.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  category === cat.id
                    ? "studio-control text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {cat.label}
              </button>
            ))}
          </OledDisplay>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] pt-3">
          <OledDisplay className="flex items-center gap-1 overflow-x-auto p-1">
            <button
              type="button"
              onClick={() => setSource("all")}
              className={`h-7 rounded-full px-2.5 text-xs font-medium whitespace-nowrap transition-colors ${
                source === "all"
                  ? "studio-control text-[var(--text-primary)]"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              }`}
            >
              Todas las fuentes
            </button>
            {sources.map((src) => (
              <button
                key={src.source}
                type="button"
                onClick={() => setSource(src.source)}
                className={`h-7 rounded-full px-2.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  source === src.source
                    ? "studio-control text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {src.source}
                {src.count > 0 && (
                  <span className="ml-1.5 font-mono text-[10px] text-[var(--text-muted)]">
                    {src.count}
                  </span>
                )}
              </button>
            ))}
          </OledDisplay>
        </div>
      </SurfaceCard>

      {error && !demoMode && (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[var(--accent)]/30 bg-[var(--accent)]/10 px-3.5 py-2.5 text-xs text-[var(--accent)]">
          <span>
            {error}. Pulsa &ldquo;Sincronizar ahora&rdquo; o carga el feed de muestra.
          </span>
          <Button
            id="radar-demo-btn"
            variant="oled"
            size="sm"
            leftIcon={<Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" />}
            onClick={() => setDemoMode(true)}
          >
            Ver Feed Demo
          </Button>
        </div>
      )}

      {loading ? (
        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-44 w-full rounded-xl" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <SurfaceCard className="mt-6">
          <EmptyState
            icon={<Radar className="h-5 w-5" />}
            title={
              savedOnly
                ? "No tienes publicaciones guardadas"
                : query.trim()
                  ? `Sin resultados para "${query.trim()}"`
                  : "Sin publicaciones registradas"
            }
            description={
              query.trim()
                ? "Prueba con otro término o cambia el filtro de fuente/categoría."
                : "Pulsa 'Sincronizar ahora' para traer las últimas novedades de los Reddits y AudioTools."
            }
            action={
              !demoMode && !query.trim() ? (
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="primary"
                    size="sm"
                    loading={syncing}
                    leftIcon={<RefreshCw className="h-3.5 w-3.5" />}
                    onClick={() => void handleLiveSync()}
                  >
                    Sincronizar ahora
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    leftIcon={<Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" />}
                    onClick={() => setDemoMode(true)}
                  >
                    Cargar Feed Demo
                  </Button>
                </div>
              ) : undefined
            }
          />
        </SurfaceCard>
      ) : (
        <section aria-label="Novedades del Radar" className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((item) => (
            <div
              key={item.id}
              className={`studio-panel group flex flex-col justify-between overflow-hidden rounded-xl transition-all duration-150 ease-out hover:-translate-y-0.5 hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface-hover)] ${
                item.is_dismissed ? "opacity-60" : ""
              }`}
            >
              {item.thumbnail_url && (
                <a
                  href={item.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block h-32 w-full overflow-hidden border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
                >
                  <img
                    src={item.thumbnail_url}
                    alt=""
                    loading="lazy"
                    className="h-full w-full object-cover opacity-85 transition-transform duration-300 group-hover:scale-105 group-hover:opacity-100"
                  />
                </a>
              )}

              <div className="flex flex-1 flex-col justify-between p-5">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <TagBadge tone="accent">{item.source}</TagBadge>
                      <span className="rounded border border-[var(--border-subtle)] bg-[var(--bg-oled)] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[var(--text-muted)]">
                        {item.category}
                      </span>
                    </div>
                    <span className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                      {new Date(item.published_at).toLocaleDateString("es-ES")}
                    </span>
                  </div>

                  <a
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-3.5 block"
                  >
                    <h2 className="line-clamp-2 text-sm font-medium leading-snug text-[var(--text-primary)] group-hover:text-[var(--text-primary)]">
                      {item.title}
                    </h2>
                  </a>

                  {item.summary && (
                    <p className="mt-2 line-clamp-3 text-xs leading-relaxed text-[var(--text-secondary)]">
                      {item.summary}
                    </p>
                  )}
                </div>

                <div className="mt-5 flex items-center justify-between border-t border-[var(--border-subtle)] pt-3 text-[11px]">
                  <span className="truncate font-mono text-[var(--text-muted)]">
                    {item.author || item.category}
                  </span>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void handleToggleSave(item)}
                      title={item.is_saved ? "Quitar de guardados" : "Guardar para después"}
                      aria-label={item.is_saved ? "Quitar de guardados" : "Guardar"}
                      className={`inline-flex h-7 w-7 items-center justify-center rounded-full transition-colors ${
                        item.is_saved
                          ? "bg-[var(--accent)]/15 text-[var(--accent)]"
                          : "text-[var(--text-muted)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      <Bookmark className={`h-3.5 w-3.5 ${item.is_saved ? "fill-current" : ""}`} />
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleToggleDismiss(item)}
                      title={item.is_dismissed ? "Restaurar publicación" : "Descartar publicación"}
                      aria-label={item.is_dismissed ? "Restaurar" : "Descartar"}
                      className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                    >
                      {item.is_dismissed ? (
                        <ArchiveRestore className="h-3.5 w-3.5" />
                      ) : (
                        <EyeOff className="h-3.5 w-3.5" />
                      )}
                    </button>

                    <a
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="ml-1 inline-flex items-center gap-1 font-medium text-[var(--text-primary)] hover:text-[var(--accent)]"
                    >
                      Abrir
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </section>
      )}
    </main>
  );
}
