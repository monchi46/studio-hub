import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  Download,
  FileAudio,
  Heart,
  Pause,
  Play,
  Sparkles,
  Upload,
} from "lucide-react";
import { useGlobalPlayer } from "../../core/audio/PlayerContext";
import { getStudioDemoSamples } from "../../core/audio/synthDemoSamples";
import {
  AlertBanner,
  BpmBadge,
  Button,
  EmptyState,
  KbdShortcut,
  KeyBadge,
  OledDisplay,
  SearchInput,
  Skeleton,
  SurfaceCard,
  TagBadge,
} from "../../core/ui";
import {
  fetchSamples,
  getSampleDownloadUrl,
  toggleSampleFavorite,
  uploadPackOrSample,
} from "../../lib/api";
import type { SampleItem } from "../../lib/types";

const CATEGORIES = [
  { id: "all", label: "Todos" },
  { id: "one-shot", label: "One-Shots" },
  { id: "loop", label: "Loops" },
  { id: "preset", label: "Presets" },
  { id: "midi", label: "MIDI" },
];

function formatDuration(ms: number): string {
  if (!ms) return "—";
  const s = ms / 1000;
  return s < 10 ? `${s.toFixed(1)}s` : `${Math.round(s)}s`;
}

function formatBytes(bytes: number): string {
  if (!bytes) return "—";
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Genera barras de onda deterministas a partir del hash del sample para escaneo visual rápido. */
function MiniWaveformBars({ hash, active }: { hash: string; active: boolean }) {
  const bars = useMemo(() => {
    const out: number[] = [];
    for (let i = 0; i < 22; i++) {
      const code = hash.charCodeAt(i % hash.length) || 65;
      const h = 22 + ((code * (i + 7) * 13) % 78);
      out.push(h);
    }
    return out;
  }, [hash]);

  return (
    <div aria-hidden="true" className="hidden h-6 items-center gap-[2px] md:flex">
      {bars.map((pct, i) => (
        <span
          key={i}
          style={{ height: `${pct}%` }}
          className={`w-[2px] rounded-full transition-colors ${
            active ? "bg-[var(--accent)]" : "bg-[#2E3442]"
          }`}
        />
      ))}
    </div>
  );
}

export default function SpliceApp({ initialDemoMode = false }: { initialDemoMode?: boolean }) {
  const {
    currentSample,
    isPlaying,
    setQueue,
    playSample,
    togglePlayPause,
    prefetchSampleUrl,
    updateSampleMeta,
  } = useGlobalPlayer();

  const [samples, setSamples] = useState<SampleItem[]>([]);
  const [demoMode, setDemoMode] = useState(initialDemoMode);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filtros
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [bpmMin, setBpmMin] = useState("");
  const [bpmMax, setBpmMax] = useState("");

  // Subida de packs
  const [uploading, setUploading] = useState(false);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Fila enfocada por teclado/clic
  const [focusedId, setFocusedId] = useState<string | null>(null);

  const loadSamples = useCallback(async () => {
    if (demoMode) {
      let list = getStudioDemoSamples();
      if (query.trim()) {
        const qLower = query.trim().toLowerCase();
        list = list.filter(
          (s) =>
            s.filename.toLowerCase().includes(qLower) ||
            (s.pack_name || "").toLowerCase().includes(qLower) ||
            s.tags.some((t) => t.toLowerCase().includes(qLower))
        );
      }
      if (category !== "all") list = list.filter((s) => s.category === category);
      if (favoritesOnly) list = list.filter((s) => s.is_favorite);
      if (bpmMin) list = list.filter((s) => (s.bpm ?? 0) >= Number(bpmMin));
      if (bpmMax) list = list.filter((s) => (s.bpm ?? 999) <= Number(bpmMax));

      setSamples(list);
      setQueue(list);
      setLoading(false);
      setError(null);
      if (list.length > 0 && !focusedId) setFocusedId(list[0].id);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const res = await fetchSamples({
        q: query,
        category,
        favoritesOnly,
        bpmMin: bpmMin ? Number(bpmMin) : undefined,
        bpmMax: bpmMax ? Number(bpmMax) : undefined,
      });
      setSamples(res.items);
      setQueue(res.items);
      if (res.items.length > 0 && !focusedId) {
        setFocusedId(res.items[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo conectar con Neon PostgreSQL");
    } finally {
      setLoading(false);
    }
  }, [demoMode, query, category, favoritesOnly, bpmMin, bpmMax, focusedId, setQueue]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadSamples();
    }, 160);
    return () => clearTimeout(timer);
  }, [loadSamples]);

  const handleToggleFavorite = useCallback(
    async (sample: SampleItem) => {
      const nextFav = !sample.is_favorite;
      setSamples((prev) =>
        prev
          .map((item) => (item.id === sample.id ? { ...item, is_favorite: nextFav } : item))
          .filter((item) => (!favoritesOnly ? true : Boolean(item.is_favorite)))
      );
      updateSampleMeta(sample.id, { is_favorite: nextFav });

      if (sample.id.startsWith("demo-")) {
        const target = getStudioDemoSamples().find((d) => d.id === sample.id);
        if (target) target.is_favorite = nextFav;
        return;
      }

      try {
        const res = await toggleSampleFavorite(sample.id);
        setSamples((prev) =>
          prev.map((item) =>
            item.id === sample.id ? { ...item, is_favorite: res.is_favorite } : item
          )
        );
        updateSampleMeta(sample.id, { is_favorite: res.is_favorite });
      } catch {
        // Revertir actualización optimista si falla la petición
        setSamples((prev) =>
          prev.map((item) =>
            item.id === sample.id ? { ...item, is_favorite: !nextFav } : item
          )
        );
        updateSampleMeta(sample.id, { is_favorite: !nextFav });
      }
    },
    [favoritesOnly, updateSampleMeta]
  );

  const handleRowTrigger = useCallback(
    (sample: SampleItem) => {
      setFocusedId(sample.id);
      if (currentSample?.id === sample.id) {
        togglePlayPause();
      } else {
        void playSample(sample, samples);
      }
    },
    [currentSample, samples, playSample, togglePlayPause]
  );

  // Virtualización de lista (@tanstack/react-virtual)
  const parentRef = useRef<HTMLDivElement>(null);
  const rowVirtualizer = useVirtualizer({
    count: samples.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => 58,
    overscan: 8,
  });

  const virtualItems = rowVirtualizer.getVirtualItems();

  // Flujo C: Prefetch en memoria de previews visibles
  useEffect(() => {
    for (const vItem of virtualItems) {
      const sample = samples[vItem.index];
      if (sample) prefetchSampleUrl(sample);
    }
  }, [virtualItems, samples, prefetchSampleUrl]);

  // Navegación por teclado profesional (↑ / ↓ / Espacio / F)
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) return;
      if (samples.length === 0) return;

      const activeId = focusedId ?? currentSample?.id ?? samples[0].id;
      const idx = samples.findIndex((s) => s.id === activeId);

      if (e.key === "ArrowDown") {
        e.preventDefault();
        const nextIdx = Math.min(samples.length - 1, idx + 1);
        const nextSample = samples[nextIdx];
        setFocusedId(nextSample.id);
        rowVirtualizer.scrollToIndex(nextIdx, { align: "auto" });
        void playSample(nextSample, samples);
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        const prevIdx = Math.max(0, idx <= 0 ? 0 : idx - 1);
        const prevSample = samples[prevIdx];
        setFocusedId(prevSample.id);
        rowVirtualizer.scrollToIndex(prevIdx, { align: "auto" });
        void playSample(prevSample, samples);
      } else if (e.key === " ") {
        e.preventDefault();
        togglePlayPause();
      } else if (e.key === "f" || e.key === "F") {
        e.preventDefault();
        const target = samples[idx];
        if (target) void handleToggleFavorite(target);
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    samples,
    focusedId,
    currentSample,
    rowVirtualizer,
    playSample,
    togglePlayPause,
    handleToggleFavorite,
  ]);

  async function handleFileUpload(files: FileList | null) {
    if (!files || files.length === 0) return;
    setUploading(true);
    setUploadNotice(null);
    setError(null);
    try {
      const res = await uploadPackOrSample(files[0]);
      setDemoMode(false);
      setUploadNotice(
        `Ingestados ${res.uploaded_count} archivos con análisis DSP (${res.skipped_duplicates.length} duplicados omitidos).`
      );
      await loadSamples();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error durante la ingesta del pack");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  return (
    <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
      {/* Cabecera */}
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
            Splice Vault
          </h1>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            Audición instantánea Opus (&lt; 50 ms) • Análisis DSP de BPM/Key • Favoritos en Neon
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {demoMode && (
            <TagBadge tone="accent">
              <Sparkles className="h-3 w-3" />
              Catálogo Demo Sintetizado
            </TagBadge>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept=".zip,.rar,.wav,.flac,.mp3,.aiff,.fxp,.vital,.mid"
            className="hidden"
            onChange={(e) => void handleFileUpload(e.target.files)}
          />
          <Button
            id="splice-upload-btn"
            variant="primary"
            loading={uploading}
            leftIcon={<Upload className="h-3.5 w-3.5" />}
            onClick={() => fileInputRef.current?.click()}
          >
            {uploading ? "Procesando pack..." : "Subir Pack / Audio"}
          </Button>
        </div>
      </header>

      {uploadNotice && (
        <div className="mt-4">
          <AlertBanner tone="success">{uploadNotice}</AlertBanner>
        </div>
      )}

      {error && !demoMode && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200">
          <span>{error}</span>
          <Button
            id="splice-enable-demo-btn"
            variant="oled"
            size="sm"
            leftIcon={<Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" />}
            onClick={() => setDemoMode(true)}
          >
            Cargar Samples Demo Interactivos
          </Button>
        </div>
      )}

      {/* Barra de búsqueda, filtros y leyenda de teclado */}
      <SurfaceCard padding="sm" className="mt-5 space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-[220px] flex-1">
            <SearchInput
              id="splice-search-input"
              value={query}
              onChange={setQuery}
              placeholder="Filtrar por nombre, pack, 808, kick, synth, vital..."
            />
          </div>

          <div className="flex items-center gap-1.5">
            <input
              id="splice-bpm-min"
              type="number"
              min={40}
              max={240}
              value={bpmMin}
              onChange={(e) => setBpmMin(e.target.value)}
              placeholder="BPM mín"
              aria-label="BPM mínimo"
              className="h-[38px] w-24 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-oled)] px-2.5 font-mono text-xs tabular-nums text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
            <span className="text-xs text-[var(--text-muted)]">–</span>
            <input
              id="splice-bpm-max"
              type="number"
              min={40}
              max={240}
              value={bpmMax}
              onChange={(e) => setBpmMax(e.target.value)}
              placeholder="BPM máx"
              aria-label="BPM máximo"
              className="h-[38px] w-24 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-oled)] px-2.5 font-mono text-xs tabular-nums text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>

          <Button
            id="splice-fav-filter-btn"
            variant={favoritesOnly ? "primary" : "secondary"}
            size="md"
            leftIcon={
              <Heart
                className={`h-3.5 w-3.5 ${favoritesOnly ? "fill-current" : "text-amber-400"}`}
              />
            }
            onClick={() => setFavoritesOnly((v) => !v)}
          >
            Favoritos
          </Button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] pt-3">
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

          <div className="hidden items-center gap-3 text-[11px] text-[var(--text-muted)] lg:flex">
            <span className="flex items-center gap-1">
              <KbdShortcut keys="↑" />
              <KbdShortcut keys="↓" />
              Auditar
            </span>
            <span className="flex items-center gap-1">
              <KbdShortcut keys="Espacio" />
              Play/Pause
            </span>
            <span className="flex items-center gap-1">
              <KbdShortcut keys="F" />
              Favorito
            </span>
          </div>
        </div>
      </SurfaceCard>

      {/* Tabla virtualizada de alta densidad */}
      <SurfaceCard padding="none" className="mt-4 overflow-hidden">
        <div className="grid grid-cols-[32px_minmax(0,1fr)_52px_68px] items-center gap-2 border-b border-[var(--border-subtle)] bg-[#14171F] px-3 py-2.5 font-mono text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)] sm:grid-cols-[36px_minmax(0,1fr)_76px_64px_56px_72px] sm:px-4 md:grid-cols-[36px_minmax(0,1fr)_110px_84px_68px_64px_80px]">
          <span />
          <span>Sample / Pack</span>
          <span className="hidden md:inline">Onda</span>
          <span className="hidden sm:inline">BPM</span>
          <span>Key</span>
          <span className="hidden sm:inline">Duración</span>
          <span className="text-right">Acción</span>
        </div>

        {loading ? (
          <div className="space-y-1.5 p-3">
            {Array.from({ length: 7 }).map((_, i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : samples.length === 0 ? (
          <EmptyState
            icon={<FileAudio className="h-5 w-5" />}
            title={favoritesOnly ? "No tienes samples marcados como favoritos" : "Tu bóveda está vacía"}
            description="Sube un archivo .zip, .wav o .vital para procesarlo con FFmpeg, o activa el catálogo demo interactivo para probar el reproductor global."
            action={
              <>
                <Button
                  variant="primary"
                  size="sm"
                  leftIcon={<Upload className="h-3.5 w-3.5" />}
                  onClick={() => fileInputRef.current?.click()}
                >
                  Subir primer pack
                </Button>
                {!demoMode && (
                  <Button
                    variant="secondary"
                    size="sm"
                    leftIcon={<Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" />}
                    onClick={() => setDemoMode(true)}
                  >
                    Probar con samples demo
                  </Button>
                )}
              </>
            }
          />
        ) : (
          <div ref={parentRef} className="h-[460px] overflow-y-auto">
            <div
              style={{
                height: `${rowVirtualizer.getTotalSize()}px`,
                width: "100%",
                position: "relative",
              }}
            >
              {virtualItems.map((virtualRow) => {
                const sample = samples[virtualRow.index];
                const isCurrent = currentSample?.id === sample.id;
                const isFocused = (focusedId ?? currentSample?.id) === sample.id;
                const rowPlaying = isCurrent && isPlaying;

                return (
                  <div
                    key={sample.id}
                    role="row"
                    tabIndex={0}
                    aria-selected={isFocused}
                    onClick={() => handleRowTrigger(sample)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") handleRowTrigger(sample);
                    }}
                    style={{
                      position: "absolute",
                      top: 0,
                      left: 0,
                      width: "100%",
                      height: `${virtualRow.size}px`,
                      transform: `translateY(${virtualRow.start}px)`,
                    }}
                    className={`grid cursor-pointer grid-cols-[32px_minmax(0,1fr)_52px_68px] items-center gap-2 border-b border-[var(--border-subtle)] px-3 text-xs transition-colors duration-100 sm:grid-cols-[36px_minmax(0,1fr)_76px_64px_56px_72px] sm:px-4 md:grid-cols-[36px_minmax(0,1fr)_110px_84px_68px_64px_80px] ${
                      isFocused
                        ? "bg-amber-500/[0.09] shadow-[inset_2px_0_0_#F59E0B]"
                        : "hover:bg-white/[0.03]"
                    }`}
                  >
                    {/* Botón Play de fila */}
                    <div className="flex items-center justify-center">
                      <span
                        className={`flex h-7 w-7 items-center justify-center rounded-md border transition-colors ${
                          isCurrent
                            ? "border-amber-500/40 bg-amber-500/15 text-[var(--accent)]"
                            : "border-[var(--border-subtle)] bg-[var(--bg-oled)] text-[var(--text-secondary)]"
                        }`}
                      >
                        {rowPlaying ? (
                          <Pause className="h-3.5 w-3.5" />
                        ) : (
                          <Play className="h-3.5 w-3.5 translate-x-[1px]" />
                        )}
                      </span>
                    </div>

                    {/* Nombre + Pack + Etiquetas */}
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <p
                          className={`truncate font-medium ${
                            isCurrent ? "text-[var(--accent)]" : "text-[var(--text-primary)]"
                          }`}
                        >
                          {sample.filename}
                        </p>
                        <span className="hidden rounded border border-[var(--border-subtle)] bg-[var(--bg-oled)] px-1.5 py-0.5 font-mono text-[10px] uppercase text-[var(--text-muted)] sm:inline">
                          {sample.format}
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center gap-2 truncate text-[11px] text-[var(--text-muted)]">
                        <span className="truncate">{sample.pack_name || "Individual"}</span>
                        <span className="hidden sm:inline">•</span>
                        <span className="hidden tabular-nums sm:inline">{formatBytes(sample.size_bytes)}</span>
                        {sample.tags?.slice(0, 2).map((tag) => (
                          <span key={tag} className="hidden text-[10px] text-[var(--text-secondary)] lg:inline">
                            #{tag}
                          </span>
                        ))}
                      </div>
                    </div>

                    {/* Onda miniatura */}
                    <MiniWaveformBars hash={sample.sha256_hash} active={isCurrent} />

                    {/* BPM y Key */}
                    <div className="hidden sm:block">
                      <BpmBadge bpm={sample.bpm} />
                    </div>
                    <div>
                      <KeyBadge musicalKey={sample.musical_key} />
                    </div>

                    {/* Duración */}
                    <span className="hidden font-mono text-[11px] tabular-nums text-[var(--text-secondary)] sm:inline">
                      {formatDuration(sample.duration_ms)}
                    </span>

                    {/* Botones rápidos de Favorito y Descarga */}
                    <div
                      className="flex items-center justify-end gap-1"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => void handleToggleFavorite(sample)}
                        aria-label={sample.is_favorite ? "Quitar favorito" : "Marcar favorito"}
                        className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--text-secondary)] transition-colors hover:bg-white/[0.06] hover:text-[var(--text-primary)]"
                      >
                        <Heart
                          className={`h-3.5 w-3.5 ${
                            sample.is_favorite ? "fill-amber-400 text-amber-400" : ""
                          }`}
                        />
                      </button>

                      {sample.drive_file_id ? (
                        <a
                          href={getSampleDownloadUrl(sample.id)}
                          download={sample.filename}
                          title="Descargar WAV original desde Google Drive"
                          aria-label={`Descargar ${sample.filename}`}
                          className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--text-secondary)] transition-colors hover:bg-white/[0.06] hover:text-[var(--accent)]"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </a>
                      ) : sample.b2_preview_url ? (
                        <a
                          href={sample.b2_preview_url}
                          download={sample.filename}
                          title="Descargar audio"
                          aria-label={`Descargar ${sample.filename}`}
                          className="flex h-8 w-8 items-center justify-center rounded-md text-[var(--text-secondary)] transition-colors hover:bg-white/[0.06] hover:text-[var(--accent)]"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </a>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </SurfaceCard>
    </main>
  );
}
