import {
  Download,
  Heart,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from "lucide-react";
import { getSampleDownloadUrl, toggleSampleFavorite } from "../lib/api";
import { useGlobalPlayer } from "./audio/PlayerContext";
import { BpmBadge, Button, KeyBadge, OledDisplay } from "./ui";

function formatTimecode(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "00:00.0";
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${String(mins).padStart(2, "0")}:${rem.toFixed(1).padStart(4, "0")}`;
}

export function GlobalAudioDock() {
  const {
    currentSample,
    isPlaying,
    currentTime,
    duration,
    volume,
    isMuted,
    togglePlayPause,
    playNext,
    playPrev,
    setVolume,
    toggleMute,
    updateSampleMeta,
    bindWaveformContainer,
  } = useGlobalPlayer();

  async function handleToggleFavorite() {
    if (!currentSample) return;
    const nextFav = !currentSample.is_favorite;
    updateSampleMeta(currentSample.id, { is_favorite: nextFav });
    if (!currentSample.id.startsWith("demo-")) {
      try {
        const res = await toggleSampleFavorite(currentSample.id);
        updateSampleMeta(currentSample.id, { is_favorite: res.is_favorite });
      } catch {
        updateSampleMeta(currentSample.id, { is_favorite: !nextFav });
      }
    }
  }

  return (
    <aside
      aria-label="Reproductor global de estudio"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-[var(--border-subtle)] bg-[#0D0F14] shadow-[0_-8px_24px_rgba(0,0,0,0.65)]"
    >
      <div className="mx-auto flex h-[70px] max-w-7xl items-center justify-between gap-3 px-4 sm:h-[74px] sm:gap-5 sm:px-6">
        {/* 1. Transporte táctil + Info de pista */}
        <div className="flex min-w-0 flex-1 items-center gap-2.5 sm:w-[280px] sm:flex-none">
          <div className="flex items-center gap-1">
            <Button
              id="dock-prev-btn"
              variant="ghost"
              size="icon"
              disabled={!currentSample}
              onClick={playPrev}
              aria-label="Sample anterior"
              className="hidden sm:inline-flex"
            >
              <SkipBack className="h-3.5 w-3.5" />
            </Button>

            <button
              id="dock-play-btn"
              type="button"
              disabled={!currentSample?.b2_preview_url}
              onClick={togglePlayPause}
              aria-label={isPlaying ? "Pausar reproducción" : "Iniciar reproducción"}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-amber-400/60 bg-[var(--accent)] text-[#09090B] shadow-[inset_0_1px_0_rgba(255,255,255,0.4),0_2px_10px_rgba(245,158,11,0.28)] transition-all duration-150 hover:bg-[var(--accent-hover)] active:scale-[0.96] disabled:opacity-35 disabled:pointer-events-none"
            >
              {isPlaying ? (
                <Pause className="h-4 w-4" />
              ) : (
                <Play className="h-4 w-4 translate-x-0.5" />
              )}
            </button>

            <Button
              id="dock-next-btn"
              variant="ghost"
              size="icon"
              disabled={!currentSample}
              onClick={playNext}
              aria-label="Siguiente sample"
              className="hidden sm:inline-flex"
            >
              <SkipForward className="h-3.5 w-3.5" />
            </Button>
          </div>

          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-semibold text-[var(--text-primary)]">
              {currentSample ? currentSample.filename : "Reproductor en espera"}
            </p>
            <p className="truncate text-[11px] text-[var(--text-muted)]">
              {currentSample
                ? `${currentSample.pack_name || "Bóveda Individual"} • ${currentSample.format.toUpperCase()}`
                : "Elige un sample en Splice Vault"}
            </p>
          </div>
        </div>

        {/* 2. Pantalla OLED central con onda wavesurfer.js (visible desde sm: para no aplastar móvil 390px) */}
        <OledDisplay className="hidden min-w-0 flex-1 items-center gap-3 px-3 py-1.5 sm:flex">
          <span className="hidden font-mono text-[11px] tabular-nums text-[var(--accent)] md:inline">
            {formatTimecode(currentTime)}
          </span>
          <div className="relative min-w-0 flex-1">
            <div
              ref={bindWaveformContainer}
              className={currentSample ? "w-full" : "h-0 overflow-hidden"}
            />
            {!currentSample && (
              <div className="pointer-events-none flex h-9 items-center justify-center truncate font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                OLED MONITOR • STANDBY
              </div>
            )}
          </div>
          <span className="hidden font-mono text-[11px] tabular-nums text-[var(--text-muted)] md:inline">
            {formatTimecode(duration)}
          </span>
        </OledDisplay>

        {/* 3. Metadatos musicales, Favorito, Descarga y Volumen */}
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {currentSample && (
            <div className="hidden items-center gap-1.5 lg:flex">
              <BpmBadge bpm={currentSample.bpm} />
              <KeyBadge musicalKey={currentSample.musical_key} />
            </div>
          )}

          <Button
            id="dock-fav-btn"
            variant="ghost"
            size="icon"
            disabled={!currentSample}
            onClick={() => void handleToggleFavorite()}
            aria-label={currentSample?.is_favorite ? "Quitar de favoritos" : "Añadir a favoritos"}
          >
            <Heart
              className={`h-4 w-4 transition-colors ${
                currentSample?.is_favorite
                  ? "fill-amber-400 text-amber-400"
                  : "text-[var(--text-secondary)]"
              }`}
            />
          </Button>

          {(currentSample?.drive_file_id || currentSample?.b2_preview_url) && (
            <a
              href={
                currentSample.drive_file_id
                  ? getSampleDownloadUrl(currentSample.id)
                  : currentSample.b2_preview_url!
              }
              download={currentSample.filename}
              aria-label="Descargar audio"
              className="studio-control inline-flex h-9 w-9 items-center justify-center rounded-lg text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--accent)]"
            >
              <Download className="h-3.5 w-3.5" />
            </a>
          )}

          <div className="hidden items-center gap-1.5 pl-1 md:flex">
            <button
              type="button"
              onClick={toggleMute}
              aria-label={isMuted ? "Activar sonido" : "Silenciar"}
              className="p-1 text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              {isMuted || volume === 0 ? (
                <VolumeX className="h-4 w-4 text-red-400" />
              ) : (
                <Volume2 className="h-4 w-4" />
              )}
            </button>
            <input
              id="dock-volume-slider"
              type="range"
              min={0}
              max={1}
              step={0.02}
              value={isMuted ? 0 : volume}
              aria-label="Volumen maestro"
              onChange={(e) => setVolume(Number(e.target.value))}
              className="h-1 w-20 cursor-pointer accent-[#F59E0B]"
            />
          </div>
        </div>
      </div>
    </aside>
  );
}
