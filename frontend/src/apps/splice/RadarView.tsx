import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArchiveRestore,
  Bookmark,
  Download,
  ExternalLink,
  EyeOff,
  Flame,
  Globe,
  Radar,
  RefreshCw,
  Send,
  Sparkles,
} from "lucide-react";
import {
  AlertBanner,
  Button,
  CatMascot,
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
  fetchRadarTelegramStatus,
  fetchRecommendedRadarItems,
  ingestBrowserRadarItems,
  resolveRadarDownload,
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
  sourcePriority,
} from "../../lib/redditBrowserClient";
import type { RadarItem, RadarSourceStat, RadarTelegramStatus } from "../../lib/types";
import { RadarTelegramModal } from "./RadarTelegramModal";

const DEFAULT_SOURCES = [
  "Telegram",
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
    if (seenUrls.has(urlKey) || seenTitles.has(titleKey)) {
      const kept = out.find(
        (k) => normalizeRadarUrl(k.url) === urlKey || `${k.source.toLowerCase()}|${k.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()}` === titleKey
      );
      if (kept && !kept.thumbnail_url && item.thumbnail_url) kept.thumbnail_url = item.thumbnail_url;
      continue;
    }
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
        sourcePriority(a.source) - sourcePriority(b.source) ||
        new Date(b.published_at).getTime() - new Date(a.published_at).getTime()
    );
  }
  return out;
}

export default function RadarView({
  initialDemoMode = false,
  isAdmin = false,
}: {
  initialDemoMode?: boolean;
  isAdmin?: boolean;
}) {
  const [items, setItems] = useState<RadarItem[]>([]);
  const [recommended, setRecommended] = useState<RadarItem[]>([]);
  const [sources, setSources] = useState<RadarSourceStat[]>(() =>
    DEFAULT_SOURCES.map((s) => ({ source: s, count: 0 }))
  );
  const [source, setSource] = useState("all");
  const [category, setCategory] = useState("all");
  const [query, setQuery] = useState(() => {
    try {
      return new URLSearchParams(window.location.search).get("q") || "";
    } catch {
      return "";
    }
  });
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
  const [telegramModalOpen, setTelegramModalOpen] = useState(false);
  const [telegramStatus, setTelegramStatus] = useState<RadarTelegramStatus | null>(null);
  // Descarga directa por tarjeta: ids resolviendo ahora mismo y
  // enlaces ya resueltos (url + host para la etiqueta del botón).
  const [downloadingIds, setDownloadingIds] = useState<Set<string>>(() => new Set());
  const [resolvedDownloads, setResolvedDownloads] = useState<
    Record<string, { url: string; host: string | null }>
  >({});
  const didInitialBrowserBoost = useRef(false);
  const loadSeqRef = useRef(0);

  const loadTelegramStatus = useCallback(async () => {
    if (demoMode) return;
    try {
      const st = await fetchRadarTelegramStatus();
      setTelegramStatus(st);
    } catch {
      // Silencioso si el backend no responde
    }
  }, [demoMode]);

  useEffect(() => {
    void loadTelegramStatus();
  }, [loadTelegramStatus]);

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
        // Sin parciales: se espera a que completen TODAS las vías
        // (Neon, navegador y backend/índice) o al plazo duro de 6,5 s,
        // y el total final se muestra de una vez. Antes cada vía
        // pintaba lo suyo al llegar y el usuario veía 2 kits y luego
        // más, sin saber si la búsqueda había terminado. Cada vía
        // recoge en el buffer al terminar (sin pintar), para que la
        // vía lenta no haga perder lo que otra ya trajo si salta el
        // plazo; lo que llegue tras el plazo se ignora (finished).
        setLiveSearchInfo(`Buscando "${cleanQ}" en todas las fuentes…`);
        setItems([]);
        let collected: RadarItem[] = [];
        let hubError: unknown = null;
        let finished = false;
        const collect = (items: RadarItem[]) => {
          if (finished) return;
          collected = mergeRadarLists(collected, items, cleanQ);
        };

        const neonPromise = fetchRadarItems({
          source,
          category,
          q: cleanQ,
          includeDismissed,
          savedOnly,
        })
          .then((res) => collect(res.items))
          .catch(() => null);

        // Cada vía del navegador recoge por separado en el buffer:
        // si el archivo (PullPush) tarda más que el plazo, no se
        // pierden los resultados que WordPress/Reddit ya trajeron.
        const browserVia = (
          via: Promise<Awaited<ReturnType<typeof searchRedditFromBrowser>>>
        ) =>
          via
            .then((candidates) => {
              if (candidates.length === 0) return;
              void ingestBrowserRadarItems(candidates).catch(() => null);
              let fallbackItems = candidatesToRadarItems(candidates);
              if (category !== "all") {
                fallbackItems = fallbackItems.filter((i) => i.category === category);
              }
              if (source !== "all") {
                fallbackItems = fallbackItems.filter((i) => i.source === source);
              }
              collect(fallbackItems);
            })
            .catch(() => null);

        const browserPromise = savedOnly
          ? Promise.resolve()
          : Promise.all([
              browserVia(searchRedditFromBrowser(cleanQ, source)),
              browserVia(searchArchiveFromBrowser(cleanQ, source)),
              browserVia(searchWordPressFromBrowser(cleanQ, source)),
            ]);

        const hubPromise = searchRadarSourcesLive({
          q: cleanQ,
          source,
          category,
          includeDismissed,
          savedOnly,
        })
          .then((res) => collect(res.items))
          .catch((err) => {
            hubError = err;
          });

        await Promise.race([
          Promise.allSettled([neonPromise, browserPromise, hubPromise]),
          new Promise((resolve) => setTimeout(resolve, 6500)),
        ]);
        finished = true;
        if (seq !== loadSeqRef.current) return;
        if (hubError && collected.length === 0) throw hubError;
        const uniqueSources = new Set(collected.map((i) => i.source)).size;
        setItems(collected);
        setLiveSearchInfo(
          `${collected.length} resultados para "${cleanQ}" en ${uniqueSources} ${uniqueSources === 1 ? "fuente" : "fuentes"}.`
        );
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
    const delay = query.trim().length >= 2 ? 350 : 120;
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

  // PasteIndex es un gate con Referer de kits4beats.com +
  // verificacion humana: abierto desde MonchiHub redirige a la raiz
  // de Kits4Beats. Nunca se abre el gate; se abre el post, donde su
  // boton de descarga si llega al gate correctamente.
  function isGateUrl(url: string) {
    try {
      const host = new URL(url).hostname.replace(/^www\./, "");
      return host === "pasteindex.com";
    } catch {
      return false;
    }
  }

  async function handleDownload(item: RadarItem) {
    // Demo: sin backend que resuelva, se abre el post original.
    if (demoMode || item.id.startsWith("radar-demo-")) {
      window.open(item.url, "_blank", "noopener,noreferrer");
      return;
    }
    // Ya resuelto antes: abrir directo, sin volver a preguntar.
    // Un gate cacheado de una sesion anterior se sustituye por el post.
    const cached = resolvedDownloads[item.id];
    if (cached) {
      window.open(isGateUrl(cached.url) ? item.url : cached.url, "_blank", "noopener,noreferrer");
      return;
    }
    if (downloadingIds.has(item.id)) return;

    // Pestaña abierta en el propio clic: si se abre tras el await,
    // el bloqueador de popups la mata cuando la resolución tarda.
    // mode "redirect"/"open_tab" se trata igual: pestaña nueva.
    const tab = window.open("", "_blank");
    if (tab) {
      try {
        tab.opener = null;
      } catch {
        // Sin acceso al opener, la pestaña sigue valiendo.
      }
    }
    setDownloadingIds((prev) => new Set(prev).add(item.id));
    let target = item.url;
    try {
      const res = await resolveRadarDownload(item);
      if (res.ok && res.download_url) {
        // Defensa extra: si un backend viejo devuelve el gate, se
        // abre el post de Kits4Beats y la etiqueta lo dice.
        const gate = isGateUrl(res.download_url);
        target = gate ? item.url : res.download_url;
        let host = gate ? "Kits4Beats" : res.host;
        if (!host) {
          try {
            host = new URL(target).hostname.replace(/^www\./, "");
          } catch {
            host = null;
          }
        }
        setResolvedDownloads((prev) => ({
          ...prev,
          [item.id]: { url: target, host },
        }));
      } else if (res.fallback_url) {
        target = res.fallback_url;
      }
    } catch {
      // Sin resolución (red, timeout, backend caído): post original.
      target = item.url;
    } finally {
      setDownloadingIds((prev) => {
        const next = new Set(prev);
        next.delete(item.id);
        return next;
      });
    }
    if (tab && !tab.closed) {
      tab.location.href = target;
    } else {
      window.open(target, "_blank", "noopener,noreferrer");
    }
  }

  return (
    <main className="yt-enter mx-auto max-w-6xl px-4 pt-4 pb-10 sm:px-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <CatMascot variant="mosca" size={64} />
          <div>
            <div className="yt-eyebrow">Descubrimiento sin ruido</div>
            <h1 className="yt-h1 mt-1">Radar de Packs</h1>
            <p className="yt-sub mt-1">
              Últimos posts de Telegram, r/Drumkits, r/kitsupplyyy, AudioTools y Kits4Beats con
              búsqueda unificada y descarga directa.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {demoMode && (
            <TagBadge tone="accent">
              <Sparkles className="h-3 w-3" />
              Feed Demo
            </TagBadge>
          )}
          <Button
            id="radar-telegram-btn"
            variant={telegramStatus?.connected ? "primary" : "secondary"}
            size="sm"
            leftIcon={<Send className="h-3.5 w-3.5" />}
            onClick={() => setTelegramModalOpen(true)}
          >
            Telegram
            {telegramStatus?.groups_count
              ? ` (${telegramStatus.groups_count})`
              : telegramStatus?.connected
                ? " · ON"
                : ""}
          </Button>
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
          <div className="yt-group-label mb-2 px-1">
            <span className="inline-flex items-center gap-1.5">
              <Flame className="h-3.5 w-3.5 text-[var(--text)]" />
              Últimos destacados por fuente
            </span>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {recommended.map((item) => (
              <a
                key={`rec-${item.id}`}
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
                className="group flex min-w-0 items-center justify-between gap-3 rounded-[16px] border border-[var(--border)] bg-[var(--group)] px-3.5 py-2.5 transition-colors hover:border-[var(--border-hi)] hover:bg-[var(--group-2)]"
              >
                <div className="min-w-0">
                  <span className="font-mono text-[10.5px] uppercase text-[var(--label-3)]">
                    {item.source} · {item.category}
                  </span>
                  <p className="mt-0.5 truncate text-[13px] font-[600] text-[var(--text)]">
                    {item.title}
                  </p>
                </div>
                <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[var(--label-3)] group-hover:text-[var(--text)]" />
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
              placeholder="Buscar en Telegram, Reddits, AudioTools y Kits4Beats (ej: carti, serum, vital, 808)..."
            />
            {liveSearchInfo && (
              <p className="mt-1.5 flex items-center gap-1.5 font-mono text-[11px] text-[var(--label-2)]">
                <Globe className="h-3 w-3 shrink-0" />
                <span>{liveSearchInfo}</span>
              </p>
            )}
          </div>

          <div className="yt-pill-strip flex max-w-full flex-wrap items-center">
            {CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setCategory(cat.id)}
                className={`yt-pill-tab whitespace-nowrap ${
                  category === cat.id ? "active" : ""
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--separator)] pt-3">
          <OledDisplay className="flex max-w-full items-center gap-1 overflow-x-auto overscroll-x-contain p-1">
            <button
              type="button"
              onClick={() => setSource("all")}
              className={`yt-pill-tab !py-1 whitespace-nowrap ${
                source === "all" ? "active" : ""
              }`}
            >
              Todas las fuentes
            </button>
            {sources.map((src) => (
              <button
                key={src.source}
                type="button"
                onClick={() => setSource(src.source)}
                className={`yt-pill-tab !py-1 whitespace-nowrap ${
                  source === src.source ? "active" : ""
                }`}
              >
                {src.source}
                {src.count > 0 && (
                  <span
                    className={`ml-1.5 font-mono text-[10px] ${
                      source === src.source ? "text-black/60" : "text-[var(--label-3)]"
                    }`}
                  >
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
        <div className="mt-6 space-y-4">
          <div className="flex flex-col items-center justify-center gap-1.5 py-2">
            <CatMascot variant="loading" size={72} interactive={false} />
            <span className="font-mono text-xs text-[var(--label-2)]">Buscando packs…</span>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <Skeleton key={i} className="h-44 w-full rounded-xl" />
            ))}
          </div>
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
              {item.thumbnail_url ? (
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
                    referrerPolicy="no-referrer"
                    onError={(e) => {
                      const a = e.currentTarget.closest("a");
                      if (a) a.style.display = "none";
                    }}
                    className="h-full w-full object-cover opacity-85 transition-transform duration-300 group-hover:scale-105 group-hover:opacity-100"
                  />
                </a>
              ) : (
                <div
                  aria-hidden="true"
                  className="flex h-32 w-full items-center justify-center border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] font-mono text-[11px] uppercase tracking-widest text-[var(--text-muted)]"
                >
                  {item.source}
                </div>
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
                  <span className="min-w-0 flex-1 truncate font-mono text-[var(--text-muted)]">
                    {item.author || item.category}
                  </span>

                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void handleToggleSave(item)}
                      title={item.is_saved ? "Quitar de guardados" : "Guardar para después"}
                      aria-label={item.is_saved ? "Quitar de guardados" : "Guardar"}
                      className={`inline-flex h-11 w-11 items-center justify-center rounded-full transition-colors md:h-7 md:w-7 ${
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
                      className="inline-flex h-11 w-11 items-center justify-center rounded-full text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] md:h-7 md:w-7"
                    >
                      {item.is_dismissed ? (
                        <ArchiveRestore className="h-3.5 w-3.5" />
                      ) : (
                        <EyeOff className="h-3.5 w-3.5" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleDownload(item)}
                      disabled={downloadingIds.has(item.id)}
                      title={
                        resolvedDownloads[item.id]?.host === "Kits4Beats"
                          ? "Abrir el post en Kits4Beats para descargar"
                          : resolvedDownloads[item.id]?.host
                            ? `Descargar desde ${resolvedDownloads[item.id]?.host}`
                            : "Buscar enlace de descarga directa"
                      }
                      aria-label="Descargar"
                      className="ml-1 inline-flex h-11 items-center gap-1 rounded-full px-2 font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--accent)] disabled:cursor-wait disabled:text-[var(--text-muted)] md:h-7"
                    >
                      <Download
                        className={`h-3.5 w-3.5 shrink-0 ${downloadingIds.has(item.id) ? "animate-pulse" : ""}`}
                      />
                      <span className="max-w-[92px] truncate">
                        {downloadingIds.has(item.id)
                          ? "Buscando enlace…"
                          : (resolvedDownloads[item.id]?.host ?? "Descargar")}
                      </span>
                    </button>

                    <a
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="ml-1 inline-flex min-h-[44px] items-center gap-1 px-1 font-medium text-[var(--text-primary)] hover:text-[var(--accent)] md:min-h-0"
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

      <RadarTelegramModal
        open={telegramModalOpen}
        onClose={() => setTelegramModalOpen(false)}
        status={telegramStatus}
        isAdmin={isAdmin}
        demoMode={demoMode}
        onRefreshStatus={loadTelegramStatus}
        onAfterSync={async () => {
          await loadSources();
          await loadRadar();
        }}
      />
    </main>
  );
}
