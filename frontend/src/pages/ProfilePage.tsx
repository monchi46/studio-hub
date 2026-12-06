import { useState } from "react";
import { Check, Moon, Sun } from "lucide-react";
import { BeatsBottomNav } from "../apps/beats/BeatsBottomNav";
import { useBeatsTheme } from "../apps/beats/theme";
import { changeUserPassword, updateUserProfile } from "../lib/api";
import type { User } from "../lib/types";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function ProfilePage({
  user,
  onUserUpdated,
}: {
  user: User;
  onUserUpdated: (u: User) => void;
}) {
  const [theme, setTheme] = useBeatsTheme();
  const [instagram, setInstagram] = useState(user.instagram_handle || "");
  const [tiktok, setTiktok] = useState(user.tiktok_handle || "");
  const [soundcloud, setSoundcloud] = useState(user.soundcloud_url || "");
  const [spotify, setSpotify] = useState(user.spotify_url || "");
  const [youtube, setYoutube] = useState(user.youtube_url || "");
  const [saving, setSaving] = useState(false);
  const [savedOk, setSavedOk] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [currentPw, setCurrentPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [pwMsg, setPwMsg] = useState<string | null>(null);
  const [savingPw, setSavingPw] = useState(false);

  const used = user.storage_used_bytes ?? 0;
  const quota = user.storage_quota_bytes ?? 2147483648;
  const pct = quota > 0 ? Math.min(100, Math.round((used / quota) * 100)) : 0;

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSavedOk(false);
    try {
      const updated = await updateUserProfile({
        instagram_handle: instagram.trim() || null,
        tiktok_handle: tiktok.trim() || null,
        soundcloud_url: soundcloud.trim() || null,
        spotify_url: spotify.trim() || null,
        youtube_url: youtube.trim() || null,
      });
      onUserUpdated(updated);
      setSavedOk(true);
      setTimeout(() => setSavedOk(false), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo guardar");
    } finally {
      setSaving(false);
    }
  }

  async function handlePassword(e: React.FormEvent) {
    e.preventDefault();
    setSavingPw(true);
    setError(null);
    setPwMsg(null);
    try {
      const res = await changeUserPassword(currentPw, newPw);
      setCurrentPw("");
      setNewPw("");
      setPwMsg(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al cambiar contraseña");
    } finally {
      setSavingPw(false);
    }
  }

  return (
    <div className="beats-theme min-h-screen pb-44" data-beats-theme={theme}>
      <header
        className="sticky top-[54px] z-20 border-b border-[var(--beats-hairline)]/30 backdrop-blur-[20px]"
        style={{ backgroundColor: "var(--beats-frost)" }}
      >
        <div className="mx-auto flex h-12 max-w-5xl items-center justify-between px-4">
          <span className="text-[19px] font-semibold text-[var(--beats-ink)]">Perfil</span>
          <span className="text-[13px] text-[var(--beats-slate)]">@{user.username}</span>
        </div>
      </header>

      <main className="mx-auto max-w-2xl px-4 py-10 sm:px-6">
        <h1 className="text-[40px] font-bold tracking-tight text-[var(--beats-ink)]">
          Tu perfil.
        </h1>
        <p className="mt-2 text-[17px] text-[var(--beats-slate)]">
          Misma cuenta del Hub · Rol: {user.role || "producer"}
        </p>

        {/* Apariencia Beats */}
        <section
          className="beats-card mt-8 p-6"
          style={{ backgroundColor: "var(--beats-mist)" }}
        >
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-[17px] font-semibold text-[var(--beats-ink)]">Apariencia</h2>
              <p className="mt-0.5 text-[13px] text-[var(--beats-slate)]">
                Tema visual para Beats &amp; Masters
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setTheme("light")}
                className={theme === "light" ? "beats-pill-blue" : "beats-pill-outline"}
              >
                <Sun className="h-3.5 w-3.5" />
                Claro
              </button>
              <button
                type="button"
                onClick={() => setTheme("dark")}
                className={theme === "dark" ? "beats-pill-blue" : "beats-pill-outline"}
              >
                <Moon className="h-3.5 w-3.5" />
                Oscuro
              </button>
            </div>
          </div>
        </section>

        {/* Almacenamiento */}
        <section
          className="beats-card mt-5 p-6"
          style={{ backgroundColor: "var(--beats-mist)" }}
        >
          <div className="flex items-center justify-between">
            <h2 className="text-[17px] font-semibold text-[var(--beats-ink)]">Almacenamiento</h2>
            <span className="text-[14px] text-[var(--beats-slate)] tabular-nums">
              {formatBytes(used)} / {formatBytes(quota)} ({pct}%)
            </span>
          </div>
          <div
            className="mt-3 h-2.5 w-full overflow-hidden rounded-full"
            style={{ backgroundColor: "var(--beats-control)" }}
          >
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{ width: `${pct}%`, backgroundColor: "var(--beats-accent)" }}
            />
          </div>
        </section>

        {error && (
          <div className="mt-5 rounded-2xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">
            {error}
          </div>
        )}

        {/* Redes sociales */}
        <form
          onSubmit={(e) => void handleSave(e)}
          className="beats-card mt-5 space-y-4 p-6"
          style={{ backgroundColor: "var(--beats-mist)" }}
        >
          <h2 className="text-[17px] font-semibold text-[var(--beats-ink)]">Redes y enlaces</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <input
              type="text"
              value={instagram}
              onChange={(e) => setInstagram(e.target.value)}
              placeholder="Instagram (@usuario)"
              className="rounded-2xl border border-[var(--beats-hairline)] bg-[var(--beats-canvas)] px-4 py-2.5 text-[14px] text-[var(--beats-ink)] focus:border-[var(--beats-accent)] focus:outline-none"
            />
            <input
              type="text"
              value={tiktok}
              onChange={(e) => setTiktok(e.target.value)}
              placeholder="TikTok (@usuario)"
              className="rounded-2xl border border-[var(--beats-hairline)] bg-[var(--beats-canvas)] px-4 py-2.5 text-[14px] text-[var(--beats-ink)] focus:border-[var(--beats-accent)] focus:outline-none"
            />
            <input
              type="url"
              value={soundcloud}
              onChange={(e) => setSoundcloud(e.target.value)}
              placeholder="SoundCloud URL"
              className="rounded-2xl border border-[var(--beats-hairline)] bg-[var(--beats-canvas)] px-4 py-2.5 text-[14px] text-[var(--beats-ink)] focus:border-[var(--beats-accent)] focus:outline-none"
            />
            <input
              type="url"
              value={spotify}
              onChange={(e) => setSpotify(e.target.value)}
              placeholder="Spotify URL"
              className="rounded-2xl border border-[var(--beats-hairline)] bg-[var(--beats-canvas)] px-4 py-2.5 text-[14px] text-[var(--beats-ink)] focus:border-[var(--beats-accent)] focus:outline-none"
            />
          </div>
          <input
            type="url"
            value={youtube}
            onChange={(e) => setYoutube(e.target.value)}
            placeholder="YouTube URL"
            className="w-full rounded-2xl border border-[var(--beats-hairline)] bg-[var(--beats-canvas)] px-4 py-2.5 text-[14px] text-[var(--beats-ink)] focus:border-[var(--beats-accent)] focus:outline-none"
          />
          <div className="flex items-center justify-end gap-3">
            {savedOk && (
              <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-600">
                <Check className="h-3.5 w-3.5" /> Guardado
              </span>
            )}
            <button type="submit" disabled={saving} className="beats-pill-blue">
              {saving ? "Guardando..." : "Guardar perfil"}
            </button>
          </div>
        </form>

        {/* Cambiar contraseña */}
        <form
          onSubmit={(e) => void handlePassword(e)}
          className="beats-card mt-5 space-y-4 p-6"
          style={{ backgroundColor: "var(--beats-mist)" }}
        >
          <h2 className="text-[17px] font-semibold text-[var(--beats-ink)]">Cambiar contraseña</h2>
          {pwMsg && (
            <p className="rounded-xl bg-emerald-50 px-3 py-2 text-xs text-emerald-700">{pwMsg}</p>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <input
              type="password"
              required
              value={currentPw}
              onChange={(e) => setCurrentPw(e.target.value)}
              placeholder="Contraseña actual"
              className="rounded-2xl border border-[var(--beats-hairline)] bg-[var(--beats-canvas)] px-4 py-2.5 text-[14px] text-[var(--beats-ink)] focus:border-[var(--beats-accent)] focus:outline-none"
            />
            <input
              type="password"
              required
              minLength={4}
              value={newPw}
              onChange={(e) => setNewPw(e.target.value)}
              placeholder="Nueva contraseña (mín. 4)"
              className="rounded-2xl border border-[var(--beats-hairline)] bg-[var(--beats-canvas)] px-4 py-2.5 text-[14px] text-[var(--beats-ink)] focus:border-[var(--beats-accent)] focus:outline-none"
            />
          </div>
          <div className="flex justify-end">
            <button type="submit" disabled={savingPw} className="beats-pill-outline">
              {savingPw ? "Actualizando..." : "Actualizar contraseña"}
            </button>
          </div>
        </form>
      </main>

      <BeatsBottomNav />
    </div>
  );
}

export default ProfilePage;
