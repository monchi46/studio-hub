const FINISHES = [
  { id: "sky", bg: "#c8d8e0", fg: "#2e3642" },
  { id: "citrus", bg: "#dddc8c", fg: "#2e3642" },
  { id: "starlight", bg: "#f0e4d3", fg: "#2e3642" },
  { id: "silver", bg: "#e3e4e5", fg: "#2e3642" },
  { id: "blush", bg: "#e8d0d0", fg: "#2e3642" },
  { id: "indigo", bg: "#596680", fg: "#e3e4e5" },
  { id: "midnight", bg: "#2e3642", fg: "#e3e4e5" },
] as const;

export const COVER_FINISHES = FINISHES;

export function finishFor(id: string | undefined | null, finishId?: string | null) {
  if (finishId) {
    const exact = FINISHES.find((f) => f.id === finishId);
    if (exact) return exact;
  }
  let h = 0;
  for (const ch of id ?? "") h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return FINISHES[h % FINISHES.length];
}

export function projectInitials(title: string): string {
  const words = title.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "B";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}
