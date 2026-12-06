import { useEffect, useState } from "react";
import { ExternalLink, Radar, RefreshCw, Sparkles } from "lucide-react";
import {
  Button,
  EmptyState,
  OledDisplay,
  Skeleton,
  SurfaceCard,
  TagBadge,
} from "../../core/ui";
import { fetchRadarItems } from "../../lib/api";
import type { RadarItem } from "../../lib/types";

const SOURCES = ["all", "r/Drumkits", "r/SerumPresets", "Kits4Beats", "AudioTools"];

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
  },
];

export default function RadarView({ initialDemoMode = false }: { initialDemoMode?: boolean }) {
  const [items, setItems] = useState<RadarItem[]>([]);
  const [source, setSource] = useState("all");
  const [demoMode, setDemoMode] = useState(initialDemoMode);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function loadRadar(selectedSource: string, useDemo = demoMode) {
    if (useDemo) {
      const filtered =
        selectedSource === "all"
          ? DEMO_RADAR_ITEMS
          : DEMO_RADAR_ITEMS.filter((i) => i.source === selectedSource);
      setItems(filtered);
      setLoading(false);
      setError(null);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const res = await fetchRadarItems(selectedSource);
      setItems(res.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo consultar el Radar en Neon");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadRadar(source, demoMode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [source, demoMode]);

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
            id="radar-refresh-btn"
            variant="secondary"
            size="sm"
            leftIcon={<RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />}
            onClick={() => void loadRadar(source, demoMode)}
          >
            Sincronizar
          </Button>
        </div>
      </header>

      {/* Selector de fuentes en contenedor OLED */}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <OledDisplay className="flex items-center gap-1 overflow-x-auto p-1">
          {SOURCES.map((src) => (
            <button
              key={src}
              type="button"
              onClick={() => setSource(src)}
              className={`h-8 rounded-md px-3 text-xs font-medium whitespace-nowrap transition-colors ${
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
            title="Sin publicaciones registradas en Neon"
            description="Ejecuta el workflow programado radar_cron.yml en GitHub Actions o carga el feed de muestra para revisar el diseño de tarjetas."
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
            <a
              key={item.id}
              href={item.url}
              target="_blank"
              rel="noopener noreferrer"
              className="studio-panel group flex flex-col justify-between rounded-xl p-5 transition-all duration-150 ease-out hover:-translate-y-0.5 hover:border-[var(--border-strong)] hover:bg-[#151820]"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <TagBadge tone="accent">{item.source}</TagBadge>
                  <span className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">
                    {new Date(item.published_at).toLocaleDateString("es-ES")}
                  </span>
                </div>

                <h2 className="mt-3.5 line-clamp-2 text-sm font-semibold leading-snug text-[var(--text-primary)] group-hover:text-white">
                  {item.title}
                </h2>

                {item.summary && (
                  <p className="mt-2 line-clamp-3 text-xs leading-relaxed text-[var(--text-secondary)]">
                    {item.summary}
                  </p>
                )}
              </div>

              <div className="mt-5 flex items-center justify-between border-t border-[var(--border-subtle)] pt-3 text-[11px]">
                <span className="font-mono text-[var(--text-muted)]">
                  {item.author || item.category}
                </span>
                <span className="inline-flex items-center gap-1 font-medium text-[var(--text-primary)] group-hover:text-[var(--accent)]">
                  Abrir fuente
                  <ExternalLink className="h-3 w-3" />
                </span>
              </div>
            </a>
          ))}
        </section>
      )}
    </main>
  );
}
