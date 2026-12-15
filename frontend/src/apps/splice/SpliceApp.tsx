import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  Check,
  Download,
  FileAudio,
  Heart,
  PackagePlus,
  Pause,
  Play,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
} from "lucide-react";
import { useGlobalPlayer } from "../../core/audio/PlayerContext";
import { getStudioDemoSamples } from "../../core/audio/synthDemoSamples";
import {
  AlertBanner,
  BpmBadge,
  Button,
  CatMascot,
  EmptyState,
  KbdShortcut,
  KeyBadge,
  Modal,
  OledDisplay,
  SearchInput,
  Skeleton,
  SurfaceCard,
  TagBadge,
} from "../../core/ui";
import {
  downloadCustomKitZip,
  fetchSampleFacets,
  fetchSamples,
  fetchSimilarSamples,
  getSampleDownloadUrl,
  toggleSampleFavorite,
  uploadPackOrSample,
} from "../../lib/api";
import type { SampleFacets, SampleItem } from "../../lib/types";

const CATEGORIES = [
  { id: "all", label: "Todos" },
  { id: "one-shot", label: "One-Shots" },
  { id: "loop", label: "Loops" },
  { id: "preset", label: "Presets" },
  { id: "midi", label: "MIDI" },
];

const SORT_OPTIONS = [
  { id: "recent", label: "Recientes" },
  { id: "bpm_asc", label: "BPM ↑" },
  { id: "bpm_desc", label: "BPM ↓" },
  { id: "name", label: "Nombre A-Z" },
  { id: "duration", label: "Duración" },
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
            active ? "bg-[var(--accent)]" : "bg-[var(--bg-surface-hover)]"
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
  const [facets, setFacets] = useState<SampleFacets | null>(null);
  const [demoMode, setDemoMode] = useState(initialDemoMode);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filtros avanzados
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [bpmMin, setBpmMin] = useState("");
  const [bpmMax, setBpmMax] = useState("");
  const [musicalKey, setMusicalKey] = useState("");
  const [selectedTag, setSelectedTag] = useState("");
  const [synthName, setSynthName] = useState("");
  const [sortBy, setSortBy] = useState("recent");

  // Subida de packs
  const [uploading, setUploading] = useState(false);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Kit Builder
  const [kitIds, setKitIds] = useState<string[]>([]);
  const [kitName, setKitName] = useState("StudioHub_Kit");
  const [exportingKit, setExportingKit] = useState(false);

  // Similares (pgvector)
  const [similarTarget, setSimilarTarget] = useState<SampleItem | null>(null);
  const [similarItems, setSimilarItems] = useState<SampleItem[]>([]);
  const [similarLoading, setSimilarLoading] = useState(false);

  // Fila enfocada por teclado/clic
  const [focusedId, setFocusedId] = useState<string | null>(null);

  const loadFacets = useCallback(async () => {
    if (demoMode) {
      const demo = getStudioDemoSamples();
      const keys = Array.from(
        new Set(demo.map((d) => d.musical_key).filter((k): k is string => Boolean(k)))
      ).sort();
      const tagMap = new Map<string, number>();
      demo.forEach((d) => d.tags.forEach((t) => tagMap.set(t, (tagMap.get(t) ?? 0) + 1)));
      const tags = Array.from(tagMap.entries())
        .map(([tag, count]) => ({ tag, count }))
        .sort((a, b) => b.count - a.count);
      setFacets({
        keys,
        tags,
        synths: [{ synth: "Vital", count: 1 }],
        bpm_min: 90,
        bpm_max: 140,
        total_count: demo.length,
      });
      return;
    }

    try {
      const data = await fetchSampleFacets();
      setFacets(data);
    } catch {
      // Facets son opcionales; si fallan no bloquean la tabla
    }
  }, [demoMode]);

  useEffect(() => {
    void loadFacets();
  }, [loadFacets]);

  const loadSamples = useCallback(async () => {
    if (demoMode) {
      let list = [...getStudioDemoSamples()];
      if (query.trim()) {
        const tokens = query.trim().toLowerCase().split(/\s+/);
        list = list.filter((s) => {
          const hay = `${s.filename} ${s.pack_name || ""} ${s.tags.join(" ")}`.toLowerCase();
          return tokens.every((tok) => hay.includes(tok));
        });
      }
      if (category !== "all") list = list.filter((s) => s.category === category);
      if (favoritesOnly) list = list.filter((s) => s.is_favorite);
      if (bpmMin) list = list.filter((s) => (s.bpm ?? 0) >= Number(bpmMin));
      if (bpmMax) list = list.filter((s) => (s.bpm ?? 999) <= Number(bpmMax));
      if (musicalKey) {
        list = list.filter((s) => (s.musical_key || "").toLowerCase() === musicalKey.toLowerCase());
      }
      if (selectedTag) {
        list = list.filter((s) => s.tags.some((t) => t.toLowerCase() === selectedTag.toLowerCase()));
      }
      if (synthName) {
        list = list.filter((s) => (s.synth_name || "").toLowerCase() === synthName.toLowerCase());
      }
      if (sortBy === "bpm_asc") list.sort((a, b) => (a.bpm ?? 999) - (b.bpm ?? 999));
      else if (sortBy === "bpm_desc") list.sort((a, b) => (b.bpm ?? 0) - (a.bpm ?? 0));
      else if (sortBy === "name") list.sort((a, b) => a.filename.localeCompare(b.filename));
      else if (sortBy === "duration") list.sort((a, b) => b.duration_ms - a.duration_ms);

      setSamples(list);
      setQueue(list);
      setLoading(false);
      setError(null);
      if (list.length > 0) setFocusedId((prev) => prev ?? list[0].id);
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
        musicalKey: musicalKey || undefined,
        tag: selectedTag || undefined,
        synthName: synthName || undefined,
        sort: sortBy,
      });
      setSamples(res.items);
      setQueue(res.items);
      if (res.items.length > 0) {
        setFocusedId((prev) => prev ?? res.items[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo conectar con Neon PostgreSQL");
    } finally {
      setLoading(false);
    }
  }, [
    demoMode,
    query,
    category,
    favoritesOnly,
    bpmMin,
    bpmMax,
    musicalKey,
    selectedTag,
    synthName,
    sortBy,
    setQueue,
  ]);

  useEffect(() => {
    const delay = query.trim() || bpmMin || bpmMax ? 260 : 40;
    const timer = setTimeout(() => {
      void loadSamples();
    }, delay);
    return () => clearTimeout(timer);
  }, [loadSamples, query, bpmMin, bpmMax]);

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

  const toggleKitItem = useCallback((sampleId: string) => {
    setKitIds((prev) =>
      prev.includes(sampleId) ? prev.filter((id) => id !== sampleId) : [...prev, sampleId]
    );
  }, []);

  async function handleExportKit() {
    if (kitIds.length === 0) return;
    if (demoMode) {
      setUploadNotice(
        `Kit "${kitName}" (${kitIds.length} samples) listo. Inicia sesión con tu cuenta real para descargar los WAV originales en .zip desde Google Drive.`
      );
      return;
    }

    setExportingKit(true);
    setError(null);
    try {
      const blob = await downloadCustomKitZip(kitName || "StudioHub_Kit", kitIds);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${(kitName || "StudioHub_Kit").replace(/\s+/g, "_")}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setUploadNotice(`Kit "${kitName}" descargado con ${kitIds.length} archivos.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo exportar el kit .zip");
    } finally {
      setExportingKit(false);
    }
  }

  async function handleFindSimilar(sample: SampleItem) {
    setSimilarTarget(sample);
    setSimilarLoading(true);
    setSimilarItems([]);

    if (demoMode || sample.id.startsWith("demo-")) {
      const all = getStudioDemoSamples().filter((s) => s.id !== sample.id);
      const scored = all
        .map((s) => ({
          ...s,
          similarity: s.category === sample.category ? 0.92 : 0.74,
        }))
        .sort((a, b) => (b.similarity ?? 0) - (a.similarity ?? 0));
      setSimilarItems(scored.slice(0, 6));
      setSimilarLoading(false);
      return;
    }

    try {
      const res = await fetchSimilarSamples(sample.id, 12);
      setSimilarItems(res.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudieron buscar samples similares");
      setSimilarTarget(null);
    } finally {
      setSimilarLoading(false);
    }
  }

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
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT")) {
        return;
      }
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
        `Ingestados ${res.uploaded_count} archivos con análisis DSP + embedding (${res.skipped_duplicates.length} duplicados omitidos).`
      );
      await Promise.all([loadSamples(), loadFacets()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error durante la ingesta del pack");
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  return (
    <main className={`yt-enter mx-auto max-w-6xl px-4 pt-4 sm:px-6 ${kitIds.length > 0 ? "pb-72 sm:pb-10" : "pb-10"}`}>
      {/* Cabecera */}
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <CatMascot variant={uploading ? "loading" : "vinilo"} size={64} />
          <div>
            <div className="yt-eyebrow">Librería de sonidos · DSP</div>
            <h1 className="yt-h1 mt-1">Splice Vault</h1>
            <p className="yt-sub mt-1">
              Samples, loops y presets con detección automática de BPM y tonalidad.
            </p>
          </div>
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
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[12px] border border-[var(--accent)]/30 bg-[var(--accent)]/10 px-3.5 py-2.5 text-xs text-[var(--accent)]">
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

      {/* Barra de búsqueda, filtros avanzados y leyenda de teclado */}
      <SurfaceCard padding="sm" className="mt-5 space-y-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="min-w-[220px] flex-1">
            <SearchInput
              id="splice-search-input"
              value={query}
              onChange={setQuery}
              placeholder="Buscar por nombre, pack, tag (ej: dark 808)..."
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
              inputMode="numeric"
              enterKeyHint="next"
              aria-label="BPM mínimo"
              className="h-[38px] w-20 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-oled)] px-2 font-mono text-xs tabular-nums text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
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
              inputMode="numeric"
              enterKeyHint="done"
              aria-label="BPM máximo"
              className="h-[38px] w-20 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-oled)] px-2 font-mono text-xs tabular-nums text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>

          {/* Selector de Tonalidad */}
          <select
            id="splice-key-select"
            aria-label="Filtrar por tonalidad"
            value={musicalKey}
            onChange={(e) => setMusicalKey(e.target.value)}
            className="h-[38px] rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-oled)] px-2.5 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
          >
            <option value="">Key: Todas</option>
            {(facets?.keys ?? []).map((k) => (
              <option key={k} value={k}>
                {k}
              </option>
            ))}
          </select>

          {/* Orden */}
          <select
            id="splice-sort-select"
            aria-label="Ordenar samples"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            className="h-[38px] rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-oled)] px-2.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
          >
            {SORT_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>

          <Button
            id="splice-fav-filter-btn"
            variant={favoritesOnly ? "primary" : "secondary"}
            size="md"
            leftIcon={
              <Heart
                className={`h-3.5 w-3.5 ${favoritesOnly ? "fill-current" : "text-[var(--accent)]"}`}
              />
            }
            onClick={() => setFavoritesOnly((v) => !v)}
          >
            Favoritos
          </Button>
        </div>

        {/* Categorías + Subfiltro de Sintetizadores (para Presets) + Teclado */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-subtle)] pt-3">
          <div className="flex flex-wrap items-center gap-2">
            <OledDisplay className="flex max-w-full items-center gap-1 overflow-x-auto overscroll-x-contain p-1">
              {CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    setCategory(cat.id);
                    if (cat.id !== "preset" && cat.id !== "all") setSynthName("");
                  }}
                  className={`h-11 rounded-full px-2.5 text-xs font-medium whitespace-nowrap transition-colors md:h-7 ${
                    category === cat.id
                      ? "studio-control text-[var(--text-primary)]"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  {cat.label}
                </button>
              ))}
            </OledDisplay>

            {(category === "preset" || synthName) && (facets?.synths.length ?? 0) > 0 && (
              <select
                aria-label="Filtrar por sintetizador"
                value={synthName}
                onChange={(e) => setSynthName(e.target.value)}
                className="h-9 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-oled)] px-2.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              >
                <option value="">Sinte: Todos</option>
                {facets?.synths.map((s) => (
                  <option key={s.synth} value={s.synth}>
                    {s.synth} ({s.count})
                  </option>
                ))}
              </select>
            )}
          </div>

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

        {/* Chips de Tags populares */}
        {(facets?.tags.length ?? 0) > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--border-subtle)] pt-2.5">
            <span className="mr-1 font-mono text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
              Tags:
            </span>
            {facets?.tags.slice(0, 14).map((item) => {
              const active = selectedTag === item.tag;
              return (
                <button
                  key={item.tag}
                  type="button"
                  onClick={() => setSelectedTag(active ? "" : item.tag)}
                  className={`inline-flex min-h-[44px] items-center rounded-full border px-2.5 py-0.5 font-mono text-[11px] transition-colors md:min-h-0 md:px-2 ${
                    active
                      ? "border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--accent)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-oled)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  #{item.tag}
                </button>
              );
            })}
          </div>
        )}
      </SurfaceCard>

      {/* Tabla virtualizada de alta densidad */}
      <SurfaceCard padding="none" className="mt-4 overflow-hidden">
        <div className="grid grid-cols-[36px_minmax(0,1fr)_118px] items-center gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2.5 font-mono text-[10px] font-medium uppercase tracking-wider text-[var(--text-muted)] sm:grid-cols-[36px_minmax(0,1fr)_76px_64px_56px_116px] sm:px-4 md:grid-cols-[36px_minmax(0,1fr)_110px_84px_68px_64px_124px]">
          <span />
          <span>Sample / Pack</span>
          <span className="hidden md:inline">Onda</span>
          <span className="hidden sm:inline">BPM</span>
          <span className="hidden sm:inline">Key</span>
          <span className="hidden sm:inline">Duración</span>
          <span className="text-right">Acciones</span>
        </div>

        {loading ? (
          <div className="space-y-2 p-3">
            <div className="flex flex-col items-center justify-center gap-1.5 py-3">
              <CatMascot variant="loading" size={68} interactive={false} />
              <span className="font-mono text-xs text-[var(--label-2)]">Cargando librería…</span>
            </div>
            {Array.from({ length: 5 }).map((_, i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : samples.length === 0 ? (
          <EmptyState
            icon={<FileAudio className="h-5 w-5" />}
            title={favoritesOnly ? "No tienes samples marcados como favoritos" : "Sin resultados"}
            description="Sube un archivo .zip, .wav o .vital para procesarlo con FFmpeg, o ajusta los filtros activos."
            action={
              <>
                <Button
                  variant="primary"
                  size="sm"
                  leftIcon={<Upload className="h-3.5 w-3.5" />}
                  onClick={() => fileInputRef.current?.click()}
                >
                  Subir pack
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
          <div ref={parentRef} className="h-[min(460px,62dvh)] overflow-y-auto overscroll-contain md:h-[460px]">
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
                const inKit = kitIds.includes(sample.id);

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
                    className={`grid cursor-pointer grid-cols-[36px_minmax(0,1fr)_118px] items-center gap-2 border-b border-[var(--border-subtle)] px-3 text-xs transition-colors duration-100 sm:grid-cols-[36px_minmax(0,1fr)_76px_64px_56px_116px] sm:px-4 md:grid-cols-[36px_minmax(0,1fr)_110px_84px_68px_64px_124px] ${
                      isFocused
                        ? "bg-[var(--accent)]/[0.09] shadow-[inset_2px_0_0_#f5c518]"
                        : "hover:bg-[var(--bg-surface-hover)]"
                    }`}
                  >
                    {/* Botón Play de fila */}
                    <div className="flex items-center justify-center">
                      <span
                        className={`flex h-11 w-11 items-center justify-center rounded-full border transition-colors sm:h-7 sm:w-7 ${
                          isCurrent
                            ? "border-[var(--accent)]/40 bg-[var(--accent)]/15 text-[var(--accent)]"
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
                          {sample.synth_name || sample.format}
                        </span>
                      </div>
                      <div className="mt-0.5 flex items-center gap-2 truncate text-[11px] text-[var(--text-muted)]">
                        <span className="truncate">{sample.pack_name || "Individual"}</span>
                        <span className="shrink-0 tabular-nums sm:hidden">
                          {sample.bpm ? `${sample.bpm} BPM` : ""}
                          {sample.bpm && sample.musical_key ? " · " : ""}
                          {sample.musical_key || ""}
                        </span>
                        <span className="hidden sm:inline">•</span>
                        <span className="hidden tabular-nums sm:inline">{formatBytes(sample.size_bytes)}</span>
                        {sample.lufs !== null && sample.lufs !== undefined && (
                          <span className="hidden font-mono text-[10px] text-[var(--text-secondary)] lg:inline">
                            {sample.lufs} LUFS
                          </span>
                        )}
                        {sample.tags?.slice(0, 2).map((tag) => (
                          <span key={tag} className="hidden text-[10px] text-[var(--text-secondary)] xl:inline">
                            #{tag}
                          </span>
                        ))}
                      </div>
                    </div>

                    {/* Onda miniatura */}
                    <MiniWaveformBars hash={sample.sha256_hash} active={isCurrent} />

                    {/* BPM y Key (en móvil van en el subtítulo de la fila) */}
                    <div className="hidden sm:block">
                      <BpmBadge bpm={sample.bpm} />
                    </div>
                    <div className="hidden sm:block">
                      <KeyBadge musicalKey={sample.musical_key} />
                    </div>

                    {/* Duración */}
                    <span className="hidden font-mono text-[11px] tabular-nums text-[var(--text-secondary)] sm:inline">
                      {formatDuration(sample.duration_ms)}
                    </span>

                    {/* Botones rápidos: Kit, Similares, Favorito, Descarga */}
                    <div
                      className="flex items-center justify-end gap-0.5"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => toggleKitItem(sample.id)}
                        title={inKit ? "Quitar del Kit Builder" : "Añadir al Kit Builder"}
                        aria-label={inKit ? "Quitar del kit" : "Añadir al kit"}
                        className={`flex h-11 w-7 items-center justify-center rounded-full transition-colors sm:h-7 ${
                          inKit
                            ? "bg-[var(--accent)]/20 text-[var(--accent)]"
                            : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        {inKit ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                      </button>

                      {(sample.has_embedding || demoMode) && (
                        <button
                          type="button"
                          onClick={() => void handleFindSimilar(sample)}
                          title="Buscar samples similares (pgvector)"
                          aria-label={`Buscar similares a ${sample.filename}`}
                          className="flex h-11 w-7 items-center justify-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--accent)] sm:h-7"
                        >
                          <Wand2 className="h-3.5 w-3.5" />
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => void handleToggleFavorite(sample)}
                        aria-label={sample.is_favorite ? "Quitar favorito" : "Marcar favorito"}
                        className="flex h-11 w-7 items-center justify-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] sm:h-7"
                      >
                        <Heart
                          className={`h-3.5 w-3.5 ${
                            sample.is_favorite ? "fill-[var(--accent)] text-[var(--accent)]" : ""
                          }`}
                        />
                      </button>

                      {sample.drive_file_id ? (
                        <a
                          href={getSampleDownloadUrl(sample.id)}
                          download={sample.filename}
                          title="Descargar WAV original desde Google Drive"
                          aria-label={`Descargar ${sample.filename}`}
                          className="flex h-11 w-7 items-center justify-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--accent)] sm:h-7"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </a>
                      ) : sample.b2_preview_url ? (
                        <a
                          href={sample.b2_preview_url}
                          download={sample.filename}
                          title="Descargar audio"
                          aria-label={`Descargar ${sample.filename}`}
                          className="flex h-11 w-7 items-center justify-center rounded-full text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--accent)] sm:h-7"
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

      {/* Barra flotante del Kit Builder */}
      {kitIds.length > 0 && (
        <div className="fixed bottom-[calc(6rem+env(safe-area-inset-bottom,0px))] left-1/2 z-30 max-h-[calc(100dvh-10rem)] w-[calc(100%-2rem)] max-w-2xl -translate-x-1/2 overflow-y-auto overscroll-contain">
          <SurfaceCard
            padding="sm"
            className="flex flex-wrap items-center justify-between gap-3 border-[var(--accent)]/40 bg-[var(--bg-elevated)]/95 backdrop-blur"
          >
            <div className="flex items-center gap-2.5">
              <span className="oled-well flex h-8 w-8 items-center justify-center rounded-full text-[var(--accent)]">
                <PackagePlus className="h-4 w-4" />
              </span>
              <div>
                <p className="text-xs font-semibold text-[var(--text-primary)]">
                  Kit Builder ({kitIds.length} {kitIds.length === 1 ? "archivo" : "archivos"})
                </p>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Empaqueta originales desde Google Drive en un .ZIP
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={kitName}
                onChange={(e) => setKitName(e.target.value)}
                placeholder="Nombre del kit"
                aria-label="Nombre del kit"
                className="h-8 w-36 min-w-0 flex-1 rounded-[12px] border border-[var(--border-subtle)] bg-[var(--bg-oled)] px-2.5 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none sm:flex-none"
              />
              <Button
                variant="secondary"
                size="sm"
                leftIcon={<Trash2 className="h-3.5 w-3.5" />}
                onClick={() => setKitIds([])}
              >
                Limpiar
              </Button>
              <Button
                id="kit-export-zip-btn"
                variant="primary"
                size="sm"
                loading={exportingKit}
                leftIcon={<Download className="h-3.5 w-3.5" />}
                onClick={() => void handleExportKit()}
              >
                Exportar .ZIP
              </Button>
            </div>
          </SurfaceCard>
        </div>
      )}

      {/* Modal de Samples Similares (pgvector) */}
      <Modal
        open={Boolean(similarTarget)}
        onClose={() => setSimilarTarget(null)}
        title="Samples Similares"
        subtitle={similarTarget ? `Similitud espectral 128D respecto a ${similarTarget.filename}` : ""}
        maxWidthClass="max-w-xl"
      >
        {similarLoading ? (
          <div className="space-y-2">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-11 w-full" />
            ))}
          </div>
        ) : similarItems.length === 0 ? (
          <p className="py-4 text-center text-xs text-[var(--text-secondary)]">
            No hay otros samples con embedding compatible para comparar todavía.
          </p>
        ) : (
          <div className="max-h-80 space-y-1.5 overflow-y-auto overscroll-contain pr-1">
            {similarItems.map((item) => {
              const active = currentSample?.id === item.id;
              const pct = item.similarity !== undefined ? Math.round(item.similarity * 100) : null;
              const inKit = kitIds.includes(item.id);
              return (
                <div
                  key={item.id}
                  onClick={() => handleRowTrigger(item)}
                  className="oled-well flex cursor-pointer items-center justify-between gap-3 rounded-[16px] px-3 py-2 transition-colors hover:border-[var(--border-strong)]"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[var(--accent)]">
                      {active && isPlaying ? (
                        <Pause className="h-3.5 w-3.5" />
                      ) : (
                        <Play className="h-3.5 w-3.5 translate-x-[1px]" />
                      )}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium text-[var(--text-primary)]">
                        {item.filename}
                      </p>
                      <p className="truncate text-[11px] text-[var(--text-muted)]">
                        {item.pack_name || "Individual"}
                        {item.bpm ? ` • ${item.bpm} BPM` : ""}
                        {item.musical_key ? ` • ${item.musical_key}` : ""}
                      </p>
                    </div>
                  </div>

                  <div
                    className="flex shrink-0 items-center gap-2"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {pct !== null && (
                      <span className="rounded bg-[var(--accent)]/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--accent)]">
                        {pct}%
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => toggleKitItem(item.id)}
                      title={inKit ? "Quitar del Kit" : "Añadir al Kit"}
                      className={`flex h-11 w-11 items-center justify-center rounded-full transition-colors md:h-7 md:w-7 ${
                        inKit
                          ? "bg-[var(--accent)]/20 text-[var(--accent)]"
                          : "text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {inKit ? <Check className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Modal>
    </main>
  );
}
