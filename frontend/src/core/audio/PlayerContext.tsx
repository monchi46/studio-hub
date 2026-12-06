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
import WaveSurfer from "wavesurfer.js";
import type { SampleItem } from "../../lib/types";

interface PlayerContextValue {
  currentSample: SampleItem | null;
  queue: SampleItem[];
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  isMuted: boolean;
  setQueue: (items: SampleItem[]) => void;
  playSample: (sample: SampleItem, newQueue?: SampleItem[]) => Promise<void>;
  togglePlayPause: () => void;
  seekTo: (seconds: number) => void;
  playNext: () => void;
  playPrev: () => void;
  setVolume: (vol: number) => void;
  toggleMute: () => void;
  prefetchSampleUrl: (sample: SampleItem) => void;
  updateSampleMeta: (sampleId: string, patch: Partial<SampleItem>) => void;
  bindWaveformContainer: (el: HTMLDivElement | null) => void;
}

const PlayerContext = createContext<PlayerContextValue | null>(null);

export function PlayerProvider({ children }: { children: ReactNode }) {
  const [currentSample, setCurrentSample] = useState<SampleItem | null>(null);
  const [queue, setQueue] = useState<SampleItem[]>([]);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolumeState] = useState(0.85);
  const [isMuted, setIsMuted] = useState(false);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const wsRef = useRef<WaveSurfer | null>(null);

  // Flujo C: Caché en memoria de previews ligeras de Backblaze B2 (< 50 ms)
  const prefetchCacheRef = useRef<Map<string, string>>(new Map());
  const prefetchingRef = useRef<Set<string>>(new Set());

  const bindWaveformContainer = useCallback((el: HTMLDivElement | null) => {
    if (containerRef.current === el) return;
    containerRef.current = el;

    if (wsRef.current) {
      wsRef.current.destroy();
      wsRef.current = null;
    }
    if (!el) return;

    const ws = WaveSurfer.create({
      container: el,
      waveColor: "#333947",
      progressColor: "#F59E0B",
      cursorColor: "#FBBF24",
      cursorWidth: 1,
      barWidth: 2,
      barGap: 2,
      barRadius: 2,
      height: 36,
      normalize: true,
    });

    ws.on("play", () => setIsPlaying(true));
    ws.on("pause", () => setIsPlaying(false));
    ws.on("finish", () => setIsPlaying(false));
    ws.on("timeupdate", (t) => setCurrentTime(t));
    ws.on("ready", (d) => setDuration(d));

    wsRef.current = ws;
  }, []);

  useEffect(() => {
    const cache = prefetchCacheRef.current;
    return () => {
      wsRef.current?.destroy();
      wsRef.current = null;
      for (const url of cache.values()) {
        URL.revokeObjectURL(url);
      }
      cache.clear();
    };
  }, []);

  const prefetchSampleUrl = useCallback((sample: SampleItem) => {
    const url = sample.b2_preview_url;
    if (!url || url.startsWith("blob:")) return;
    if (prefetchCacheRef.current.has(sample.id) || prefetchingRef.current.has(sample.id)) {
      return;
    }
    prefetchingRef.current.add(sample.id);
    fetch(url)
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error("prefetch error"))))
      .then((blob) => {
        prefetchCacheRef.current.set(sample.id, URL.createObjectURL(blob));
      })
      .catch(() => undefined)
      .finally(() => {
        prefetchingRef.current.delete(sample.id);
      });
  }, []);

  const playSample = useCallback(
    async (sample: SampleItem, newQueue?: SampleItem[]) => {
      if (newQueue) setQueue(newQueue);
      setCurrentSample(sample);

      if (!sample.b2_preview_url || !wsRef.current) {
        setIsPlaying(false);
        return;
      }

      const sourceUrl = prefetchCacheRef.current.get(sample.id) ?? sample.b2_preview_url;
      await wsRef.current.load(sourceUrl);
      wsRef.current.setVolume(isMuted ? 0 : volume);
      await wsRef.current.play();
    },
    [isMuted, volume]
  );

  const togglePlayPause = useCallback(() => {
    if (!wsRef.current || !currentSample?.b2_preview_url) return;
    wsRef.current.playPause();
  }, [currentSample]);

  const seekTo = useCallback((seconds: number) => {
    if (!wsRef.current) return;
    const dur = wsRef.current.getDuration();
    if (dur > 0) {
      wsRef.current.seekTo(Math.max(0, Math.min(1, seconds / dur)));
    }
  }, []);

  const playNext = useCallback(() => {
    if (queue.length === 0) return;
    const idx = queue.findIndex((s) => s.id === currentSample?.id);
    const next = queue[Math.min(queue.length - 1, idx + 1)];
    if (next) void playSample(next);
  }, [queue, currentSample, playSample]);

  const playPrev = useCallback(() => {
    if (queue.length === 0) return;
    const idx = queue.findIndex((s) => s.id === currentSample?.id);
    const prev = queue[Math.max(0, idx <= 0 ? 0 : idx - 1)];
    if (prev) void playSample(prev);
  }, [queue, currentSample, playSample]);

  const setVolume = useCallback(
    (vol: number) => {
      const clamped = Math.max(0, Math.min(1, vol));
      setVolumeState(clamped);
      if (clamped > 0 && isMuted) setIsMuted(false);
      wsRef.current?.setVolume(clamped);
    },
    [isMuted]
  );

  const toggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      wsRef.current?.setVolume(next ? 0 : volume);
      return next;
    });
  }, [volume]);

  const updateSampleMeta = useCallback((sampleId: string, patch: Partial<SampleItem>) => {
    setCurrentSample((prev) => (prev && prev.id === sampleId ? { ...prev, ...patch } : prev));
    setQueue((prev) => prev.map((item) => (item.id === sampleId ? { ...item, ...patch } : item)));
  }, []);

  const value = useMemo<PlayerContextValue>(
    () => ({
      currentSample,
      queue,
      isPlaying,
      currentTime,
      duration,
      volume,
      isMuted,
      setQueue,
      playSample,
      togglePlayPause,
      seekTo,
      playNext,
      playPrev,
      setVolume,
      toggleMute,
      prefetchSampleUrl,
      updateSampleMeta,
      bindWaveformContainer,
    }),
    [
      currentSample,
      queue,
      isPlaying,
      currentTime,
      duration,
      volume,
      isMuted,
      playSample,
      togglePlayPause,
      seekTo,
      playNext,
      playPrev,
      setVolume,
      toggleMute,
      prefetchSampleUrl,
      updateSampleMeta,
      bindWaveformContainer,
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
