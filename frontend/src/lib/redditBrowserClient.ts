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
    return parseListingJson(json);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}
