import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  Clapperboard,
  Download,
  FolderSync,
  LayoutGrid,
  MonitorDown,
} from "lucide-react";
import { useDevView } from "../core/DevViewContext";
import { useIsMobile } from "../core/useIsMobile";
import { CatMascot, type MascotVariant } from "../core/ui";
import { SpedupExtensionCard } from "./SpedupExtensionCard";

const RELEASES_API = "https://api.github.com/repos/monchi46/studio-hub/releases?per_page=100";
const RELEASES_BASE = "https://github.com/monchi46/studio-hub/releases/download";

interface DownloadableApp {
  id: string;
  title: string;
  badge: string;
  description: string;
  detailTo: string;
  icon: typeof FolderSync;
  mascot: MascotVariant;
  tagPattern: RegExp;
  tagPrefix: string;
  fallbackVersion: string;
  fallbackAsset: string;
  fallbackUrl: string;
}

interface ReleaseState {
  version: string;
  assetName: string;
  sizeMB: number | null;
  downloadUrl: string;
}

const APPS: DownloadableApp[] = [
  {
    id: "monchisync",
    title: "MonchiSync",
    badge: "Windows · FL Studio",
    description:
      "Exporta un beat en FL Studio y súbelo a Mis Beats en un clic, sin abrir el navegador.",
    detailTo: "/monchi-sync",
    icon: FolderSync,
    mascot: "feliz_caotico",
    tagPattern: /^monchi-sync-v/i,
    tagPrefix: "monchi-sync-",
    fallbackVersion: "v1.1.2",
    fallbackAsset: "MonchiSync-Setup-v1.1.2.exe",
    fallbackUrl: `${RELEASES_BASE}/monchi-sync-v1.1.2/MonchiSync-Setup-v1.1.2.exe`,
  },
  {
    id: "editor",
    title: "Monchi Editor",
    badge: "Windows · Vídeo",
    description:
      "El editor completo para Windows, con efectos pesados y exportación rápida usando tu GPU.",
    detailTo: "/monchi-editor",
    icon: Clapperboard,
    mascot: "cascos",
    tagPattern: /^monchi-editor-v/i,
    tagPrefix: "monchi-editor-",
    fallbackVersion: "v1.5.6",
    fallbackAsset: "MonchiEditor-Setup-v1.5.6.exe",
    fallbackUrl: `${RELEASES_BASE}/monchi-editor-v1.5.6/MonchiEditor-Setup-v1.5.6.exe`,
  },
  {
    id: "rekordbox",
    title: "YT to MP3",
    badge: "Windows · DJ",
    description:
      "Descarga música en 320 real, analiza BPM y grid, y exporta tu USB para Pioneer.",
    detailTo: "/yt-to-mp3",
    icon: MonitorDown,
    mascot: "vueltas",
    tagPattern: /^v\d+\.\d+\.\d+$/i,
    tagPrefix: "",
    fallbackVersion: "v1.9.8",
    fallbackAsset: "YTtoMP3-v1.9.8-Setup.exe",
    fallbackUrl: `${RELEASES_BASE}/v1.9.8/YTtoMP3-v1.9.8-Setup.exe`,
  },
];

function fallbackRelease(app: DownloadableApp): ReleaseState {
  return {
    version: app.fallbackVersion,
    assetName: app.fallbackAsset,
    sizeMB: null,
    downloadUrl: app.fallbackUrl,
  };
}

interface ApplicationsPageProps {
  hiddenApps?: string[];
  isAdmin?: boolean;
}

export function ApplicationsPage({ hiddenApps = [], isAdmin = false }: ApplicationsPageProps) {
  const isMobile = useIsMobile();
  const { isDevView } = useDevView();
  const showAll = isAdmin && isDevView;
  const hiddenSet = new Set(hiddenApps);
  const apps = APPS.filter((app) => showAll || !hiddenSet.has(app.id));
  const [releases, setReleases] = useState<Record<string, ReleaseState>>(() =>
    Object.fromEntries(APPS.map((app) => [app.id, fallbackRelease(app)]))
  );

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
          html_url?: string;
          assets?: Array<{ name?: string; size?: number; browser_download_url?: string }>;
        }>;
        if (!active) return;
        setReleases((prev) => {
          const next = { ...prev };
          for (const app of APPS) {
            const match = list.find((release) => app.tagPattern.test(String(release.tag_name || "")));
            if (!match) continue;
            const exe = (match.assets || []).find((asset) =>
              String(asset.name || "").toLowerCase().endsWith(".exe")
            );
            const rawVersion = String(match.tag_name || "")
              .replace(new RegExp(`^${app.tagPrefix}`, "i"), "")
              .trim();
            next[app.id] = {
              version: rawVersion
                ? rawVersion.startsWith("v")
                  ? rawVersion
                  : `v${rawVersion}`
                : prev[app.id].version,
              assetName: exe?.name || prev[app.id].assetName,
              sizeMB: exe?.size ? Math.round(exe.size / (1024 * 1024)) : null,
              downloadUrl: exe?.browser_download_url || match.html_url || prev[app.id].downloadUrl,
            };
          }
          return next;
        });
      } catch {
        /* Se quedan los enlaces directos de reserva si GitHub limita la API. */
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  return (
    <main className="yt-enter yt-safe-x mx-auto flex w-full max-w-[960px] flex-col px-4 pt-2 pb-10 sm:px-6 md:pt-4">
      <Link
        to="/"
        className="inline-flex w-fit items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--group)] px-3.5 py-1.5 text-[12.5px] font-medium text-[var(--label-2)] transition-colors hover:border-[var(--border-hi)] hover:text-white"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Volver al inicio
      </Link>

      <header className="mt-6 mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="yt-eyebrow flex items-center gap-2">
            <LayoutGrid className="h-3.5 w-3.5" />
            MonchiHub · Descargables
          </p>
          <h1 className="yt-h1 mt-1">Aplicaciones</h1>
          <p className="yt-sub mt-1.5 max-w-[56ch]">
            Todas las apps de MonchiHub en un sitio: instaladores para Windows y la extensión
            para tu navegador.
          </p>
        </div>
        <CatMascot variant="feliz_caotico" size={72} className="hidden shrink-0 sm:inline-block" />
      </header>

      {apps.length > 0 ? (
        <section aria-label="Aplicaciones para Windows" className="grid gap-3 md:grid-cols-3">
          {apps.map((app) => {
            const Icon = app.icon;
            const release = releases[app.id] ?? fallbackRelease(app);
            return (
              <article
                key={app.id}
                className="yt-module-card !cursor-default !gap-4 !p-5"
              >
                <div className="flex items-start justify-between gap-3">
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-[12px] border border-[var(--border)] bg-[var(--fill)] text-[var(--text)]">
                    <Icon className="h-5 w-5" />
                  </span>
                  <CatMascot variant={app.mascot} size={52} className="shrink-0" />
                </div>

                <div className="min-w-0 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-[17px] font-[700] tracking-[-0.02em] text-[var(--text)]">
                      {app.title}
                    </h2>
                    <span className="rounded-full bg-[#ffffff] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#000000]">
                      {release.version}
                    </span>
                  </div>
                  <p className="text-[11px] font-semibold tracking-[0.04em] text-[var(--label-3)] uppercase">
                    {app.badge}
                  </p>
                  <p className="text-[13.5px] leading-[1.45] text-[var(--label-2)]">
                    {app.description}
                  </p>
                  <p className="truncate font-mono text-[11px] text-[var(--label-3)]">
                    {release.assetName}
                    {release.sizeMB ? ` · ${release.sizeMB} MB` : ""}
                  </p>
                </div>

                <div className="mt-auto flex flex-col gap-2">
                  {isMobile ? (
                    <span className="inline-flex min-h-[44px] items-center justify-center rounded-full border border-[var(--border)] bg-[var(--fill)] px-4 text-[13px] font-semibold text-[var(--label-2)]">
                      Descarga desde tu PC
                    </span>
                  ) : (
                    <a
                      href={release.downloadUrl}
                      className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-full bg-[#ffffff] px-4 text-[13.5px] font-[650] text-[#000000] transition-colors hover:bg-[#e5e5ea]"
                    >
                      <Download className="h-4 w-4" />
                      Descargar {app.title}
                    </a>
                  )}
                  <Link
                    to={app.detailTo}
                    className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-full text-[12.5px] font-semibold text-[var(--label-2)] transition-colors hover:text-white"
                  >
                    Ver detalles
                    <ArrowRight className="h-3.5 w-3.5" />
                  </Link>
                </div>
              </article>
            );
          })}
        </section>
      ) : (
        !isMobile && (
          <p className="rounded-[20px] border border-[var(--border)] bg-[var(--group)] p-5 text-[13.5px] text-[var(--label-2)]">
            No hay aplicaciones de Windows visibles para tu cuenta.
          </p>
        )
      )}

      {!isMobile && <SpedupExtensionCard className="mt-3 hidden w-full md:block" />}
    </main>
  );
}

export default ApplicationsPage;
