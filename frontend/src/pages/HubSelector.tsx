import { useEffect, useState, type CSSProperties } from "react";
import { useNavigate } from "react-router-dom";
import {
  ArrowRight,
  Camera,
  Clapperboard,
  Disc,
  Download,
  Film,
  FolderSync,
  Headphones,
  Music2,
  Radar,
} from "lucide-react";
import { useDevView } from "../core/DevViewContext";
import { useIsMobile } from "../core/useIsMobile";
import { Button, CatMascot, type MascotVariant } from "../core/ui";
import type { User } from "../lib/types";
import { SpedupExtensionCard } from "./SpedupExtensionCard";

interface HubSelectorProps {
  isAdmin?: boolean;
  hiddenApps?: string[];
  user?: User | null;
}

interface LauncherModule {
  id: string;
  title: string;
  shortTitle: string;
  devTitle: string;
  badge: string;
  badgeTone?: "white" | "ok" | "neutral";
  description: string;
  devDescription: string;
  to: string;
  icon: typeof Music2;
  mascot: MascotVariant;
  vizType: "bars" | "explorer";
  vizCap: string;
  bars?: Array<{ h0: string; h1: string; hi?: boolean }>;
  explorerLines?: Array<{ left: string; right: string }>;
}

const LAUNCHER_MODULES: LauncherModule[] = [
  {
    id: "beats",
    title: "Mis Beats",
    shortTitle: "Beats",
    devTitle: "Beats & Masters",
    badge: "Proyectos",
    badgeTone: "white",
    description:
      "Maquetas con versiones v1/v2, onda interactiva, notas en el minuto exacto y enlaces privados.",
    devDescription:
      "Versionado de maquetas, picos de onda, notas con marca de tiempo, portadas WebP y enlaces /s/.",
    to: "/beats",
    icon: Disc,
    mascot: "cascos",
    vizType: "bars",
    vizCap: "Versiones · Enlaces /s/",
    bars: [
      { h0: "42%", h1: "76%" },
      { h0: "60%", h1: "96%", hi: true },
      { h0: "48%", h1: "68%" },
      { h0: "74%", h1: "100%", hi: true },
      { h0: "54%", h1: "84%" },
      { h0: "38%", h1: "62%" },
      { h0: "66%", h1: "92%", hi: true },
      { h0: "46%", h1: "74%" },
    ],
  },
  {
    id: "radar",
    title: "Radar de Packs",
    shortTitle: "Radar",
    devTitle: "Radar de Packs",
    badge: "11 fuentes",
    badgeTone: "ok",
    description:
      "Drumkits, presets de Serum/Vital y packs actualizados cada 6 h con búsqueda exacta y descarga directa.",
    devDescription:
      "Catálogo limpio vía GitHub Actions desde r/Drumkits, r/SerumPresets, Kits4Beats y AudioTools.",
    to: "/splice/radar",
    icon: Radar,
    mascot: "mosca",
    vizType: "bars",
    vizCap: "Búsqueda exacta · Directo",
    bars: [
      { h0: "34%", h1: "60%" },
      { h0: "52%", h1: "86%" },
      { h0: "70%", h1: "98%", hi: true },
      { h0: "56%", h1: "80%" },
      { h0: "40%", h1: "66%" },
      { h0: "64%", h1: "92%", hi: true },
      { h0: "44%", h1: "72%" },
      { h0: "52%", h1: "82%" },
    ],
  },
  {
    id: "splice",
    title: "Librería de Sonidos",
    shortTitle: "Sonidos",
    devTitle: "Splice Vault",
    badge: "DSP · BPM/Key",
    badgeTone: "neutral",
    description:
      "Sube tus packs en ZIP o RAR. Detectamos BPM y tonalidad automáticamente para encontrar cualquier sonido.",
    devDescription:
      "Ingesta segura ZIP/RAR con análisis DSP de BPM/Key, previews en B2 y originales WAV en Drive.",
    to: "/splice",
    icon: Music2,
    mascot: "vinilo",
    vizType: "explorer",
    vizCap: "WAV · Previews",
    explorerLines: [
      { left: "Analog_Tape_Kick_04.wav", right: "132 · Fm" },
      { left: "UKG_Reese_Sub_Loop.wav", right: "134 · Am" },
    ],
  },
  {
    id: "visuals",
    title: "Visuales 9:16",
    shortTitle: "Visuales",
    devTitle: "Visuals 9:16 IG",
    badge: "Local · 60 FPS",
    badgeTone: "neutral",
    description:
      "Vídeos verticales 1080×1920 para Reels o Stories con tu portada y la onda real de tu beat.",
    devDescription:
      "Exportador 1080×1920 a 60 FPS en el navegador con Web Audio API, WebCodecs / FFmpeg.wasm.",
    to: "/visuals",
    icon: Film,
    mascot: "ovillo",
    vizType: "bars",
    vizCap: "1080×1920 · H.264",
    bars: [
      { h0: "48%", h1: "80%" },
      { h0: "76%", h1: "100%", hi: true },
      { h0: "62%", h1: "88%" },
      { h0: "42%", h1: "66%" },
      { h0: "68%", h1: "94%", hi: true },
      { h0: "50%", h1: "74%" },
      { h0: "58%", h1: "86%" },
    ],
  },
  {
    id: "editor",
    title: "Editor de Vídeos",
    shortTitle: "Editor",
    devTitle: "Editor CapCut",
    badge: "Local · MP4",
    badgeTone: "white",
    description:
      "Recorta clips, añade fotos, pon reversa, monta tu beat encima y exporta MP4 vertical con sonido.",
    devDescription:
      "Línea de tiempo multipista, cursor centrado en móvil, reversa local, IndexedDB y exportación H.264 + AAC.",
    to: "/editor",
    icon: Clapperboard,
    mascot: "picaro",
    vizType: "bars",
    vizCap: "9:16 · Reversa · Audio AAC",
    bars: [
      { h0: "40%", h1: "72%" },
      { h0: "68%", h1: "96%", hi: true },
      { h0: "54%", h1: "82%" },
      { h0: "72%", h1: "100%", hi: true },
      { h0: "46%", h1: "70%" },
      { h0: "62%", h1: "90%", hi: true },
      { h0: "50%", h1: "78%" },
    ],
  },
  {
    id: "digicam",
    title: "Digicam",
    shortTitle: "Digicam",
    devTitle: "Digicam",
    badge: "Foto · Vídeo",
    badgeTone: "white",
    description:
      "Looks de cámara digital de los 2000 para tus fotos y vídeos, con fecha y stickers tuyos.",
    devDescription:
      "Shaders WebGL en el navegador, stickers en IndexedDB y exportación limpia sin marca de agua.",
    to: "/digicam",
    icon: Camera,
    mascot: "picaro",
    vizType: "bars",
    vizCap: "CCD · VHS · Fecha",
    bars: [
      { h0: "46%", h1: "78%" },
      { h0: "68%", h1: "96%", hi: true },
      { h0: "54%", h1: "84%" },
      { h0: "74%", h1: "100%", hi: true },
      { h0: "50%", h1: "76%" },
      { h0: "64%", h1: "92%", hi: true },
      { h0: "56%", h1: "82%" },
    ],
  },
  {
    id: "songpop",
    title: "Songless",
    shortTitle: "Songless",
    devTitle: "Songless (Spotify)",
    badge: "Spotify · Diario",
    badgeTone: "ok",
    description:
      "Adivina el tema desde 1 segundo con categorías, Reto Diario y tus propias playlists de Spotify.",
    devDescription:
      "Heardle/SongPop 1s-16s con parser público de playlists de Spotify, previews Deezer y ranking diario.",
    to: "/songpop",
    icon: Headphones,
    mascot: "cascos",
    vizType: "bars",
    vizCap: "1s → 16s · Playlists Spotify",
    bars: [
      { h0: "32%", h1: "64%" },
      { h0: "54%", h1: "88%", hi: true },
      { h0: "72%", h1: "100%", hi: true },
      { h0: "44%", h1: "76%" },
      { h0: "62%", h1: "94%", hi: true },
      { h0: "48%", h1: "80%" },
      { h0: "68%", h1: "96%", hi: true },
    ],
  },
  {
    id: "rekordbox",
    title: "YT to MP3",
    shortTitle: "YT to MP3",
    devTitle: "YT to MP3 (Escritorio)",
    badge: "Windows",
    badgeTone: "ok",
    description:
      "App de escritorio para Spotify, SoundCloud y YouTube en 320 real + análisis RGB y exportación a USB Pioneer.",
    devDescription:
      "Instalador Wizard .exe con yt-dlp, FFmpeg, Deno, modo 320 real y puente RBXport.",
    to: "/yt-to-mp3",
    icon: Download,
    mascot: "vueltas",
    vizType: "bars",
    vizCap: "20 kHz · FLAC / 320 · USB",
    bars: [
      { h0: "58%", h1: "86%" },
      { h0: "64%", h1: "92%" },
      { h0: "70%", h1: "96%", hi: true },
      { h0: "62%", h1: "90%" },
      { h0: "68%", h1: "95%", hi: true },
      { h0: "60%", h1: "88%" },
      { h0: "66%", h1: "92%", hi: true },
      { h0: "56%", h1: "84%" },
    ],
  },
  {
    id: "monchisync",
    title: "MonchiSync",
    shortTitle: "MonchiSync",
    devTitle: "MonchiSync (FL Studio)",
    badge: "Windows · FL",
    badgeTone: "ok",
    description:
      "Vigilante en la bandeja de Windows: exporta un beat en FL Studio y súbelo a Mis Beats al instante.",
    devDescription:
      "Watchdog recursivo, pre-despertar de Render, agrupación WAV+MP3 y subida v1/v2 en un clic.",
    to: "/monchi-sync",
    icon: FolderSync,
    mascot: "feliz_caotico",
    vizType: "bars",
    vizCap: "FL Studio → Mis Beats",
    bars: [
      { h0: "42%", h1: "78%" },
      { h0: "72%", h1: "98%", hi: true },
      { h0: "56%", h1: "84%" },
      { h0: "66%", h1: "94%", hi: true },
      { h0: "48%", h1: "76%" },
      { h0: "70%", h1: "96%", hi: true },
      { h0: "54%", h1: "82%" },
    ],
  },
];

function formatMadridClock(now: Date): string {
  const parts = new Intl.DateTimeFormat("es-ES", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Europe/Madrid",
  }).formatToParts(now);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("day")}/${get("month")} · ${get("hour")}:${get("minute")}`;
}

export function HubSelector({
  isAdmin = false,
  hiddenApps = [],
  user = null,
}: HubSelectorProps) {
  const { isDevView } = useDevView();
  const isMobile = useIsMobile();
  const navigate = useNavigate();

  const showAllInUi = isAdmin && isDevView;
  const hiddenSet = new Set(hiddenApps);
  // En móvil YT to MP3 y MonchiSync no aparecen: son apps de escritorio (Windows).
  const items = LAUNCHER_MODULES.filter(
    (m) =>
      (showAllInUi || !hiddenSet.has(m.id)) &&
      (!isMobile || (m.id !== "rekordbox" && m.id !== "monchisync"))
  );

  const [selected, setSelected] = useState(0);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    setSelected((prev) => Math.min(prev, Math.max(items.length - 1, 0)));
  }, [items.length]);

  // Navegación global por teclado (←/→ cambia de botón, Enter abre)
  useEffect(() => {
    // En móvil no hay hover ni tarjeta de detalle: tocar abre directo.
    if (isMobile || items.length === 0) return;
    function onKeyDown(e: KeyboardEvent) {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        setSelected((prev) => (prev - 1 + items.length) % items.length);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        setSelected((prev) => (prev + 1) % items.length);
      } else if (e.key === "Enter") {
        const cur = items[selected];
        if (cur) {
          e.preventDefault();
          navigate(cur.to);
        }
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [items, selected, navigate, isMobile]);

  const active = items[selected] ?? items[0];
  if (!active) return null;

  const pillClass =
    active.badgeTone === "white"
      ? "bg-[#ffffff] text-[#000000]"
      : active.badgeTone === "ok"
        ? "bg-[rgba(143,214,164,0.13)] text-[var(--ok)]"
        : "bg-[var(--fill)] text-[var(--label-2)]";

  return (
    <main className="yt-enter yt-safe-x mx-auto flex w-full max-w-[960px] flex-col px-4 pt-2 pb-6 sm:px-6 md:min-h-[calc(100dvh-165px)] md:justify-center md:pt-4 md:pb-8">
      {/* Cabecera minimalista del lanzador */}
      <header className="mb-5 flex flex-wrap items-end justify-between gap-3 md:mb-12">
        <div>
          <div className="yt-eyebrow min-w-0 break-all">
            MonchiHub · {user?.username ? `@${user.username}` : "Tu Estudio"}
          </div>
          <h1 className="yt-h1 mt-1">{isDevView ? "Tu Estudio (Dev)" : "Tu Estudio"}</h1>
        </div>
        <div className="inline-flex items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--group)] px-3.5 py-1.5 font-mono text-[12px] text-[var(--label-2)] tabular-nums">
          <span className="h-1.5 w-1.5 rounded-full bg-[var(--ok)]" />
          <span>{formatMadridClock(now)}</span>
        </div>
      </header>

      {/* Inicio móvil: rejilla 2 columnas de tarjetas grandes, un toque abre.
          Sin tarjeta de detalle dependiente de hover. */}
      <section aria-label="Módulos" className="md:hidden">
        <ul role="list" className="grid grid-cols-2 gap-3">
          {items.map((item, idx) => {
            const Icon = item.icon;
            const spanFull = items.length % 2 === 1 && idx === items.length - 1;
            return (
              <li key={item.id} className={spanFull ? "col-span-2" : undefined}>
                <button
                  type="button"
                  onClick={() => navigate(item.to)}
                  aria-label={isDevView ? item.devTitle : item.title}
                  className="flex min-h-[152px] w-full flex-col justify-between gap-3 rounded-[20px] border border-[var(--border)] bg-[var(--group)] p-4 text-left transition-colors active:scale-[0.99] active:bg-[var(--group-2)]"
                >
                  <span className="flex items-start justify-between gap-2">
                    <CatMascot variant={item.mascot} size={64} className="shrink-0" />
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--fill)] text-[var(--label-2)]">
                      <ArrowRight className="h-4 w-4" />
                    </span>
                  </span>
                  <span className="min-w-0">
                    <span className="flex items-center gap-1.5 text-[15px] leading-tight font-[700] tracking-[-0.01em] text-[var(--text)]">
                      <Icon className="h-4 w-4 shrink-0" strokeWidth={1.9} />
                      <span className="min-w-0 break-words">
                        {isDevView ? item.devTitle : item.title}
                      </span>
                    </span>
                    <span className="mt-1.5 inline-block rounded-full bg-[var(--fill)] px-2 py-0.5 text-[11px] font-semibold text-[var(--label-2)]">
                      {item.badge}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      {/* Lanzador horizontal de botones grandes estilo consola / XMB en negro y blanco (solo escritorio) */}
      <section aria-label="Lanzador de módulos" className="hidden md:block">
        <ul
          role="list"
          className="flex flex-wrap items-center justify-center gap-4 sm:flex-nowrap sm:gap-6 md:gap-8"
        >
          {items.map((item, idx) => {
            const Icon = item.icon;
            const isSelected = idx === selected;
            return (
              <li key={item.id} className="shrink-0">
                <button
                  type="button"
                  onMouseEnter={() => setSelected(idx)}
                  onFocus={() => setSelected(idx)}
                  onClick={() => navigate(item.to)}
                  aria-label={isDevView ? item.devTitle : item.title}
                  className="group flex w-[92px] flex-col items-center gap-2.5 outline-none sm:w-[116px]"
                >
                  <span
                    className={`flex h-[74px] w-[74px] items-center justify-center rounded-full border transition-all duration-200 ease-out sm:h-[96px] sm:w-[96px] ${
                      isSelected
                        ? "scale-110 border-[#ffffff] bg-[#ffffff] text-[#000000] ring-1 ring-white/30 ring-offset-4 ring-offset-black"
                        : "border-[var(--border)] bg-[var(--group)] text-[var(--label-2)] group-hover:border-[var(--border-hi)] group-hover:bg-[var(--group-2)] group-hover:text-[var(--text)]"
                    }`}
                  >
                    <Icon className="h-7 w-7 sm:h-9 sm:w-9" strokeWidth={isSelected ? 2 : 1.75} />
                  </span>

                  <span
                    className={`text-center text-[12.5px] leading-tight tracking-[-0.01em] transition-colors sm:text-[13.5px] ${
                      isSelected
                        ? "font-[660] text-[var(--text)]"
                        : "font-[520] text-[var(--label-2)] group-hover:text-[var(--text)]"
                    }`}
                  >
                    {isDevView ? item.devTitle : item.shortTitle}
                  </span>

                  <span
                    aria-hidden="true"
                    className={`h-[3px] rounded-full transition-all duration-200 ${
                      isSelected ? "w-7 bg-[#ffffff]" : "w-0 bg-transparent"
                    }`}
                  />
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      {/* Dock de detalle animado del módulo seleccionado */}
      <section aria-live="polite" className="mx-auto mt-8 hidden w-full max-w-[600px] md:mt-11 md:block">
        <div
          key={active.id}
          className="yt-enter yt-module-card selected !cursor-default !gap-3 !p-5"
        >
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0 flex-1 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="font-mono text-[11px] font-semibold text-[var(--label-3)] tabular-nums">
                    {String(selected + 1).padStart(2, "0")} / {String(items.length).padStart(2, "0")}
                  </span>
                  <strong className="text-[17px] font-[700] tracking-[-0.02em] text-[var(--text)]">
                    {isDevView ? active.devTitle : active.title}
                  </strong>
                </div>
                <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${pillClass}`}>
                  {active.badge}
                </span>
              </div>

              <p className="text-[13.5px] leading-[1.45] text-[var(--label-2)]">
                {isDevView ? active.devDescription : active.description}
              </p>
            </div>

            <CatMascot variant={active.mascot} size={72} className="shrink-0" />
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="min-w-0 flex-1">
              {active.vizType === "bars" && active.bars ? (
                <div className="yt-mini-viz !mt-0">
                  <div className="yt-viz-bars">
                    {active.bars.map((b, i) => (
                      <span
                        key={i}
                        className={`yt-viz-bar ${b.hi ? "hi" : ""}`}
                        style={{ "--h0": b.h0, "--h1": b.h1 } as CSSProperties}
                      />
                    ))}
                  </div>
                  <span className="font-mono text-[11px] text-[var(--label-2)]">
                    {active.vizCap}
                  </span>
                </div>
              ) : active.explorerLines ? (
                <div className="yt-explorer-mini !mt-0">
                  {active.explorerLines.map((line, i) => (
                    <div key={i} className="yt-exp-line">
                      <span className="truncate">{line.left}</span>
                      <span className="shrink-0 text-[var(--label-3)]">{line.right}</span>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>

            <Button
              type="button"
              variant="primary"
              size="md"
              onClick={() => navigate(active.to)}
              rightIcon={<ArrowRight className="h-4 w-4" />}
              className="w-full shrink-0 sm:w-auto"
            >
              Abrir
            </Button>
          </div>
        </div>

        <p className="mt-3 hidden text-center font-mono text-[11px] text-[var(--label-3)] sm:block">
          ← → cambiar botón · Enter abrir
        </p>
      </section>
      <SpedupExtensionCard />
    </main>
  );
}
