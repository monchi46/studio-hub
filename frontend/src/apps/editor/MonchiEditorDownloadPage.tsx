import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  CheckCircle2,
  Cpu,
  Download,
  ExternalLink,
  Film,
  Sparkles,
  Zap,
} from "lucide-react";
import { CatMascot } from "../../core/ui";
import { useIsMobile } from "../../core/useIsMobile";

const RELEASES_API = "https://api.github.com/repos/monchi46/studio-hub/releases?per_page=20";
const RELEASES_URL = "https://github.com/monchi46/studio-hub/releases";
const FALLBACK_TAG = "monchi-editor-v1.0.0";

interface ReleaseInfo {
  version: string;
  publishedAt: string;
  assetName: string;
  sizeMB: number | null;
  downloadUrl: string;
  notes: string[];
}

const FALLBACK_RELEASE: ReleaseInfo = {
  version: "v1.0.0",
  publishedAt: "",
  assetName: "MonchiEditor-Setup-v1.0.0.exe",
  sizeMB: null,
  downloadUrl: `https://github.com/monchi46/studio-hub/releases/download/${FALLBACK_TAG}/MonchiEditor-Setup-v1.0.0.exe`,
  notes: [
    "App de Windows ligera en Tauri + Rust con todo el Editor de MonchiHub y exportación nativa con FFmpeg.",
    "Detección automática universal de GPU (NVIDIA NVENC, AMD AMF, Intel QuickSync o CPU x264).",
    "Datamosh en vivo H.264, Tracking real y los 9 presets WebGL tipo TouchDesigner.",
    "Preparada para efectos pesados en GPU local (Profundidad, Pixel persona y Slit-scan).",
  ],
};

const HIGHLIGHTS = [
  {
    num: "01",
    title: "Universal para cualquier PC",
    desc: "Una sola descarga para todo el mundo: detecta automáticamente NVIDIA, AMD, Intel o CPU sin instalar CUDA ni paquetes gigantes.",
    icon: Cpu,
  },
  {
    num: "02",
    title: "Exportación rápida con FFmpeg",
    desc: "Sin límites de memoria del navegador: exporta MP4 vertical con sonido AAC verificado usando la potencia real de tu ordenador.",
    icon: Zap,
  },
  {
    num: "03",
    title: "Mismo editor que en el móvil",
    desc: "Empieza un visual rápido desde el iPhone en MonchiHub y pásate a Monchi Editor en Windows para los efectos pesados.",
    icon: Sparkles,
  },
];

export function MonchiEditorDownloadPage() {
  const isMobile = useIsMobile();
  const [release, setRelease] = useState<ReleaseInfo>(FALLBACK_RELEASE);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch(RELEASES_API, {
          headers: { Accept: "application/vnd.github+json" },
        });
        if (!res.ok) return;
        const list = (await res.json()) as Array<{
          tag_name?: string;
          published_at?: string;
          body?: string;
          html_url?: string;
          assets?: Array<{ name?: string; size?: number; browser_download_url?: string }>;
        }>;
        const match = list.find((r) =>
          String(r.tag_name || "").toLowerCase().startsWith("monchi-editor-v")
        );
        if (!match) return;
        const exe = (match.assets || []).find((a) =>
          String(a.name || "").toLowerCase().endsWith(".exe")
        );
        const rawNotes = String(match.body || "")
          .split(/\r?\n/)
          .map((l) => l.replace(/^[-•*]\s*/, "").trim())
          .filter(Boolean);
        const rawVer = String(match.tag_name || "").replace(/^monchi-editor-/i, "").trim();
        const version = rawVer ? (rawVer.startsWith("v") ? rawVer : `v${rawVer}`) : FALLBACK_RELEASE.version;
        const pubDate = match.published_at
          ? new Date(match.published_at).toLocaleDateString("es-ES", {
              day: "2-digit",
              month: "short",
              year: "numeric",
            })
          : "";
        if (!active) return;
        setRelease({
          version,
          publishedAt: pubDate,
          assetName: exe?.name || FALLBACK_RELEASE.assetName,
          sizeMB: exe?.size ? Math.round(exe.size / (1024 * 1024)) : null,
          downloadUrl: exe?.browser_download_url || match.html_url || FALLBACK_RELEASE.downloadUrl,
          notes: rawNotes.length ? rawNotes : FALLBACK_RELEASE.notes,
        });
      } catch {
        /* mantiene fallback */
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="mx-auto max-w-[880px] space-y-6 pb-20">
      <div className="flex items-center justify-between gap-3">
        <Link
          to="/editor"
          className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--group)] px-3.5 py-1.5 text-[12.5px] font-medium text-[var(--label-2)] transition-colors hover:border-[var(--border-hi)] hover:text-white"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Volver al Editor web</span>
        </Link>
        <span className="rounded-full border border-[var(--border)] bg-[var(--group)] px-3 py-1 font-mono text-[11.5px] text-[var(--label-2)]">
          Windows 10 / 11 · {release.version}
        </span>
      </div>

      {/* Hero */}
      <div className="flex flex-col items-start justify-between gap-6 rounded-[24px] border border-[var(--border)] bg-[var(--group)] p-6 sm:flex-row sm:items-center sm:p-8">
        <div className="flex items-start gap-4">
          <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-[18px] border border-[var(--border)] bg-[var(--surface)]">
            <CatMascot variant="cascos" size={54} interactive={false} />
          </div>
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--label-3)]">
              App de escritorio · Tauri + FFmpeg
            </div>
            <h1 className="mt-1 text-[26px] font-bold tracking-[-0.025em] text-white sm:text-[30px]">
              Monchi Editor
            </h1>
            <p className="mt-1.5 max-w-[48ch] text-[13.5px] leading-relaxed text-[var(--label-2)]">
              La versión completa del editor de visuales para Windows: máxima potencia de tu GPU,
              exportación rápida con FFmpeg y todos los efectos tipo TouchDesigner sin depender del navegador.
            </p>
          </div>
        </div>

        <div className="flex w-full flex-col gap-2 sm:w-auto sm:shrink-0">
          {isMobile ? (
            <div className="rounded-[14px] border border-[var(--border)] bg-[var(--surface)] px-4 py-3 text-[12.5px] text-[var(--label-2)]">
              Abre <span className="font-mono text-white">monchihub.vercel.app/monchi-editor</span> desde tu PC Windows para descargar el instalador.
            </div>
          ) : (
            <a
              href={release.downloadUrl}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full bg-white px-6 text-[13.5px] font-bold text-black transition-colors hover:bg-[#e5e5ea]"
            >
              <Download className="h-4 w-4" />
              <span>
                Descargar {release.version}
                {release.sizeMB ? ` (${release.sizeMB} MB)` : ""}
              </span>
            </a>
          )}
          <a
            href={RELEASES_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--fill)] px-4 text-[12px] font-medium text-[var(--label-2)] transition-colors hover:border-[var(--border-hi)] hover:text-white"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            <span>Ver lanzamientos en GitHub</span>
          </a>
        </div>
      </div>

      {/* Highlights */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {HIGHLIGHTS.map((item) => {
          const Icon = item.icon;
          return (
            <div
              key={item.num}
              className="rounded-[20px] border border-[var(--border)] bg-[var(--group)] p-5"
            >
              <div className="flex items-center justify-between">
                <span className="font-mono text-[11px] font-semibold text-[var(--label-3)]">
                  {item.num}
                </span>
                <Icon className="h-4 w-4 text-[var(--label-2)]" />
              </div>
              <h2 className="mt-3 text-[15px] font-bold text-white">{item.title}</h2>
              <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--label-2)]">
                {item.desc}
              </p>
            </div>
          );
        })}
      </div>

      {/* Novedades */}
      <div className="rounded-[20px] border border-[var(--border)] bg-[var(--group)] p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Film className="h-4 w-4 text-[var(--label-2)]" />
            <h2 className="text-[14px] font-bold text-white">
              Novedades de {release.version}
            </h2>
          </div>
          {release.publishedAt && (
            <span className="font-mono text-[11.5px] text-[var(--label-3)]">
              {release.publishedAt}
            </span>
          )}
        </div>
        <ul className="mt-3 space-y-2">
          {release.notes.map((n, i) => (
            <li key={i} className="flex items-start gap-2.5 text-[13px] text-[var(--label-2)]">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#8fd6a4]" />
              <span>{n}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

export default MonchiEditorDownloadPage;
