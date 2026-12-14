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
  kitsupplyyy: { canonical: "r/kitsupplyyy", category: "drumkit" },
  tradingdrumkits: { canonical: "r/tradingdrumkits", category: "drumkit" },
  freedrumkits: { canonical: "r/freedrumkits", category: "drumkit" },
  loopkits: { canonical: "r/LoopKits", category: "pack" },
  serumpresets: { canonical: "r/SerumPresets", category: "preset" },
  vitalsynth: { canonical: "r/VitalSynth", category: "preset" },
  freevst: { canonical: "r/FreeVST", category: "plugin" },
  audioproductiondeals: { canonical: "r/AudioProductionDeals", category: "plugin" },
};

const MULTI_SUB_PATH =
  "Drumkits+kitsupplyyy+tradingdrumkits+freedrumkits+LoopKits+SerumPresets+VitalSynth+FreeVST+AudioProductionDeals";


// Relevancia: el término debe estar en el título, o en la descripción de
// forma inequívoca. El nombre de la fuente nunca cuenta (buscar "Serum"
// no debe devolver todo r/SerumPresets) y "vital para..." no es Vital.
const AMBIGUOUS = new Set(["vital", "free", "pack", "bank", "loop", "kit", "pro", "audio"]);

// "drum kit" = "drumkit", "hi-hat" = "hihat", "lo-fi" = "lofi", etc.
const COMPOUND_CANON: Array<[RegExp, string]> = [
  [/\bdrum\s*-?\s*kits?\b/g, "drum kit"],
  [/\bhi\s*-?\s*hats?\b/g, "hi hat"],
  [/\blo\s*-?\s*fi\b/g, "lo fi"],
  [/\bboom\s*-?\s*bap\b/g, "boom bap"],
  [/\bone\s*-?\s*shots?\b/g, "one shot"],
  [/\bsample\s*-?\s*packs?\b/g, "sample pack"],
  [/\bloop\s*-?\s*kits?\b/g, "loop kit"],
];

export function canonicalizeText(text: string): string {
  let out = (text || "").toLowerCase().replace(/[-_]/g, " ");
  for (const [pattern, replacement] of COMPOUND_CANON) out = out.replace(pattern, replacement);
  return out.replace(/\s+/g, " ").trim();
}

export function searchQueryVariants(query: string): string[] {
  const clean = query.trim().replace(/\s+/g, " ");
  const canon = canonicalizeText(clean);
  const joined = canon
    .replace(/drum kit/g, "drumkit")
    .replace(/hi hat/g, "hihat")
    .replace(/lo fi/g, "lofi")
    .replace(/boom bap/g, "boombap")
    .replace(/one shot/g, "oneshot")
    .replace(/sample pack/g, "samplepack");
  const out: string[] = [];
  for (const cand of [clean, canon, joined]) {
    if (cand && !out.some((v) => v.toLowerCase() === cand.toLowerCase())) out.push(cand);
  }
  return out.slice(0, 2);
}

function tokenIn(token: string, text: string): boolean {
  const esc = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![a-z0-9])${esc}(?:s|\\d+)?(?![a-z])`, "i").test(canonicalizeText(text));
}

// Alias de artistas underground/rage (espejo del backend): los kits se
// titulan con el nombre corto ("Carti type drum kit") y buscar el
// nombre completo dejaba fuera la mayoría.
export const ARTIST_ALIASES: Record<string, string[]> = {
  "playboi carti": ["carti"],
  carti: ["playboi carti"],
  bleood: ["b l e o o d"],
  rexv2: ["rex v2", "rex"],
  "rex v2": ["rexv2", "rex"],
  "nine vicious": ["9vicious", "9 vicious"],
  "9vicious": ["nine vicious"],
  maajins: ["maajin"],
  osamason: ["osama son"],
  "ken carson": ["kencarson"],
  "destroy lonely": ["lonely"],
  nettspend: ["nett spend"],
  prettifun: ["pretty fun"],
  "izaya tiji": ["tiji"],
  "homixide gang": ["homixide"],
  summrs: ["summrsxo"],
  autumn: ["autumnxo", "twinuzis"],
  kankan: ["kan kan"],
  slump6s: ["slump"],
  midwxst: ["midwest"],
  ericdoa: ["eric doa"],
  yeat: ["yeat type"],
  lucki: ["lucki type"],
  che: ["che type"],
  tana: ["tana type"],
  glaive: ["glaive type"],
  sofaygo: ["faygo"],
  ssgkobe: ["kobe"],
  "d savage": ["dsavage"],
  "young nudy": ["nudy"],
  "metro boomin": ["metro"],
};

export function aliasSearchTerms(query: string): string[] {
  return ARTIST_ALIASES[canonicalizeText(query)] || [];
}

function queryTermSets(query: string): string[][] {
  const base = canonicalizeText(query).split(/[^a-z0-9]+/).filter(Boolean);
  const sets = [base];
  for (const alias of aliasSearchTerms(query)) {
    const toks = canonicalizeText(alias).split(/[^a-z0-9]+/).filter(Boolean);
    // "yeat type" como alias de "yeat" solo sirve de consulta; para
    // relevancia exigiría "type" y descartaría kits válidos.
    const isSuperset = base.length > 0 && base.every((t) => toks.includes(t)) && toks.length > base.length;
    if (toks.length && !isSuperset && !sets.some((x) => x.join(" ") === toks.join(" "))) sets.push(toks);
  }
  return sets.filter((t) => t.length);
}

// Fuentes principales de drum kits primero a igualdad de relevancia.
export const SOURCE_PRIORITY: Record<string, number> = {
  "r/drumkits": 0,
  "r/kitsupplyyy": 1,
  kits4beats: 2,
  audiotools: 3,
  "r/tradingdrumkits": 4,
  "r/freedrumkits": 5,
  "r/loopkits": 6,
  "r/serumpresets": 7,
  "r/vitalsynth": 8,
  "r/freevst": 9,
  "r/audioproductiondeals": 10,
};

export function sourcePriority(source: string): number {
  return SOURCE_PRIORITY[source.toLowerCase()] ?? 50;
}

export function relevanceScore(title: string, summary: string | null, query: string): number | null {
  let best: number | null = null;
  for (const tokens of queryTermSets(query)) {
    const score = relevanceForTokens(title, summary, tokens);
    if (score !== null && (best === null || score < best)) best = score;
    if (best === 0) break;
  }
  return best;
}

function relevanceForTokens(title: string, summary: string | null, tokens: string[]): number | null {
  if (!tokens.length) return null;
  if (tokens.every((t) => tokenIn(t, title))) return 0;
  const body = summary || "";
  // Solo descripción: exige algún token en el título y todos entre
  // título+descripción, para no meter basura que solo menciona el
  // término de pasada en el cuerpo.
  if (!tokens.some((t) => tokenIn(t, title))) {
    // Índice tipo buscador: término solo en la descripción, detrás de
    // título (0) y descripción inequívoca (1); nunca una sola palabra
    // ambigua tipo "vital para...".
    if (tokens.length === 1 && AMBIGUOUS.has(tokens[0])) {
      if (tokens[0] !== "vital") return null;
      if (!/vital\s+(synth|audio|preset|presets|bank|wavetable|wavetables|vst|plugin)|\.vital\b|for vital|vital\s+v?\d/i.test(body)) return null;
    }
    return tokens.every((t) => tokenIn(t, body)) ? 2 : null;
  }
  if (!tokens.every((t) => tokenIn(t, `${title} ${body}`))) return null;
  for (const t of tokens) {
    if (AMBIGUOUS.has(t)) {
      if (t !== "vital" && !tokens.every((x) => AMBIGUOUS.has(x))) continue;
      if (t !== "vital") return null;
      if (!/vital\s+(synth|audio|preset|presets|bank|wavetable|wavetables|vst|plugin)|\.vital\b|for vital|vital\s+v?\d/i.test(`${title} ${body}`)) return null;
    }
  }
  return 1;
}

const NEAR_DUP_STOP = new Set(["free","demo","the","a","an","for","and","style","pack","preset","presets","download","full","version","vol","volume"]);
const NUM_WORDS: Record<string,string> = { one:"1", two:"2", three:"3", four:"4", five:"5" };

function nearTitleTokens(title: string): Set<string> {
  const out = new Set<string>();
  for (const tok of canonicalizeText(title).split(/[^a-z0-9]+/)) {
    if (!tok || NEAR_DUP_STOP.has(tok)) continue;
    out.add(NUM_WORDS[tok] || tok);
  }
  return out;
}

export function isNearDuplicateTitle(
  a: { title: string; source: string },
  b: { title: string; source: string }
): boolean {
  if (a.source.toLowerCase() !== b.source.toLowerCase()) return false;
  const ta = nearTitleTokens(a.title);
  const tb = nearTitleTokens(b.title);
  if (ta.size < 3 || tb.size < 3) return false;
  const nums = (set: Set<string>) => [...set].filter((t) => /^\d+$/.test(t)).sort().join(",");
  if (nums(ta) !== nums(tb)) return false;
  const inter = [...ta].filter((t) => tb.has(t)).length;
  const union = new Set([...ta, ...tb]).size;
  return inter / Math.max(1, union) >= 0.8;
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
    .sort((a, b) => a.score - b.score || sourcePriority(a.c.source) - sourcePriority(b.c.source) || (b.c.created_utc || 0) - (a.c.created_utc || 0))
    .map((x) => x.c);
}

function classifyCategory(title: string, fallback: string): string {
  const t = title.toLowerCase();
  if (/(loop kit|loopkit|sample pack|samplepack)/.test(t)) return "pack";
  if (/(drumkit|drum kit|808|oneshot|one-shot|snare|kick|\bkit\b)/.test(t)) return "drumkit";
  if (/(serum|vital|preset|wavetable|bank|midi)/.test(t)) return "preset";
  if (/(vst|au|plugin|plug-in|freeware|compressor|reverb)/.test(t)) return "plugin";
  if (/(sample pack|loop|loops|stems|samplepack)/.test(t)) return "pack";
  return fallback;
}


function isDeadRedditPost(post: Record<string, unknown>): boolean {
  const author = String(post.author || "").trim().toLowerCase();
  if (!author || author === "[deleted]" || author === "[removed]") return true;
  const selftext = String(post.selftext || "").trim().toLowerCase();
  if (selftext === "[deleted]" || selftext === "[removed]") return true;
  if (post.removed_by_category || post.banned_by || post.removal_reason) return true;
  return Boolean(post.removed || post.spam);
}

function parseListingJson(data: unknown): BrowserRadarCandidate[] {
  const children = (data as { data?: { children?: Array<{ data?: Record<string, unknown> }> } })
    ?.data?.children;
  if (!Array.isArray(children)) return [];

  const out: BrowserRadarCandidate[] = [];
  for (const child of children) {
    const post = child?.data;
    if (!post || post.stickied || isDeadRedditPost(post)) continue;
    const subRaw = String(post.subreddit || "").toLowerCase();
    const meta = SUBREDDIT_META[subRaw];
    if (!meta) continue;

    const title = String(post.title || "").trim();
    if (!title || title === "[deleted]" || title === "[removed]" || isDeadRedditPost(post)) continue;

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
  const timer = setTimeout(() => ctrl.abort(), 4000);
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
  // Variantes pegada/separada ("drumkit" y "drum kit") en paralelo: el
  // índice de Reddit no siempre casa una con la otra.
  // Alias corto primero: es como se titulan los kits ("9vicious",
  // "carti") y la variante que encuentra los hilos si el resto limita.
  const variants: string[] = [];
  for (const cand of [...aliasSearchTerms(cleanQ), ...searchQueryVariants(cleanQ)]) {
    if (!variants.some((v) => v.toLowerCase() === cand.toLowerCase()) && variants.length < 3) {
      variants.push(cand);
    }
  }
  const perVariant = await Promise.all(
    variants.map(async (variant) => {
      const url = `https://www.reddit.com/r/${subPath}/search.json?q=${encodeURIComponent(variant)}&restrict_sr=1&sort=new&limit=100&raw_json=1`;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 4000);
      try {
        const resp = await fetch(url, { signal: ctrl.signal, credentials: "omit" });
        if (!resp.ok) return [];
        return parseListingJson(await resp.json());
      } catch {
        return [];
      } finally {
        clearTimeout(timer);
      }
    })
  );
  return filterRelevant(perVariant.flat(), cleanQ);
}


/**
 * Búsqueda en el archivo histórico de Reddit (PullPush) desde el navegador
 * del usuario. Es la vía que encuentra hilos antiguos tipo "maajins"
 * (2023): la búsqueda en vivo de Arctic Shift por título agota su propio
 * timeout (422) con términos raros, Reddit bloquea el JSON sin sesión y
 * Neon solo guarda novedades recientes. PullPush permite CORS y su
 * archivo cubre esos años; desde la IP del usuario no está limitado como
 * las IP de servidor/agentes. Solo título, subreddits de kits/loops para
 * términos genéricos, en tandas pequeñas para respetar su rate-limit.
 */
const ARCHIVE_SUBS = [
  "Drumkits",
  "kitsupplyyy",
  "tradingdrumkits",
  "freedrumkits",
  "LoopKits",
  "FreeVST",
];

export async function searchArchiveFromBrowser(
  query: string,
  targetSource = "all"
): Promise<BrowserRadarCandidate[]> {
  const cleanQ = query.trim();
  if (!cleanQ) return [];
  if (targetSource !== "all" && !targetSource.startsWith("r/")) return [];
  const canon = canonicalizeText(cleanQ);
  let subs: string[];
  if (targetSource !== "all") {
    subs = [targetSource.slice(2)];
  } else if (canon.includes("serum")) {
    subs = ["SerumPresets", "LoopKits", "Drumkits", "kitsupplyyy"];
  } else if (canon.includes("vital")) {
    subs = ["VitalSynth", "FreeVST"];
  } else {
    subs = ARCHIVE_SUBS;
  }

  const out: BrowserRadarCandidate[] = [];
  const primary = new Set(["drumkits", "kitsupplyyy"]);
  const aliases = aliasSearchTerms(cleanQ);
  // Presupuesto blando de la vía archivo: la vista corta el render a
  // los 6,5 s y descarta lo tardío, así que esta vía debe DEVOLVER
  // lo recogido antes de ese plazo aunque queden trabajos por hacer.
  const startedAt = Date.now();
  const elapsedMs = () => Date.now() - startedAt;

  // Arctic Shift desde el navegador (CORS abierto) para las fuentes
  // principales, alias corto primero. Causa del fallo "nine vicious"
  // sin Reddit: en el servidor Arctic agota su timeout (422) con el
  // nombre completo, se abría el cortocircuito y el alias "9vicious"
  // nunca se intentaba; desde la IP del usuario y con el alias
  // primero, los hilos de r/Drumkits sí entran. Igual para
  // "playboi carti"/"carti", "rexv2"/"rex v2", etc.
  const arcticSubs = subs.filter(
    (sub) => primary.has(sub.toLowerCase()) || targetSource !== "all"
  );
  const arcticTerms = [...aliases.slice(0, 1), cleanQ].filter(
    (t, i, arr) => arr.findIndex((x) => x.toLowerCase() === t.toLowerCase()) === i
  );
  await Promise.all(
    arcticSubs.map(async (sub) => {
      const meta = SUBREDDIT_META[sub.toLowerCase()];
      if (!meta) return;
      // Alias y término completo en paralelo (alias primero en la
      // lista): en serie, dos timeouts de 4 s ya se comían el plazo.
      await Promise.all(
        arcticTerms.map(async (term) => {
        const url =
          `https://arctic-shift.photon-reddit.com/api/posts/search` +
          `?subreddit=${encodeURIComponent(sub)}&title=${encodeURIComponent(term)}` +
          `&limit=25&sort=desc&fields=id,title,url,author,created_utc,subreddit,selftext`;
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 4000);
        try {
          const resp = await fetch(url, { signal: ctrl.signal, credentials: "omit" });
          if (!resp.ok) return; // 422 en una variante no impide la otra
          const json = (await resp.json()) as { data?: Array<Record<string, unknown>> };
          if (!Array.isArray(json.data)) return;
          for (const post of json.data) {
            const title = String(post.title || "").trim();
            if (!title || title === "[deleted]" || title === "[removed]" || isDeadRedditPost(post)) continue;
            const permalink = String(post.permalink || "");
            const id = String(post.id || "");
            const itemUrl = permalink
              ? `https://www.reddit.com${permalink.startsWith("/") ? permalink : `/${permalink}`}`
              : id
                ? `https://www.reddit.com/r/${sub}/comments/${id}/`
                : "";
            if (!itemUrl || out.some((i) => i.url === itemUrl)) continue;
            const selftext =
              typeof post.selftext === "string" &&
              post.selftext !== "[removed]" &&
              post.selftext !== "[deleted]"
                ? post.selftext.replace(/\s+/g, " ").trim().slice(0, 320) || null
                : null;
            out.push({
              title: title.slice(0, 300),
              source: meta.canonical,
              category: classifyCategory(title, meta.category),
              url: itemUrl,
              author: typeof post.author === "string" ? post.author : null,
              thumbnail_url: null,
              summary: selftext,
              created_utc: typeof post.created_utc === "number" ? post.created_utc : null,
            });
          }
        } catch {
          // Una variante caída no tira las demás.
        } finally {
          clearTimeout(timer);
        }
        })
      );
    })
  );

  // PullPush: trabajos con el alias de las fuentes principales
  // PRIMERO (antes iban mezclados en tandas de 3 en paralelo y el
  // rate-limit se llevaba justo el alias), tandas de 2 con pausa y
  // un reintento por trabajo si responde error.
  const jobs: Array<{ sub: string; term: string; size: number }> = [];
  for (const sub of subs) {
    if (primary.has(sub.toLowerCase()) || targetSource !== "all") {
      for (const alias of aliases.slice(0, 1)) jobs.push({ sub, term: alias, size: 50 });
    }
  }
  for (const sub of subs) {
    jobs.push({ sub, term: cleanQ, size: primary.has(sub.toLowerCase()) ? 50 : 25 });
  }
  const runJob = async (
    { sub, term, size }: { sub: string; term: string; size: number },
    attempt = 0
  ): Promise<BrowserRadarCandidate[]> => {
    const meta = SUBREDDIT_META[sub.toLowerCase()];
    if (!meta) return [];
    const url =
      `https://api.pullpush.io/reddit/search/submission/?subreddit=${encodeURIComponent(sub)}` +
      `&title=${encodeURIComponent(term)}&sort=desc&sort_type=created_utc&size=${size}`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4000);
    try {
      const resp = await fetch(url, { signal: ctrl.signal, credentials: "omit" });
      if (!resp.ok) {
        // Reintento solo si aún cabe en el presupuesto de la vía.
        if (attempt === 0 && elapsedMs() < 1500) {
          await new Promise((r) => setTimeout(r, 300));
          return runJob({ sub, term, size }, 1);
        }
        return [];
      }
      const json = (await resp.json()) as { data?: Array<Record<string, unknown>> };
      if (!Array.isArray(json.data)) return [];
      const items: BrowserRadarCandidate[] = [];
      for (const post of json.data) {
        const title = String(post.title || "").trim();
        if (!title || title === "[deleted]" || title === "[removed]" || isDeadRedditPost(post)) continue;
        const permalink = String(post.permalink || "");
        const rawUrl = String(post.url || "");
        const itemUrl = permalink
          ? `https://www.reddit.com${permalink.startsWith("/") ? permalink : `/${permalink}`}`
          : rawUrl.startsWith("http")
            ? rawUrl
            : "";
        if (!itemUrl) continue;
        const selftext =
          typeof post.selftext === "string" &&
          post.selftext !== "[removed]" &&
          post.selftext !== "[deleted]"
            ? post.selftext.replace(/\s+/g, " ").trim().slice(0, 320) || null
            : null;
        items.push({
          title: title.slice(0, 300),
          source: meta.canonical,
          category: classifyCategory(title, meta.category),
          url: itemUrl,
          author: typeof post.author === "string" ? post.author : null,
          thumbnail_url:
            typeof post.thumbnail === "string" && post.thumbnail.startsWith("http")
              ? post.thumbnail
              : null,
          summary: selftext,
          created_utc: typeof post.created_utc === "number" ? post.created_utc : null,
        });
      }
      return items;
    } catch {
      if (attempt === 0 && elapsedMs() < 1500) {
        await new Promise((r) => setTimeout(r, 300));
        return runJob({ sub, term, size }, 1);
      }
      return [];
    } finally {
      clearTimeout(timer);
    }
  };
  for (let i = 0; i < jobs.length; i += 2) {
    // Alias de fuentes principales va en la primera tanda; las
    // siguientes solo si aún pueden devolver antes del plazo de
    // 6,5 s de la vista (una tanda tarda hasta 4 s). Si Arctic ya
    // se comió el presupuesto, se devuelve lo suyo sin PullPush.
    if (i === 0 && elapsedMs() > 4500) break;
    if (i > 0 && elapsedMs() > 2000) break;
    const batch = jobs.slice(i, i + 2);
    const perSub = await Promise.all(batch.map((job) => runJob(job)));
    out.push(...perSub.flat());
    if (i + 2 < jobs.length) await new Promise((r) => setTimeout(r, 300));
  }
  return filterRelevant(out, cleanQ);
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
 * del usuario. Vía principal: API pública de WordPress.com (ambas tienen
 * Jetpack conectado, sin clave y con CORS abierto), que no pasa por el
 * Cloudflare de kits4beats.com que bloquea servidor y navegador en IP de
 * centro de datos. La API directa de cada sitio queda como complemento.
 */
const WORDPRESS_COM_DOMAINS: Record<string, string> = {
  AudioTools: "audiotools.me",
  Kits4Beats: "kits4beats.com",
};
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
      // Variantes: término, término + drum kit y alias corto. Kits4Beats
      // titula muchos kits solo con el nombre corto del artista.
      const terms = [cleanQ];
      if (!/drum|kit|preset|serum|vital|plugin|vst|pack|loop|808|sample/i.test(cleanQ)) {
        terms.push(`${cleanQ} drum kit`);
      }
      for (const alias of aliasSearchTerms(cleanQ).slice(0, 1)) {
        if (!terms.includes(alias)) terms.push(alias);
      }
      const out: BrowserRadarCandidate[] = [];
      // WordPress.com (Jetpack) primero: es la vía que en producción
      // devuelve Kits4Beats cuando el índice y el dominio directo no.
      const wpcomDomain = WORDPRESS_COM_DOMAINS[name];
      if (wpcomDomain) {
        // Término y alias en paralelo: en serie, dos timeouts de 4 s
        // ya superaban el plazo de render de 6,5 s de la vista.
        await Promise.all(
          [cleanQ, ...aliasSearchTerms(cleanQ).slice(0, 1)].map(async (term) => {
          const url =
            `https://public-api.wordpress.com/rest/v1.1/sites/${wpcomDomain}/posts` +
            `?search=${encodeURIComponent(term)}&number=50` +
            `&fields=ID,title,URL,date,excerpt,featured_image`;
          const ctrl = new AbortController();
          const timer = setTimeout(() => ctrl.abort(), 4000);
          try {
            const resp = await fetch(url, { signal: ctrl.signal, credentials: "omit" });
            if (!resp.ok) return;
            const json = (await resp.json()) as { posts?: Array<Record<string, unknown>> };
            for (const post of json.posts || []) {
              const title = stripHtml(String(post.title || "")).slice(0, 300);
              const link = String(post.URL || "");
              if (!title || !link.startsWith("http") || out.some((i) => i.url === link)) continue;
              const dateRaw = String(post.date || "");
              const created = dateRaw ? Math.floor(new Date(dateRaw).getTime() / 1000) : null;
              out.push({
                title,
                source: name,
                category: classifyCategory(title, meta.category),
                url: link,
                author: name,
                thumbnail_url:
                  typeof post.featured_image === "string" && post.featured_image.startsWith("http")
                    ? post.featured_image
                    : null,
                summary: stripHtml(String(post.excerpt || "")).slice(0, 320) || null,
                created_utc: created && Number.isFinite(created) ? created : null,
              });
            }
          } catch {
            // Una variante caída no tira las demás.
          } finally {
            clearTimeout(timer);
          }
          })
        );
      }
      // API directa solo como complemento si WordPress.com no trajo
      // nada: si ya hay resultados, esperar al dominio directo
      // (Cloudflare en Kits4Beats) arriesgaba perderlos por plazo.
      if (out.length === 0) {
        await Promise.all(
          terms.map(async (term) => {
      const url =
        `${meta.base}/wp-json/wp/v2/posts?search=${encodeURIComponent(term)}` +
        `&per_page=50&orderby=relevance&_embed=1&_fields=title,link,date_gmt,date,excerpt,_links,_embedded`;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 4000);
      try {
        const resp = await fetch(url, { signal: ctrl.signal, credentials: "omit" });
        if (!resp.ok) return;
        const posts = (await resp.json()) as Array<Record<string, unknown>>;
        if (!Array.isArray(posts)) return;
        for (const post of posts) {
          const title = stripHtml(
            String((post.title as { rendered?: string } | undefined)?.rendered || "")
          ).slice(0, 300);
          const link = String(post.link || "");
          if (!title || !link.startsWith("http") || out.some((i) => i.url === link)) continue;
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
      } catch {
        // Una variante caída no tira las demás.
      } finally {
        clearTimeout(timer);
      }
          })
        );
      }
      return out;
    })
  );
  return filterRelevant(perSource.flat(), cleanQ);
}
