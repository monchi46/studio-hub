import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  ExternalLink,
  MonitorDown,
  ShieldCheck,
} from "lucide-react";
import { CatMascot } from "../../core/ui";
import { useIsMobile } from "../../core/useIsMobile";

const LATEST_RELEASE_API = "https://api.github.com/repos/monchi46/studio-hub/releases/latest";
const RELEASES_URL = "https://github.com/monchi46/studio-hub/releases";

interface ReleaseInfo {
  version: string;
  publishedAt: string;
  assetName: string;
  sizeMB: number | null;
  downloadUrl: string;
  notes: string[];
}

const FALLBACK_RELEASE: ReleaseInfo = {
  version: "v1.1.0",
  publishedAt: "",
  assetName: "YTtoMP3-v1.1.0-Setup.exe",
  sizeMB: null,
  downloadUrl: RELEASES_URL,
  notes: [
    "Corregido el fallo que descargaba dos veces la misma canción en modo «Todo junto».",
    "Corregido el fallo que mezclaba nombres o audios entre canciones del mismo artista o título.",
    "Nombres de archivo limpios sin marcadores internos ni artista duplicado.",
    "Comprobación y actualización automática integrada al abrir la app.",
  ],
};

export function YtToMp3Page() {
  const isMobile = useIsMobile();
  const [release, setRelease] = useState<ReleaseInfo>(FALLBACK_RELEASE);

  useEffect(() => {
    // En móvil no se ofrece la descarga: ni siquiera se consulta GitHub.
    if (isMobile) return;
    let active = true;
    (async () => {
      try {
        const res = await fetch(LATEST_RELEASE_API, {
          headers: { Accept: "application/vnd.github+json" },
        });
        if (!res.ok) return;
        const data = await res.json();
        const exe = (data.assets || []).find((a: { name?: string }) =>
          String(a.name || "").toLowerCase().endsWith(".exe")
        );
        const rawNotes = String(data.body || "")
          .split(/\r?\n/)
          .map((l: string) => l.replace(/^[-•*]\s*/, "").trim())
          .filter(Boolean);
        const tag = String(data.tag_name || "").trim();
        const version = tag ? (tag.startsWith("v") ? tag : `v${tag}`) : FALLBACK_RELEASE.version;
        const pubDate = data.published_at
          ? new Date(data.published_at).toLocaleDateString("es-ES", {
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
          downloadUrl: exe?.browser_download_url || data.html_url || RELEASES_URL,
          notes: rawNotes.length ? rawNotes : FALLBACK_RELEASE.notes,
        });
      } catch {
        /* mantiene fallback si GitHub API limita peticiones */
      }
    })();
    return () => {
      active = false;
    };
  }, [isMobile]);

  // Ruta directa en móvil: aviso de app de escritorio, sin botón de descarga.
  if (isMobile) {
    return (
      <div className="yt-enter yt-safe-x mx-auto flex w-full max-w-[520px] flex-col items-center px-4 pt-10 pb-10 text-center">
        <CatMascot variant="sorprendido" size={88} />
        <p className="yt-eyebrow mt-5">Aplicación de escritorio · Windows</p>
        <h1 className="yt-h1 mt-1">YT to MP3 es para tu PC</h1>
        <p className="yt-sub mt-2">
          Esta app solo funciona en el ordenador, así que en el móvil no se muestra la
          descarga. Ábrela desde tu PC para bajar el instalador.
        </p>
        <Link
          to="/"
          className="mt-6 inline-flex min-h-[48px] items-center gap-2 rounded-full bg-[#ffffff] px-5 text-[14px] font-[600] text-[#000000] transition-colors active:bg-[#e5e5ea]"
        >
          <ArrowLeft className="h-4 w-4" />
          Volver al inicio
        </Link>
      </div>
    );
  }

  return (
    <div className="yt-enter mx-auto flex w-full max-w-[860px] flex-col gap-5 px-4 pt-4 pb-10 sm:px-6">
      {/* Cabecera */}
      <section className="rounded-[20px] border border-[var(--border)] bg-[var(--group)] p-6 md:p-7">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="grid h-11 w-11 shrink-0 place-items-center rounded-[12px] border border-[var(--border)] bg-[var(--fill)] text-[var(--text)]">
              <MonitorDown className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <p className="yt-eyebrow">Aplicación de escritorio · Windows</p>
                <span className="rounded-full bg-[#ffffff] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#000000]">
                  {release.version}
                </span>
                {release.publishedAt && (
                  <span className="text-[11.5px] text-[var(--label-3)]">
                    · {release.publishedAt}
                  </span>
                )}
              </div>
              <h1 className="yt-h1 mt-1">YT to MP3</h1>
              <p className="yt-sub mt-1.5">
                Descarga playlists, álbumes y canciones de Spotify, SoundCloud y YouTube en MP3,
                M4A, FLAC o WAV directamente en tu ordenador, sin cookies ni bloqueos.
              </p>
            </div>
          </div>
          <CatMascot variant="cascos" size={76} className="hidden sm:inline-block" />
        </div>

        {/* Aviso de disculpas sobre la versión web */}
        <div className="mt-5 rounded-[16px] border border-[rgba(212,184,138,0.32)] bg-[rgba(212,184,138,0.10)] p-4 md:p-5">
          <div className="flex items-center gap-3.5">
            <CatMascot variant="sorprendido" size={56} />
            <div className="space-y-1 text-sm leading-relaxed text-[var(--label-2)]">
              <p className="font-semibold text-[var(--text)]">
                Disculpa: de momento solo funciona en la versión de escritorio
              </p>
              <p className="text-[13px]">
                Por limitaciones del hosting gratuito, YouTube bloquea las descargas desde la IP del
                servidor y no es posible ofrecer un descargador fiable directamente en el navegador.
                Seguiré investigando cómo hacerlo posible en la web, pero por ahora la única forma
                estable y sin bloqueos es usando esta app de escritorio en tu PC.
              </p>
            </div>
          </div>
        </div>

        {/* Botón principal de descarga del instalador Wizard */}
        <div className="mt-5 flex flex-wrap items-center gap-3">
          <a
            href={release.downloadUrl}
            className="inline-flex min-h-[44px] items-center gap-2.5 rounded-full bg-[#ffffff] px-5 text-[14px] font-[600] text-[#000000] transition-colors hover:bg-[#e5e5ea]"
          >
            <Download className="h-4 w-4" />
            Descargar {release.assetName}
            {release.sizeMB ? ` (${release.sizeMB} MB)` : ""}
          </a>

          <a
            href={RELEASES_URL}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-[var(--border)] bg-[var(--fill-2)] px-4 text-[13px] font-[560] text-[var(--text)] transition-colors hover:border-[var(--border-hi)] hover:bg-[#363638]"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            Historial de versiones
          </a>
        </div>

        <p className="mt-3 text-[12px] text-[var(--label-3)]">
          Incluye asistente de instalación paso a paso (Wizard) con FFmpeg, Deno y comprobador de
          actualizaciones integrados.
        </p>

        {/* Novedades y errores solucionados de esta versión */}
        {release.notes.length > 0 && (
          <div className="mt-5 rounded-[16px] border border-[var(--separator)] bg-[#101012] p-4 md:p-5">
            <p className="yt-eyebrow">
              Errores solucionados y novedades · {release.version}
            </p>
            <ul className="mt-3 space-y-2">
              {release.notes.map((line, i) => (
                <li
                  key={i}
                  className="flex items-start gap-2.5 text-[13px] leading-relaxed text-[var(--label-2)]"
                >
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ok)]" />
                  <span>{line}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* Pasos de la app de escritorio */}
      <section className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
          <div className="mb-3">
            <CatMascot variant="cascos" size={56} />
          </div>
          <p className="text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
            Paso 1
          </p>
          <h2 className="mt-1 text-base font-semibold text-[var(--text-primary)]">
            Pega tus enlaces
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
            Añade links de Spotify, SoundCloud o YouTube y elige calidad (MP3 320/192 kbps, M4A,
            FLAC o WAV).
          </p>
        </div>

        <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
          <div className="mb-3">
            <CatMascot variant="vinilo" size={56} />
          </div>
          <p className="text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
            Paso 2
          </p>
          <h2 className="mt-1 text-base font-semibold text-[var(--text-primary)]">
            Elige carpeta y orden
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
            Escoge la carpeta destino de tu PC y si quieres carpetas separadas por playlist
            (recomendada) o todo junto.
          </p>
        </div>

        <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
          <div className="mb-3">
            <CatMascot variant="vueltas" size={56} />
          </div>
          <p className="text-[11px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
            Paso 3
          </p>
          <h2 className="mt-1 text-base font-semibold text-[var(--text-primary)]">
            Descarga directa
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
            Progreso en vivo, ETA real, cancelación instantánea y actualización automática desde la
            propia app.
          </p>
        </div>
      </section>

      {/* Nota sobre Windows SmartScreen */}
      <section className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-4">
        <div className="flex items-start gap-3 text-xs text-[var(--text-secondary)]">
          <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--text-muted)]" />
          <p className="leading-relaxed">
            <strong className="text-[var(--text-primary)]">Nota de Windows:</strong> al ser un
            instalador independiente sin firma comercial, Windows SmartScreen puede mostrar un aviso
            la primera vez. Pulsa <em>«Más información» → «Ejecutar de todas formas»</em> para abrir
            el asistente de instalación.
          </p>
        </div>
      </section>
    </div>
  );
}

export default YtToMp3Page;
