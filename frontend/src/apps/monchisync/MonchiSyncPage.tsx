import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  CheckCircle2,
  Download,
  ExternalLink,
  FolderSync,
  Layers,
  ShieldCheck,
  Zap,
} from "lucide-react";
import { CatMascot } from "../../core/ui";
import { useIsMobile } from "../../core/useIsMobile";

const RELEASES_API = "https://api.github.com/repos/monchi46/studio-hub/releases?per_page=100";
const RELEASES_URL = "https://github.com/monchi46/studio-hub/releases";
const FALLBACK_TAG = "monchi-sync-v1.1.2";

interface ReleaseInfo {
  version: string;
  publishedAt: string;
  assetName: string;
  sizeMB: number | null;
  downloadUrl: string;
  notes: string[];
}

const FALLBACK_RELEASE: ReleaseInfo = {
  version: "v1.1.2",
  publishedAt: "",
  assetName: "MonchiSync-Setup-v1.1.2.exe",
  sizeMB: null,
  downloadUrl: `https://github.com/monchi46/studio-hub/releases/download/${FALLBACK_TAG}/MonchiSync-Setup-v1.1.2.exe`,
  notes: [
    "Botón «Actualizar» integrado en Configuración y en la bandeja para instalar nuevas versiones en 1 clic.",
    "Sesión persistente con respaldo cifrado Windows DPAPI, reintentos de subida fiables y detección de fin de render de FL Studio corregida.",
    "Botón «Copiar MP3 / WAV» para pegar el archivo del beat directamente en Discord, WhatsApp o Telegram.",
    "Instancia única en Windows (sin iconos ni popups duplicados) y selector de carpeta compatible con pywebview 6.",
  ],
};

const STEPS = [
  {
    num: "01",
    title: "Configura una sola vez",
    desc: "Instala MonchiSync, inicia sesión con tu cuenta de MonchiHub y elige la carpeta donde exportas desde FL Studio. Se queda discreto en la bandeja con el icono del gatito.",
    icon: FolderSync,
  },
  {
    num: "02",
    title: "Exporta normal en FL Studio",
    desc: "En cuanto FL Studio empieza a escribir el archivo, MonchiSync despierta el servidor en segundo plano y espera a que el render termine del todo (sin subir archivos a medias).",
    icon: Zap,
  },
  {
    num: "03",
    title: "Popup rápido y subido",
    desc: "Salta una tarjeta abajo a la derecha con título, BPM y Key detectados. Si el beat ya existe te propone subirlo como v2/v3. Un clic en Subir y enlace /s/ listo para copiar.",
    icon: Layers,
  },
];

export function MonchiSyncPage() {
  const isMobile = useIsMobile();
  const [release, setRelease] = useState<ReleaseInfo>(FALLBACK_RELEASE);

  useEffect(() => {
    if (isMobile) return;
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
          String(r.tag_name || "").toLowerCase().startsWith("monchi-sync-v")
        );
        if (!match) return;
        const exe = (match.assets || []).find((a) =>
          String(a.name || "").toLowerCase().endsWith(".exe")
        );
        const rawNotes = String(match.body || "")
          .split(/\r?\n/)
          .map((l) => l.replace(/^[-•*]\s*/, "").trim())
          .filter(Boolean);
        const rawVer = String(match.tag_name || "").replace(/^monchi-sync-/i, "").trim();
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
        /* mantiene fallback si GitHub API limita peticiones */
      }
    })();
    return () => {
      active = false;
    };
  }, [isMobile]);

  if (isMobile) {
    return (
      <div className="yt-enter yt-safe-x mx-auto flex w-full max-w-[520px] flex-col items-center px-4 pt-10 pb-10 text-center">
        <CatMascot variant="sorprendido" size={88} />
        <p className="yt-eyebrow mt-5">Aplicación de escritorio · Windows</p>
        <h1 className="yt-h1 mt-1">MonchiSync es para tu PC</h1>
        <p className="yt-sub mt-2">
          MonchiSync vigila tus exportaciones de FL Studio en Windows y las sube a Mis Beats al
          instante. Abre esta página desde tu ordenador para descargar el instalador.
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
      {/* Cabecera y descarga directa */}
      <section className="rounded-[20px] border border-[var(--border)] bg-[var(--group)] p-6 md:p-7">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="grid h-11 w-11 shrink-0 place-items-center rounded-[12px] border border-[var(--border)] bg-[var(--fill)] text-[var(--text)]">
              <FolderSync className="h-5 w-5" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <p className="yt-eyebrow">FL Studio → Mis Beats · Windows</p>
                <span className="rounded-full bg-[#ffffff] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#000000]">
                  {release.version}
                </span>
                {release.publishedAt && (
                  <span className="text-[11.5px] text-[var(--label-3)]">
                    · {release.publishedAt}
                  </span>
                )}
              </div>
              <h1 className="yt-h1 mt-1">MonchiSync</h1>
              <p className="yt-sub mt-1.5">
                Exporta un beat en FL Studio y súbelo a <strong>Mis Beats</strong> en un clic, sin
                abrir el navegador ni arrastrar archivos. Corre silencioso en la bandeja de Windows.
              </p>
            </div>
          </div>
          <CatMascot variant="feliz_caotico" size={76} className="hidden sm:inline-block" />
        </div>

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
            Ver en Releases
          </a>
        </div>

        <p className="mt-3 flex items-center gap-1.5 text-[12px] text-[var(--label-3)]">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[var(--ok)]" />
          Tu sesión se guarda cifrada en el Administrador de Credenciales de Windows, nunca en texto plano.
        </p>
      </section>

      {/* Cómo funciona en 3 pasos */}
      <section className="rounded-[20px] border border-[var(--border)] bg-[var(--group)] p-6">
        <p className="yt-eyebrow">Cómo funciona</p>
        <h2 className="mt-1 text-[17px] font-[680] text-[var(--text)]">
          De FL Studio a MonchiHub en 3 segundos
        </h2>
        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
          {STEPS.map((st) => {
            const Icon = st.icon;
            return (
              <div
                key={st.num}
                className="flex flex-col gap-2 rounded-[16px] border border-[var(--border)] bg-[var(--surface)] p-4"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono text-[11px] font-semibold text-[var(--label-3)]">
                    PASO {st.num}
                  </span>
                  <Icon className="h-4 w-4 text-[var(--text)]" />
                </div>
                <h3 className="text-[14px] font-[650] text-[var(--text)]">{st.title}</h3>
                <p className="text-[12.5px] leading-relaxed text-[var(--label-2)]">{st.desc}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Qué incluye */}
      <section className="rounded-[20px] border border-[var(--border)] bg-[var(--group)] p-6">
        <p className="yt-eyebrow">Qué incluye {release.version}</p>
        <ul className="mt-3 space-y-2">
          {release.notes.map((line, i) => (
            <li
              key={i}
              className="flex items-start gap-2.5 text-[13.5px] leading-relaxed text-[var(--label-2)]"
            >
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--ok)]" />
              <span>{line}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

export default MonchiSyncPage;
