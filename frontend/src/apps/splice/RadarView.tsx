import { useCallback, useEffect, useState } from "react";
import {
  ArchiveRestore,
  ExternalLink,
  EyeOff,
  Flame,
  Radar,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import {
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
  fetchRecommendedRadarItems,
  restoreRadarItem,
} from "../../lib/api";
import type { RadarItem } from "../../lib/types";

const SOURCES = ["all", "r/Drumkits", "r/SerumPresets", "Kits4Beats", "AudioTools"];
const CATEGORIES = [
  { id: "all", label: "Todas" },
  { id: "drumkit", label: "Drumkits" },
  { id: "preset", label: "Presets" },
  { id: "pack", label: "Sample Packs" },
  { id: "plugin", label: "Plugins / Tools" },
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
  },
  {
    id: "radar-demo-3",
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
  },
  {
    id: "radar-demo-4",
    title: "Vital Spectral Tables Pack — 40 Custom Wavetables",
    source: "AudioTools",
    category: "plugin",
    url: "https://vital.audio/",
    author: "AudioTools",
    thumbnail_url: null,
    summary:
      "Tablas de onda generadas a partir de sintetizadores hardware Buchla y Oberheim para Vital Synth.",
    published_at: "2026-12-04T16:45:00Z",
    is_dismissed: false,
  },
];

export default function RadarView({ initialDemoMode = false }: { initialDemoMode?: boolean }) {
  const [items, setItems] = useState<RadarItem[]>([]);
  const [recommended, setRecommended] = useState<RadarItem[]>([]);
  const [source, setSource] = useState("all");
  const [category, setCategory] = useState("all");
  const [query, setQuery] = useState("");
  const [includeDismissed, setIncludeDismissed] = useState(false);
  const [demoDismissedIds, setDemoDismissedIds] = useState<Set<string>>(() => new Set());
  const [demoMode, setDemoMode] = useState(initialDemoMode);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadRadar = useCallback(async () => {
    if (demoMode) {
      let filtered = DEMO_RADAR_ITEMS.map((item) => ({
        ...item,
        is_dismissed: demoDismissedIds.has(item.id),
      }));
      if (!includeDismissed) filtered = filtered.filter((i) => !i.is_dismissed);
      if (source !== "all") filtered = filtered.filter((i) => i.source === source);
      if (category !== "all") filtered = filtered.filter((i) => i.category === category);
      if (query.trim()) {
        const qL = query.trim().toLowerCase();
        filtered = filtered.filter(
          (i) =>
            i.title.toLowerCase().includes(qL) ||
            (i.summary || "").toLowerCase().includes(qL) ||
            i.source.toLowerCase().includes(qL)
        );
      }
      setItems(filtered);
      setRecommended(
        DEMO_RADAR_ITEMS.filter(
          (i) => !demoDismissedIds.has(i.id) && ["drumkit", "preset", "pack"].includes(i.category)
        ).slice(0, 3)
      );
      setLoading(false);
      setError(null);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const [res, rec] = await Promise.all([
        fetchRadarItems({
          source,
          category,
          q: query,
          includeDismissed,
        }),
        fetchRecommendedRadarItems(3),
      ]);
      setItems(res.items);
      setRecommended(rec.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo consultar el Radar en Neon");
    } finally {
      setLoading(false);
    }
  }, [demoMode, source, category, query, includeDismissed, demoDismissedIds]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadRadar();
    }, 150);
    return () => clearTimeout(timer);
  }, [loadRadar]);

  async function handleToggleDismiss(item: RadarItem) {
    if (demoMode || item.id.startsWith("radar-demo-")) {
      setDemoDismissedIds((prev) => {
        const next = new Set(prev);
        if (next.has(item.id)) next.delete(item.id);
        else next.add(item.id);
        return next;
      });
      return;
    }

    try {
      if (item.is_dismissed) {
        await restoreRadarItem(item.id);
      } else {
        await dismissRadarItem(item.id);
      }
      await loadRadar();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo actualizar el estado del ítem");
    }
  }

  return (
    <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
            Radar de Descubrimiento
          </h1>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            Drumkits, bancos de presets y utilidades recopilados cada 6 horas por GitHub Actions sin
            ruido ni publicidad.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {demoMode && (
            <TagBadge tone="accent">
              <Sparkles className="h-3 w-3" />
              Feed Demo
            </TagBadge>
          )}
          <Button
            id="radar-toggle-dismissed-btn"
            variant={includeDismissed ? "primary" : "secondary"}
            size="sm"
            leftIcon={<EyeOff className="h-3.5 w-3.5" />}
            onClick={() => setIncludeDismissed((v) => !v)}
          >
            {includeDismissed ? "Ocultar descartados" : "Ver descartados"}
          </Button>
          <Button
            id="radar-refresh-btn"
            variant="secondary"
            size="sm"
            leftIcon={<RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />}
            onClick={() => void loadRadar()}
          >
            Sincronizar
          </Button>
        </div>
      </header>

      {/* Recomendados */}
      {!loading && recommended.length > 0 && (
        <section aria-label="Recomendados del Radar" className="mt-5">
          <div className="mb-2.5 flex items-center gap-2 text-xs font-medium text-[var(--text-secondary)]">
            <Flame className="h-3.5 w-3.5 text-[var(--accent)]" />
            <span>Destacados recientes</span>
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
                  <p className="mt-0.5 truncate text-xs font-medium text-[var(--text-primary)] group-hover:text-white">
                    {item.title}
                  </p>
                </div>
                <ExternalLink className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] group-hover:text-[var(--accent)]" />
              </a>
            ))}
          </div>
        </section>
      )}

      {/* Filtros: búsqueda + fuentes + categorías */}
      <SurfaceCard padding="sm" className="mt-5 space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-[220px] flex-1">
            <SearchInput
              id="radar-search-input"
              value={query}
              onChange={setQuery}
              placeholder="Buscar drumkits, serum, vital, ukg, lofi..."
            />
          </div>

          <OledDisplay className="flex items-center gap-1 overflow-x-auto p-1">
            {CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setCategory(cat.id)}
                className={`h-7 rounded-md px-2.5 text-xs font-medium whitespace-nowrap transition-colors ${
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
            {SOURCES.map((src) => (
              <button
                key={src}
                type="button"
                onClick={() => setSource(src)}
                className={`h-7 rounded-md px-2.5 text-xs font-medium whitespace-nowrap transition-colors ${
                  source === src
                    ? "studio-control text-[var(--text-primary)]"
                    : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                }`}
              >
                {src === "all" ? "Todas las fuentes" : src}
              </button>
            ))}
          </OledDisplay>
        </div>
      </SurfaceCard>

      {error && !demoMode && (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
          <span>
            {error}. Verifica <code className="font-mono">radar_cron.yml</code> o revisa una muestra
            del catálogo.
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
            <Skeleton key={i} className="h-40 w-full rounded-xl" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <SurfaceCard className="mt-6">
          <EmptyState
            icon={<Radar className="h-5 w-5" />}
            title="Sin publicaciones registradas"
            description="Ajusta los filtros, ejecuta el workflow radar_cron.yml o carga el feed de muestra para revisar las tarjetas."
            action={
              !demoMode ? (
                <Button
                  variant="secondary"
                  size="sm"
                  leftIcon={<Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" />}
                  onClick={() => setDemoMode(true)}
                >
                  Cargar Feed Demo
                </Button>
              ) : undefined
            }
          />
        </SurfaceCard>
      ) : (
        <section aria-label="Novedades del Radar" className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((item) => (
            <div
              key={item.id}
              className={`studio-panel group flex flex-col justify-between rounded-xl p-5 transition-all duration-150 ease-out hover:-translate-y-0.5 hover:border-[var(--border-strong)] hover:bg-[#151820] ${
                item.is_dismissed ? "opacity-60" : ""
              }`}
            >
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
                  <h2 className="line-clamp-2 text-sm font-semibold leading-snug text-[var(--text-primary)] group-hover:text-white">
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

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleToggleDismiss(item)}
                    title={item.is_dismissed ? "Restaurar publicación" : "Descartar publicación"}
                    className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] text-[var(--text-muted)] transition-colors hover:bg-white/[0.06] hover:text-[var(--text-primary)]"
                  >
                    {item.is_dismissed ? (
                      <>
                        <ArchiveRestore className="h-3 w-3" />
                        Restaurar
                      </>
                    ) : (
                      <>
                        <EyeOff className="h-3 w-3" />
                        Descartar
                      </>
                    )}
                  </button>

                  <a
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium text-[var(--text-primary)] hover:text-[var(--accent)]"
                  >
                    Abrir
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              </div>
            </div>
          ))}
        </section>
      )}
    </main>
  );
}
