import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { SampleItem } from "../../lib/types";

export interface BeatPlaybackContextMeta {
  projectId?: string;
  projectTitle: string;
  coverUrl?: string | null;
  coverFinish?: string | null;
  collaboratorsInstagram?: string[];
  styleTags?: string[];
  versionNumber?: number;
}

interface PlayerContextValue {
  currentSample: SampleItem | null;
  beatMeta: BeatPlaybackContextMeta | null;
  queue: SampleItem[];
  isPlaying: boolean;
  isBuffering: boolean;
  audioError: string | null;
  currentTime: number;
  duration: number;
  volume: number;
  isMuted: boolean;
  isLooping: boolean;
  playbackRate: number;
  varispeed: boolean;
  setQueue: (items: SampleItem[]) => void;
  playSample: (
    sample: SampleItem,
    newQueue?: SampleItem[],
    meta?: BeatPlaybackContextMeta | null
  ) => Promise<void>;
  togglePlayPause: () => void;
  stopPlayback: () => void;
  seekTo: (seconds: number) => void;
  playNext: () => void;
  playPrev: () => void;
  setVolume: (vol: number) => void;
  toggleMute: () => void;
  setIsLooping: (loop: boolean) => void;
  setPlaybackRate: (rate: number) => void;
  setVarispeed: (enabled: boolean) => void;
  prefetchSampleUrl: (sample: SampleItem) => void;
  updateSampleMeta: (sampleId: string, patch: Partial<SampleItem>) => void;
}

const PlayerContext = createContext<PlayerContextValue | null>(null);

function applyPreservesPitch(audio: HTMLAudioElement, preserve: boolean) {
  const anyAudio = audio as HTMLAudioElement & {
    preservesPitch?: boolean;
    mozPreservesPitch?: boolean;
    webkitPreservesPitch?: boolean;
  };
  if ("preservesPitch" in anyAudio) anyAudio.preservesPitch = preserve;
  if ("mozPreservesPitch" in anyAudio) anyAudio.mozPreservesPitch = preserve;
  if ("webkitPreservesPitch" in anyAudio) anyAudio.webkitPreservesPitch = preserve;
}

export function PlayerProvider({ children }: { children: ReactNode }) {
  const [currentSample, setCurrentSample] = useState<SampleItem | null>(null);
  const [beatMeta, setBeatMeta] = useState<BeatPlaybackContextMeta | null>(null);
  const [queue, setQueue] = useState<SampleItem[]>([]);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolumeState] = useState(0.9);
  const [isMuted, setIsMuted] = useState(false);
  const [isLooping, setIsLoopingState] = useState(false);
  const [playbackRate, setPlaybackRateState] = useState(1.0);
  const [varispeed, setVarispeedState] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const queueRef = useRef<SampleItem[]>([]);
  const currentSampleRef = useRef<SampleItem | null>(null);
  const beatMetaRef = useRef<BeatPlaybackContextMeta | null>(null);

  queueRef.current = queue;
  currentSampleRef.current = currentSample;
  beatMetaRef.current = beatMeta;

  const loadSampleIntoAudio = useCallback(
    async (
      sample: SampleItem,
      opts?: { newQueue?: SampleItem[]; meta?: BeatPlaybackContextMeta | null }
    ) => {
      if (opts?.newQueue) setQueue(opts.newQueue);
      if (opts?.meta !== undefined) setBeatMeta(opts.meta);
      setCurrentSample(sample);
      setAudioError(null);

      const audio = audioRef.current;
      if (!audio || !sample.b2_preview_url) {
        setIsPlaying(false);
        setIsBuffering(false);
        if (!sample.b2_preview_url) {
          setAudioError("El audio aún se está procesando o no tiene vista previa disponible.");
        }
        return;
      }

      setIsBuffering(true);
      setCurrentTime(0);
      setDuration(sample.duration_ms > 0 ? sample.duration_ms / 1000 : 0);

      audio.pause();
      audio.src = sample.b2_preview_url;
      audio.loop = isLooping;
      audio.playbackRate = playbackRate;
      applyPreservesPitch(audio, !varispeed);
      audio.volume = isMuted ? 0 : volume;

      try {
        await audio.play();
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
          return;
        }
        setIsPlaying(false);
        setIsBuffering(false);
        setAudioError("El navegador no pudo reproducir este formato de audio.");
      }
    },
    [isLooping, isMuted, playbackRate, varispeed, volume]
  );

  const playSample = useCallback(
    async (
      sample: SampleItem,
      newQueue?: SampleItem[],
      meta?: BeatPlaybackContextMeta | null
    ) => {
      const resolvedMeta =
        meta !== undefined ? meta : sample.id.startsWith("beat-") ? beatMetaRef.current : null;
      await loadSampleIntoAudio(sample, { newQueue, meta: resolvedMeta });
    },
    [loadSampleIntoAudio]
  );

  const playNext = useCallback(() => {
    const list = queueRef.current.filter((s) => Boolean(s.b2_preview_url));
    if (list.length === 0) return;
    const cur = currentSampleRef.current;
    const idx = list.findIndex((s) => s.id === cur?.id);
    const next = idx === -1 ? list[0] : list[(idx + 1) % list.length];
    if (next) {
      const verTag = next.tags?.find((t) => /^v\d+$/.test(t));
      const nextMeta =
        next.id.startsWith("beat-") && beatMetaRef.current
          ? {
              ...beatMetaRef.current,
              versionNumber: verTag ? Number(verTag.slice(1)) : beatMetaRef.current.versionNumber,
            }
          : undefined;
      void loadSampleIntoAudio(next, nextMeta !== undefined ? { meta: nextMeta } : undefined);
    }
  }, [loadSampleIntoAudio]);

  const playPrev = useCallback(() => {
    const audio = audioRef.current;
    if (audio && audio.currentTime > 3) {
      audio.currentTime = 0;
      setCurrentTime(0);
      return;
    }
    const list = queueRef.current.filter((s) => Boolean(s.b2_preview_url));
    if (list.length === 0) return;
    const cur = currentSampleRef.current;
    const idx = list.findIndex((s) => s.id === cur?.id);
    const prev = idx === -1 ? list[list.length - 1] : list[(idx - 1 + list.length) % list.length];
    if (prev) {
      const verTag = prev.tags?.find((t) => /^v\d+$/.test(t));
      const prevMeta =
        prev.id.startsWith("beat-") && beatMetaRef.current
          ? {
              ...beatMetaRef.current,
              versionNumber: verTag ? Number(verTag.slice(1)) : beatMetaRef.current.versionNumber,
            }
          : undefined;
      void loadSampleIntoAudio(prev, prevMeta !== undefined ? { meta: prevMeta } : undefined);
    }
  }, [loadSampleIntoAudio]);

  useEffect(() => {
    const audio = new Audio();
    audio.preload = "metadata";
    audioRef.current = audio;

    const onPlay = () => {
      setIsPlaying(true);
      setIsBuffering(false);
    };
    const onPlaying = () => {
      setIsPlaying(true);
      setIsBuffering(false);
    };
    const onWaiting = () => setIsBuffering(true);
    const onPause = () => setIsPlaying(false);
    const onTimeUpdate = () => setCurrentTime(audio.currentTime);
    const onLoadedMetadata = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setDuration(audio.duration);
      }
      setIsBuffering(false);
    };
    const onError = () => {
      setIsPlaying(false);
      setIsBuffering(false);
      if (audio.src) {
        setAudioError("No se pudo reproducir el stream de audio.");
      }
    };

    audio.addEventListener("play", onPlay);
    audio.addEventListener("playing", onPlaying);
    audio.addEventListener("waiting", onWaiting);
    audio.addEventListener("pause", onPause);
    audio.addEventListener("timeupdate", onTimeUpdate);
    audio.addEventListener("loadedmetadata", onLoadedMetadata);
    audio.addEventListener("error", onError);

    return () => {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
      audio.removeEventListener("play", onPlay);
      audio.removeEventListener("playing", onPlaying);
      audio.removeEventListener("waiting", onWaiting);
      audio.removeEventListener("pause", onPause);
      audio.removeEventListener("timeupdate", onTimeUpdate);
      audio.removeEventListener("loadedmetadata", onLoadedMetadata);
      audio.removeEventListener("error", onError);
    };
  }, []);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const onEnded = () => {
      setIsPlaying(false);
      if (!audio.loop && currentSampleRef.current?.id.startsWith("beat-")) {
        playNext();
      }
    };
    audio.addEventListener("ended", onEnded);
    return () => audio.removeEventListener("ended", onEnded);
  }, [playNext]);

  const togglePlayPause = useCallback(() => {
    const audio = audioRef.current;
    if (!audio || !currentSampleRef.current?.b2_preview_url) return;
    if (audio.paused) {
      void audio.play().catch(() => undefined);
    } else {
      audio.pause();
    }
  }, []);

  const stopPlayback = useCallback(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    }
    setIsPlaying(false);
    setIsBuffering(false);
    setCurrentSample(null);
    setBeatMeta(null);
    setCurrentTime(0);
    setDuration(0);
  }, []);

  const seekTo = useCallback((seconds: number) => {
    const audio = audioRef.current;
    if (!audio) return;
    const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : duration;
    const target = Math.max(0, dur > 0 ? Math.min(dur, seconds) : seconds);
    audio.currentTime = target;
    setCurrentTime(target);
  }, [duration]);

  const setVolume = useCallback(
    (vol: number) => {
      const clamped = Math.max(0, Math.min(1, vol));
      setVolumeState(clamped);
      if (clamped > 0 && isMuted) setIsMuted(false);
      if (audioRef.current) {
        audioRef.current.volume = clamped;
      }
    },
    [isMuted]
  );

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      if (audioRef.current) {
        audioRef.current.volume = next ? 0 : volume;
      }
      return next;
    });
  }, [volume]);

  const setIsLooping = useCallback((loop: boolean) => {
    setIsLoopingState(loop);
    if (audioRef.current) {
      audioRef.current.loop = loop;
    }
  }, []);

  const setPlaybackRate = useCallback(
    (rate: number) => {
      const clamped = Math.max(0.5, Math.min(1.5, rate));
      setPlaybackRateState(clamped);
      if (audioRef.current) {
        audioRef.current.playbackRate = clamped;
        applyPreservesPitch(audioRef.current, !varispeed);
      }
    },
    [varispeed]
  );

  const setVarispeed = useCallback((enabled: boolean) => {
    setVarispeedState(enabled);
    if (audioRef.current) {
      applyPreservesPitch(audioRef.current, !enabled);
    }
  }, []);

  // Sin fetch() cruzado que dispare errores CORS innecesarios contra B2
  const prefetchSampleUrl = useCallback((_sample: SampleItem) => {
    // HTMLAudioElement con HTTP Range hace streaming instantáneo bajo demanda
  }, []);

  const updateSampleMeta = useCallback((sampleId: string, patch: Partial<SampleItem>) => {
    setCurrentSample((prev) => (prev && prev.id === sampleId ? { ...prev, ...patch } : prev));
    setQueue((prev) => prev.map((item) => (item.id === sampleId ? { ...item, ...patch } : item)));
  }, []);

  // Media Session API para controles en pantalla de bloqueo / auriculares Bluetooth
  useEffect(() => {
    if (!("mediaSession" in navigator) || !currentSample) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: currentSample.filename,
        artist: beatMeta?.projectTitle || currentSample.pack_name || "Studio Hub",
        artwork: beatMeta?.coverUrl ? [{ src: beatMeta.coverUrl, sizes: "800x800", type: "image/webp" }] : [],
      });
      navigator.mediaSession.setActionHandler("play", () => void audioRef.current?.play().catch(() => {}));
      navigator.mediaSession.setActionHandler("pause", () => audioRef.current?.pause());
      navigator.mediaSession.setActionHandler("previoustrack", playPrev);
      navigator.mediaSession.setActionHandler("nexttrack", playNext);
      navigator.mediaSession.setActionHandler("seekto", (details) => {
        if (details.seekTime !== undefined) seekTo(details.seekTime);
      });
    } catch {
      // Ignorar navegadores con soporte parcial de MediaSession
    }
  }, [currentSample, beatMeta, playPrev, playNext, seekTo]);

  const value = useMemo<PlayerContextValue>(
    () => ({
      currentSample,
      beatMeta,
      queue,
      isPlaying,
      isBuffering,
      audioError,
      currentTime,
      duration,
      volume,
      isMuted,
      isLooping,
      playbackRate,
      varispeed,
      setQueue,
      playSample,
      togglePlayPause,
      stopPlayback,
      seekTo,
      playNext,
      playPrev,
      setVolume,
      toggleMute,
      setIsLooping,
      setPlaybackRate,
      setVarispeed,
      prefetchSampleUrl,
      updateSampleMeta,
    }),
    [
      currentSample,
      beatMeta,
      queue,
      isPlaying,
      isBuffering,
      audioError,
      currentTime,
      duration,
      volume,
      isMuted,
      isLooping,
      playbackRate,
      varispeed,
      playSample,
      togglePlayPause,
      stopPlayback,
      seekTo,
      playNext,
      playPrev,
      setVolume,
      toggleMute,
      setIsLooping,
      setPlaybackRate,
      setVarispeed,
      prefetchSampleUrl,
      updateSampleMeta,
    ]
  );

  return <PlayerContext.Provider value={value}>{children}</PlayerContext.Provider>;
}

export function useGlobalPlayer(): PlayerContextValue {
  const ctx = useContext(PlayerContext);
  if (!ctx) {
    throw new Error("useGlobalPlayer debe usarse dentro de <PlayerProvider>");
  }
  return ctx;
}
