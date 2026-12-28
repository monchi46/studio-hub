import { useEffect, useMemo, useState } from "react";
import { listSystemFontsDesktop } from "./desktopBridge";

export interface FreeFontEntry {
  name: string;
  googleQuery: string;
  category: string;
}

export const FREE_GOOGLE_FONTS: FreeFontEntry[] = [
  { name: "UntitledSans", googleQuery: "", category: "Hub" },
  { name: "Anton", googleQuery: "Anton", category: "Display" },
  { name: "Bebas Neue", googleQuery: "Bebas+Neue", category: "Display" },
  { name: "Oswald", googleQuery: "Oswald:wght@500;700", category: "Display" },
  { name: "Archivo Black", googleQuery: "Archivo+Black", category: "Display" },
  { name: "Unbounded", googleQuery: "Unbounded:wght@600;800", category: "Modern" },
  { name: "Syne", googleQuery: "Syne:wght@700;800", category: "Modern" },
  { name: "Space Grotesk", googleQuery: "Space+Grotesk:wght@600;700", category: "Modern" },
  { name: "Montserrat", googleQuery: "Montserrat:wght@700;900", category: "Sans" },
  { name: "Inter", googleQuery: "Inter:wght@600;800", category: "Sans" },
  { name: "Poppins", googleQuery: "Poppins:wght@600;800", category: "Sans" },
  { name: "JetBrains Mono", googleQuery: "JetBrains+Mono:wght@600;700", category: "Mono" },
  { name: "Playfair Display", googleQuery: "Playfair+Display:wght@700;900", category: "Serif" },
  { name: "Cinzel", googleQuery: "Cinzel:wght@700", category: "Serif" },
  { name: "Permanent Marker", googleQuery: "Permanent+Marker", category: "Hand" },
  { name: "Pacifico", googleQuery: "Pacifico", category: "Hand" },
  { name: "Rubik Glitch", googleQuery: "Rubik+Glitch", category: "FX" },
  { name: "Silkscreen", googleQuery: "Silkscreen:wght@400;700", category: "Pixel" },
  { name: "Bungee", googleQuery: "Bungee", category: "FX" },
];

const loadedGoogleFonts = new Set<string>();
let allPreviewSheetLoaded = false;

export async function ensureGoogleFontLoaded(fontName: string): Promise<void> {
  const entry = FREE_GOOGLE_FONTS.find((f) => f.name === fontName);
  if (!entry || !entry.googleQuery) return;
  if (!loadedGoogleFonts.has(entry.name)) {
    loadedGoogleFonts.add(entry.name);
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = `https://fonts.googleapis.com/css2?family=${entry.googleQuery}&display=swap`;
    document.head.appendChild(link);
  }
  try {
    if (typeof document !== "undefined" && document.fonts?.load) {
      await Promise.race([
        document.fonts.load(`700 48px "${entry.name}"`),
        new Promise((r) => window.setTimeout(r, 2500)),
      ]);
    }
  } catch {
    /* ignore */
  }
}

function ensureAllFreePreviewFontsLoaded(): void {
  if (allPreviewSheetLoaded) return;
  allPreviewSheetLoaded = true;
  const families = FREE_GOOGLE_FONTS.filter((f) => f.googleQuery)
    .map((f) => `family=${f.googleQuery}`)
    .join("&");
  if (!families) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = `https://fonts.googleapis.com/css2?${families}&display=swap`;
  document.head.appendChild(link);
  for (const f of FREE_GOOGLE_FONTS) {
    if (f.googleQuery) loadedGoogleFonts.add(f.name);
  }
}

interface FontPickerProps {
  value: string;
  onChange: (fontFamily: string) => void;
}

export function FontPicker({ value, onChange }: FontPickerProps) {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<"free" | "system">("free");
  const [search, setSearch] = useState("");
  const [systemFonts, setSystemFonts] = useState<string[]>([]);
  const [loadingSystem, setLoadingSystem] = useState(false);

  useEffect(() => {
    if (value) ensureGoogleFontLoaded(value);
  }, [value]);

  useEffect(() => {
    if (!open) return;
    ensureAllFreePreviewFontsLoaded();
    if (systemFonts.length === 0 && !loadingSystem) {
      setLoadingSystem(true);
      listSystemFontsDesktop()
        .then((fonts) => setSystemFonts(fonts))
        .catch(() => {})
        .finally(() => setLoadingSystem(false));
    }
  }, [open, systemFonts.length, loadingSystem]);

  const q = search.trim().toLowerCase();

  const filteredFree = useMemo(() => {
    if (!q) return FREE_GOOGLE_FONTS;
    return FREE_GOOGLE_FONTS.filter(
      (f) => f.name.toLowerCase().includes(q) || f.category.toLowerCase().includes(q)
    );
  }, [q]);

  const filteredSystem = useMemo(() => {
    if (!q) return systemFonts.slice(0, 120);
    return systemFonts.filter((f) => f.toLowerCase().includes(q)).slice(0, 120);
  }, [q, systemFonts]);

  return (
    <div style={{ position: "relative" }}>
      <button
        type="button"
        className="ed-tool-btn"
        style={{
          width: "100%",
          justifyContent: "space-between",
          padding: "7px 10px",
          fontFamily: `"${value || "UntitledSans"}", sans-serif`,
          fontSize: 13,
        }}
        onClick={() => setOpen((v) => !v)}
      >
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {value || "UntitledSans"}
        </span>
        <span style={{ fontSize: 10, opacity: 0.7, fontFamily: "sans-serif" }}>
          {open ? "▲" : "▼"}
        </span>
      </button>

      {open && (
        <div
          style={{
            marginTop: 6,
            background: "#181818",
            border: "1px solid rgba(255,255,255,0.12)",
            borderRadius: 10,
            padding: 8,
            display: "flex",
            flexDirection: "column",
            gap: 6,
            maxHeight: 280,
          }}
        >
          <input
            type="text"
            className="ed-text-input"
            placeholder="Buscar fuente..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ padding: "5px 8px", fontSize: 12 }}
          />
          <div className="ed-seg" style={{ gridTemplateColumns: "1fr 1fr" }}>
            <button
              type="button"
              className={`ed-seg-btn ${tab === "free" ? "is-active" : ""}`}
              onClick={() => setTab("free")}
            >
              Gratis ({FREE_GOOGLE_FONTS.length})
            </button>
            <button
              type="button"
              className={`ed-seg-btn ${tab === "system" ? "is-active" : ""}`}
              onClick={() => setTab("system")}
            >
              Tu PC ({systemFonts.length})
            </button>
          </div>

          <div
            style={{
              overflowY: "auto",
              display: "flex",
              flexDirection: "column",
              gap: 3,
              maxHeight: 185,
              paddingRight: 2,
            }}
          >
            {tab === "free" ? (
              filteredFree.map((f) => {
                const active = (value || "UntitledSans") === f.name;
                return (
                  <button
                    key={f.name}
                    type="button"
                    onClick={() => {
                      ensureGoogleFontLoaded(f.name);
                      onChange(f.name);
                      setOpen(false);
                    }}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 8,
                      padding: "6px 8px",
                      borderRadius: 7,
                      border: active ? "1px solid #f5c518" : "1px solid transparent",
                      background: active ? "rgba(245,197,24,0.12)" : "#222222",
                      color: active ? "#f5c518" : "#f0f0f0",
                      cursor: "pointer",
                      textAlign: "left",
                    }}
                  >
                    <span
                      style={{
                        fontFamily: `"${f.name}", sans-serif`,
                        fontSize: 15,
                        lineHeight: 1.2,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {f.name}
                    </span>
                    <span style={{ fontSize: 10, color: "#8c8c8c", flexShrink: 0 }}>
                      {f.category}
                    </span>
                  </button>
                );
              })
            ) : loadingSystem ? (
              <div style={{ fontSize: 11, color: "#8c8c8c", padding: 8, textAlign: "center" }}>
                Leyendo fuentes instaladas...
              </div>
            ) : filteredSystem.length === 0 ? (
              <div style={{ fontSize: 11, color: "#8c8c8c", padding: 8, textAlign: "center" }}>
                No se encontraron fuentes locales.
              </div>
            ) : (
              filteredSystem.map((fontName) => {
                const active = value === fontName;
                return (
                  <button
                    key={fontName}
                    type="button"
                    onClick={() => {
                      onChange(fontName);
                      setOpen(false);
                    }}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: "6px 8px",
                      borderRadius: 7,
                      border: active ? "1px solid #f5c518" : "1px solid transparent",
                      background: active ? "rgba(245,197,24,0.12)" : "#222222",
                      color: active ? "#f5c518" : "#f0f0f0",
                      cursor: "pointer",
                      textAlign: "left",
                    }}
                  >
                    <span
                      style={{
                        fontFamily: `"${fontName}", sans-serif`,
                        fontSize: 14,
                        lineHeight: 1.2,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {fontName}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
