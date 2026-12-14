import type { RadarItem } from "./types";

export interface BrowserRadarCandidate {
  title: string;
  source: string;
  category: string;
  url: string;
  author: string | null;
  thumbnail_url: string | null;
  summary: string | null;
  created_utc: number | null;
}

const SUBREDDIT_META: Record<string, { canonical: string; category: string }> = {
  drumkits: { canonical: "r/Drumkits", category: "drumkit" },
  freedrumkits: { canonical: "r/freedrumkits", category: "drumkit" },
  loopkits: { canonical: "r/LoopKits", category: "pack" },
  serumpresets: { canonical: "r/SerumPresets", category: "preset" },
  vitalsynth: { canonical: "r/VitalSynth", category: "preset" },
  freevst: { canonical: "r/FreeVST", category: "plugin" },
  audioproductiondeals: { canonical: "r/AudioProductionDeals", category: "plugin" },
};

const MULTI_SUB_PATH =
  "Drumkits+freedrumkits+LoopKits+SerumPresets+VitalSynth+FreeVST+AudioProductionDeals";


// Relevancia: el término debe estar en el título, o en la descripción de
// forma inequívoca. El nombre de la fuente nunca cuenta (buscar "Serum"
// no debe devolver todo r/SerumPresets) y "vital para..." no es Vital.
const AMBIGUOUS = new Set(["vital", "free", "pack", "bank", "loop", "kit", "pro", "audio"]);

function tokenIn(token: string, text: string): boolean {
  const esc = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![a-z0-9])${esc}(?:s|\\d+)?(?![a-z])`, "i").test(text);
}

export function relevanceScore(title: string, summary: string | null, query: string): number | null {
  const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!tokens.length) return null;
  if (tokens.every((t) => tokenIn(t, title))) return 0;
  const body = summary || "";
  if (!tokens.every((t) => tokenIn(t, body))) return null;
  for (const t of tokens) {
    if (AMBIGUOUS.has(t)) {
      if (t !== "vital") return null;
      if (!/vital\s+(synth|audio|preset|presets|bank|wavetable|wavetables|vst|plugin)|\.vital\b|for vital|vital\s+v?\d/i.test(`${title} ${body}`)) return null;
    }
  }
  return 1;
}

export function normalizeRadarUrl(url: string): string {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase().replace(/^(www|old|np|m)\./, "");
    const path = u.pathname.replace(/\/+$/, "");
    const params = [...u.searchParams.entries()].filter(
      ([k]) => !k.toLowerCase().startsWith("utm_") && !["fbclid", "gclid", "ref"].includes(k.toLowerCase())
    );
    const qs = new URLSearchParams(params).toString();
    return `${host}${path}${qs ? `?${qs}` : ""}`;
  } catch {
    return url.trim().toLowerCase();
  }
}

function filterRelevant(candidates: BrowserRadarCandidate[], query: string): BrowserRadarCandidate[] {
  return candidates
    .map((c) => ({ c, score: relevanceScore(c.title, c.summary, query) }))
    .filter((x): x is { c: BrowserRadarCandidate; score: number } => x.score !== null)
    .sort((a, b) => a.score - b.score || (b.c.created_utc || 0) - (a.c.created_utc || 0))
    .map((x) => x.c);
}

function classifyCategory(title: string, fallback: string): string {
  const t = title.toLowerCase();
  if (/(drumkit|drum kit|808|oneshot|one-shot|snare|kick)/.test(t)) return "drumkit";
  if (/(serum|vital|preset|wavetable|bank|midi)/.test(t)) return "preset";
  if (/(vst|au|plugin|plug-in|freeware|compressor|reverb)/.test(t)) return "plugin";
  if (/(sample pack|loop|loops|stems|samplepack)/.test(t)) return "pack";
  return fallback;
}

function parseListingJson(data: unknown): BrowserRadarCandidate[] {
  const children = (data as { data?: { children?: Array<{ data?: Record<string, unknown> }> } })
    ?.data?.children;
  if (!Array.isArray(children)) return [];

  const out: BrowserRadarCandidate[] = [];
  for (const child of children) {
    const post = child?.data;
    if (!post || post.stickied) continue;
    const subRaw = String(post.subreddit || "").toLowerCase();
    const meta = SUBREDDIT_META[subRaw];
    if (!meta) continue;

    const title = String(post.title || "").trim();
    if (!title || title === "[deleted]" || title === "[removed]") continue;

    const permalink = String(post.permalink || "");
    const rawUrl = String(post.url || "");
    const url = rawUrl.startsWith("http")
      ? rawUrl
      : permalink
        ? `https://www.reddit.com${permalink}`
        : "";
    if (!url) continue;

    let thumb: string | null = null;
    const previewImages = (
      post.preview as { images?: Array<{ source?: { url?: string } }> } | undefined
    )?.images;
    if (previewImages?.[0]?.source?.url?.startsWith("http")) {
      thumb = previewImages[0].source.url;
    } else if (typeof post.thumbnail === "string" && post.thumbnail.startsWith("http")) {
      thumb = post.thumbnail;
    }

    const selftext =
      typeof post.selftext === "string" &&
      post.selftext !== "[removed]" &&
      post.selftext !== "[deleted]"
        ? post.selftext.replace(/\s+/g, " ").trim().slice(0, 320) || null
        : null;

    const createdUtc = typeof post.created_utc === "number" ? post.created_utc : null;

    out.push({
      title: title.slice(0, 300),
      source: meta.canonical,
      category: classifyCategory(title, meta.category),
      url,
      author: typeof post.author === "string" ? post.author : null,
      thumbnail_url: thumb,
      summary: selftext,
      created_utc: createdUtc,
    });
  }
  return out;
}

export function candidatesToRadarItems(candidates: BrowserRadarCandidate[]): RadarItem[] {
  return candidates.map((c, idx) => ({
    id: `live-reddit-${idx}-${c.url}`,
    title: c.title,
    source: c.source,
    category: c.category,
    url: c.url,
    author: c.author,
    thumbnail_url: c.thumbnail_url,
    summary: c.summary,
    published_at: c.created_utc
      ? new Date(c.created_utc * 1000).toISOString()
      : new Date().toISOString(),
    is_dismissed: false,
    is_saved: false,
  }));
}

export async function fetchLatestRedditFromBrowser(
  targetSource = "all"
): Promise<BrowserRadarCandidate[]> {
  if (targetSource !== "all" && !targetSource.startsWith("r/")) return [];
  const subPath = targetSource === "all" ? MULTI_SUB_PATH : targetSource.slice(2);
  const url = `https://www.reddit.com/r/${subPath}/new.json?limit=70&raw_json=1`;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 6000);
  try {
    const resp = await fetch(url, { signal: ctrl.signal, credentials: "omit" });
    if (!resp.ok) return [];
    const json = await resp.json();
    return parseListingJson(json);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export async function searchRedditFromBrowser(
  query: string,
  targetSource = "all"
): Promise<BrowserRadarCandidate[]> {
  const cleanQ = query.trim();
  if (!cleanQ) return [];
  if (targetSource !== "all" && !targetSource.startsWith("r/")) return [];

  const subPath = targetSource === "all" ? MULTI_SUB_PATH : targetSource.slice(2);
  const encodedQ = encodeURIComponent(cleanQ);
  const url = `https://www.reddit.com/r/${subPath}/search.json?q=${encodedQ}&restrict_sr=1&sort=new&limit=100&raw_json=1`;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 6500);
  try {
    const resp = await fetch(url, { signal: ctrl.signal, credentials: "omit" });
    if (!resp.ok) return [];
    const json = await resp.json();
    return filterRelevant(parseListingJson(json), cleanQ);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

const WORDPRESS_SOURCES: Record<string, { base: string; category: string }> = {
  AudioTools: { base: "https://audiotools.me", category: "plugin" },
  Kits4Beats: { base: "https://kits4beats.com", category: "pack" },
};

function stripHtml(raw: string): string {
  return raw
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Busca en las fuentes WordPress (AudioTools y Kits4Beats) desde el navegador
 * del usuario. Kits4Beats bloquea al servidor con Cloudflare (403), pero desde
 * la IP residencial del usuario la API de WordPress suele responder; si no,
 * devuelve [] y el resto de fuentes sigue funcionando.
 */
export async function searchWordPressFromBrowser(
  query: string,
  targetSource = "all"
): Promise<BrowserRadarCandidate[]> {
  const cleanQ = query.trim();
  if (!cleanQ) return [];
  const names =
    targetSource === "all"
      ? Object.keys(WORDPRESS_SOURCES)
      : WORDPRESS_SOURCES[targetSource]
        ? [targetSource]
        : [];
  if (names.length === 0) return [];

  const perSource = await Promise.all(
    names.map(async (name): Promise<BrowserRadarCandidate[]> => {
      const meta = WORDPRESS_SOURCES[name];
      const url =
        `${meta.base}/wp-json/wp/v2/posts?search=${encodeURIComponent(cleanQ)}` +
        `&per_page=25&orderby=relevance&_embed=1&_fields=title,link,date_gmt,date,excerpt,_links,_embedded`;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 6000);
      try {
        const resp = await fetch(url, { signal: ctrl.signal, credentials: "omit" });
        if (!resp.ok) return [];
        const posts = (await resp.json()) as Array<Record<string, unknown>>;
        if (!Array.isArray(posts)) return [];
        const out: BrowserRadarCandidate[] = [];
        for (const post of posts) {
          const title = stripHtml(
            String((post.title as { rendered?: string } | undefined)?.rendered || "")
          ).slice(0, 300);
          const link = String(post.link || "");
          if (!title || !link.startsWith("http")) continue;
          const excerpt = stripHtml(
            String((post.excerpt as { rendered?: string } | undefined)?.rendered || "")
          );
          const embedded = post._embedded as
            | { "wp:featuredmedia"?: Array<{ source_url?: string }> }
            | undefined;
          const thumb = embedded?.["wp:featuredmedia"]?.[0]?.source_url;
          const dateRaw = String(post.date_gmt || post.date || "");
          const created = dateRaw ? Math.floor(new Date(`${dateRaw}Z`).getTime() / 1000) : null;
          out.push({
            title,
            source: name,
            category: classifyCategory(title, meta.category),
            url: link,
            author: name,
            thumbnail_url: thumb?.startsWith("http") ? thumb : null,
            summary: excerpt.slice(0, 320) || null,
            created_utc: created && Number.isFinite(created) ? created : null,
          });
        }
        return out;
      } catch {
        return [];
      } finally {
        clearTimeout(timer);
      }
    })
  );
  return filterRelevant(perSource.flat(), cleanQ);
}
