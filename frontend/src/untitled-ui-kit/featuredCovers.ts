import defaultDiscImg from "./assets/default-disc.png";
import defaultGradientImg from "./assets/gradient-6.png";
import type { CoverVersion } from "./components/CoverModal";

export const DEFAULT_DISC_URL: string = defaultDiscImg;
export const DEFAULT_GRADIENT_COVER_URL: string = defaultGradientImg;

const featuredModules = import.meta.glob<string>("./assets/featured/*.png", {
  eager: true,
  import: "default",
});

export const FEATURED_COVERS: CoverVersion[] = [
  { id: "featured:gradient-6", url: defaultGradientImg, label: "Gradient 6" },
  ...Object.entries(featuredModules)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([path, url]) => {
      const match = path.match(/([0-9]+)\.png$/);
      const code = match ? match[1] : path;
      return {
        id: `featured:${code}`,
        url,
        label: `Featured ${code}`,
      };
    }),
];

export function fallbackCoverForId(seed?: string | null): string {
  if (!seed || FEATURED_COVERS.length === 0) return defaultGradientImg;
  let h = 0;
  for (let i = 0; i < seed.length; i++) {
    h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return FEATURED_COVERS[h % FEATURED_COVERS.length]?.url || defaultGradientImg;
}
