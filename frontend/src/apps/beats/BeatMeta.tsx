import type { BeatTrack } from "../../lib/types";
import { INSTAGRAM_GLYPH_DATA_URI } from "../../lib/instagramGlyph";

export interface BeatMetaDraft {
  styleTags: string;
  collaborators: string;
  bpm: string;
  musicalKey: string;
}

export const emptyBeatMetaDraft: BeatMetaDraft = {
  styleTags: "",
  collaborators: "",
  bpm: "",
  musicalKey: "",
};

export function draftFromTrack(track: BeatTrack): BeatMetaDraft {
  return {
    styleTags: (track.style_tags ?? []).join(", "),
    collaborators: (track.collaborators_instagram ?? []).map((h) => `@${h}`).join(", "),
    bpm: track.bpm ? String(track.bpm) : "",
    musicalKey: track.musical_key ?? "",
  };
}

export function parseBeatMetaDraft(draft: BeatMetaDraft) {
  const split = (v: string) =>
    v.split(",").map((x) => x.trim()).filter(Boolean);
  const bpmNum = draft.bpm.trim() ? Number(draft.bpm.trim()) : null;
  return {
    style_tags: split(draft.styleTags).map((t) => t.replace(/^#/, "").toLowerCase()),
    collaborators_instagram: split(draft.collaborators).map((h) =>
      h.replace(/^https?:\/\/(www\.)?instagram\.com\//i, "").replace(/^@/, "").replace(/\/$/, "")
    ),
    bpm: bpmNum && Number.isFinite(bpmNum) ? Math.round(bpmNum) : null,
    musical_key: draft.musicalKey.trim() || null,
  };
}

/** BPM de tres cifras en el nombre: «amazing 138», «mango150». Fuera 808 y años. */
export function bpmFromName(name: string): number | null {
  const explicit = name.match(/(?:^|[_\-\s])(\d{2,3})\s*bpm(?:$|[_\-\s.])/i);
  if (explicit) {
    const v = Number(explicit[1]);
    if (v >= 40 && v <= 240) return v;
  }
  let found: number | null = null;
  for (const m of name.matchAll(/(?<!\d)(\d{3})(?!\d)(?!\s*(?:kbps|khz|hz|mb)\b)/gi)) {
    const v = Number(m[1]);
    if (v >= 70 && v <= 200) found = v;
  }
  return found;
}

const inputStyle = {
  backgroundColor: "var(--untitled-bg-surface)",
  borderColor: "var(--untitled-border-subtle)",
  color: "var(--untitled-label-primary)",
} as const;
const inputClass =
  "w-full rounded-[12px] border px-3.5 py-2.5 text-base focus:outline-none sm:text-sm";
const labelClass = "mb-1 block text-xs font-medium text-[var(--untitled-label-secondary)]";

export interface BeatMetaSuggestions {
  tags?: string[];
  collaborators?: string[];
}

function SuggestionChips({
  values,
  selected,
  prefix,
  withInstagram = false,
  onToggle,
}: {
  values: string[];
  selected: Set<string>;
  prefix: string;
  withInstagram?: boolean;
  onToggle: (value: string) => void;
}) {
  const list = [...new Set(values.map((v) => v.trim().replace(/^[@#]/, "")).filter(Boolean))].slice(0, 10);
  if (list.length === 0) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-1.5" aria-label="Ya usados antes">
      {list.map((v) => {
        const on = selected.has(v.toLowerCase());
        return (
          <button
            key={v}
            type="button"
            aria-pressed={on}
            onClick={() => onToggle(v)}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors"
            style={
              on
                ? { backgroundColor: "var(--untitled-label-primary)", borderColor: "transparent", color: "var(--untitled-bg-primary)" }
                : { backgroundColor: "transparent", borderColor: "var(--untitled-border-subtle)", color: "var(--untitled-label-secondary)" }
            }
          >
            {withInstagram ? <InstagramIcon size={15} /> : null}
            {prefix}{v}
          </button>
        );
      })}
    </div>
  );
}

export function BeatMetaFields({
  draft,
  onChange,
  suggestions,
}: {
  draft: BeatMetaDraft;
  onChange: (draft: BeatMetaDraft) => void;
  suggestions?: BeatMetaSuggestions;
}) {
  const set = (patch: Partial<BeatMetaDraft>) => onChange({ ...draft, ...patch });
  const currentTags = parseBeatMetaDraft(draft).style_tags;
  const currentCollabs = parseBeatMetaDraft(draft).collaborators_instagram;
  const toggleTag = (tag: string) => {
    const clean = tag.replace(/^#/, "").toLowerCase();
    const next = currentTags.includes(clean)
      ? currentTags.filter((t) => t !== clean)
      : [...currentTags, clean];
    set({ styleTags: next.join(", ") });
  };
  const toggleCollab = (handle: string) => {
    const clean = handle.replace(/^@/, "");
    const exists = currentCollabs.some((h) => h.toLowerCase() === clean.toLowerCase());
    const next = exists
      ? currentCollabs.filter((h) => h.toLowerCase() !== clean.toLowerCase())
      : [...currentCollabs, clean];
    set({ collaborators: next.map((h) => `@${h}`).join(", ") });
  };
  return (
    <div className="space-y-4">
      <div>
        <label className={labelClass}>Tags de estilo</label>
        <input
          type="text"
          value={draft.styleTags}
          onChange={(e) => set({ styleTags: e.target.value })}
          placeholder="rage, underground, dark"
          autoCapitalize="none"
          style={inputStyle}
          className={inputClass}
        />
        <SuggestionChips
          values={suggestions?.tags ?? []}
          selected={new Set(currentTags)}
          prefix="#"
          onToggle={toggleTag}
        />
        <p className="mt-1 text-[11px] text-[var(--untitled-label-secondary)]">
          Toca uno ya usado o escribe nuevos separados por comas.
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <label className={labelClass}>BPM</label>
          <input
            type="number"
            inputMode="numeric"
            min={40}
            max={240}
            value={draft.bpm}
            onChange={(e) => set({ bpm: e.target.value })}
            placeholder="150"
            style={inputStyle}
            className={inputClass}
          />
        </div>
        <div>
          <label className={labelClass}>Key</label>
          <input
            type="text"
            value={draft.musicalKey}
            onChange={(e) => set({ musicalKey: e.target.value })}
            placeholder="F#m"
            autoCapitalize="characters"
            style={inputStyle}
            className={inputClass}
          />
        </div>
      </div>
      <div>
        <label className={labelClass}>Instagram de colaboradores</label>
        <input
          type="text"
          value={draft.collaborators}
          onChange={(e) => set({ collaborators: e.target.value })}
          placeholder="@productor, @otro"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          style={inputStyle}
          className={inputClass}
        />
        <SuggestionChips
          values={suggestions?.collaborators ?? []}
          selected={new Set(currentCollabs.map((h) => h.toLowerCase()))}
          prefix="@"
          withInstagram
          onToggle={toggleCollab}
        />
        <p className="mt-1 text-[11px] text-[var(--untitled-label-secondary)]">
          Solo colaboradores: tu Instagram sale solo en el visual. Los colaboradores salen en el enlace compartido y en el visual.
        </p>
      </div>
    </div>
  );
}

/** Logo oficial de Instagram (glifo en degradado de Meta), sin redibujar. */
export function InstagramIcon({ size = 22 }: { size?: number }) {
  return (
    <img
      src={INSTAGRAM_GLYPH_DATA_URI}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      className="shrink-0"
      draggable={false}
    />
  );
}

/** Colaboradores como pastillas tipo tag: solo logo Instagram + @usuario. */
export function CollaboratorsBox({
  handles,
  compact = false,
}: {
  handles?: string[] | null;
  compact?: boolean;
}) {
  const list = (handles ?? []).filter(Boolean);
  if (list.length === 0) return null;
  return (
    <span
      className="inline-flex flex-wrap items-center gap-1.5"
      onClick={(e) => e.stopPropagation()}
    >
      {list.map((h) => (
        <a
          key={h}
          href={`https://instagram.com/${h}`}
          target="_blank"
          rel="noopener noreferrer"
          className={`inline-flex items-center gap-1.5 rounded-full border font-medium text-[var(--untitled-label-primary)] ${
            compact ? "px-2 py-0.5 text-[11px]" : "min-h-[36px] px-3 py-1.5 text-[13px]"
          }`}
          style={{
            backgroundColor: "var(--untitled-bg-surface)",
            borderColor: "var(--untitled-border-subtle)",
          }}
          aria-label={`Instagram de @${h}`}
        >
          <InstagramIcon size={compact ? 14 : 17} />
          <span>@{h}</span>
        </a>
      ))}
    </span>
  );
}

export function BeatTagChips({ track }: { track: BeatTrack }) {
  const tags = track.style_tags ?? [];
  if (tags.length === 0) return null;
  return (
    <span className="flex flex-wrap gap-1.5">
      {tags.map((t) => (
        <span
          key={t}
          className="rounded-full border px-2 py-0.5 text-[11px] text-[var(--untitled-label-secondary)]"
          style={{ borderColor: "var(--untitled-border-subtle)" }}
        >
          #{t}
        </span>
      ))}
    </span>
  );
}
