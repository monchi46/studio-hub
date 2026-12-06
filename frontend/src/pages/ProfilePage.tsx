import { useState } from "react";
import { HardDrive, KeyRound, Save, UserCheck } from "lucide-react";
import { AlertBanner, Button, OledDisplay, SurfaceCard } from "../core/ui";
import { changeUserPassword, updateUserProfile } from "../lib/api";
import type { User } from "../lib/types";

function formatMB(bytes: number): string {
  if (!bytes) return "0 MB";
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function ProfilePage({
  user,
  onUserUpdated,
}: {
  user: User;
  onUserUpdated: (u: User) => void;
}) {
  const [ig, setIg] = useState(user.instagram_handle || "");
  const [tiktok, setTiktok] = useState(user.tiktok_handle || "");
  const [soundcloud, setSoundcloud] = useState(user.soundcloud_url || "");
  const [spotify, setSpotify] = useState(user.spotify_url || "");
  const [youtube, setYoutube] = useState(user.youtube_url || "");
  const [savingProfile, setSavingProfile] = useState(false);

  const [currentPw, setCurrentPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [savingPw, setSavingPw] = useState(false);

  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const used = user.storage_used_bytes ?? 0;
  const quota = user.storage_quota_bytes ?? 2147483648;
  const pct = Math.min(100, Math.round((used / Math.max(1, quota)) * 100));

  async function handleSaveProfile(e: React.FormEvent) {
    e.preventDefault();
    setSavingProfile(true);
    setNotice(null);
    setError(null);
    try {
      const updated = await updateUserProfile({
        instagram_handle: ig || null,
        tiktok_handle: tiktok || null,
        soundcloud_url: soundcloud || null,
        spotify_url: spotify || null,
        youtube_url: youtube || null,
      });
      onUserUpdated(updated);
      setNotice("Perfil actualizado correctamente.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo actualizar el perfil");
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setSavingPw(true);
    setNotice(null);
    setError(null);
    try {
      const res = await changeUserPassword(currentPw, newPw);
      setCurrentPw("");
      setNewPw("");
      setNotice(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudo cambiar la contraseña");
    } finally {
      setSavingPw(false);
    }
  }

  return (
    <main className="mx-auto max-w-3xl space-y-5 px-4 py-6 sm:px-6">
      <header className="flex items-center gap-3">
        <span className="oled-well flex h-10 w-10 items-center justify-center rounded-lg text-[var(--accent)]">
          <UserCheck className="h-5 w-5" />
        </span>
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
            Perfil de {user.username}
          </h1>
          <p className="text-xs text-[var(--text-secondary)]">
            Cuenta unificada del Hub • Rol: <span className="font-mono">{user.role || "producer"}</span>
          </p>
        </div>
      </header>

      {notice && <AlertBanner tone="success">{notice}</AlertBanner>}
      {error && <AlertBanner tone="error">{error}</AlertBanner>}

      {/* Cuota de almacenamiento */}
      <SurfaceCard padding="md" className="space-y-3">
        <div className="flex items-center justify-between text-xs">
          <span className="flex items-center gap-2 font-medium text-[var(--text-primary)]">
            <HardDrive className="h-4 w-4 text-[var(--accent)]" />
            Almacenamiento en Beats &amp; Masters
          </span>
          <span className="font-mono text-[var(--text-secondary)]">
            {formatMB(used)} / {formatMB(quota)} ({pct}%)
          </span>
        </div>
        <OledDisplay className="h-2.5 overflow-hidden p-0">
          <div
            className="h-full bg-[var(--accent)] transition-all duration-300"
            style={{ width: `${pct}%` }}
          />
        </OledDisplay>
      </SurfaceCard>

      {/* Redes sociales */}
      <SurfaceCard padding="md">
        <h2 className="text-sm font-semibold text-[var(--text-primary)]">Enlaces de Productor</h2>
        <form onSubmit={(e) => void handleSaveProfile(e)} className="mt-4 grid gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs text-[var(--text-secondary)]">Instagram</label>
            <input
              type="text"
              value={ig}
              onChange={(e) => setIg(e.target.value)}
              placeholder="@usuario"
              className="h-9 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-oled)] px-3 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-[var(--text-secondary)]">TikTok</label>
            <input
              type="text"
              value={tiktok}
              onChange={(e) => setTiktok(e.target.value)}
              placeholder="@usuario"
              className="h-9 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-oled)] px-3 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-[var(--text-secondary)]">SoundCloud URL</label>
            <input
              type="url"
              value={soundcloud}
              onChange={(e) => setSoundcloud(e.target.value)}
              placeholder="https://soundcloud.com/..."
              className="h-9 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-oled)] px-3 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-[var(--text-secondary)]">Spotify URL</label>
            <input
              type="url"
              value={spotify}
              onChange={(e) => setSpotify(e.target.value)}
              placeholder="https://open.spotify.com/artist/..."
              className="h-9 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-oled)] px-3 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs text-[var(--text-secondary)]">YouTube URL</label>
            <input
              type="url"
              value={youtube}
              onChange={(e) => setYoutube(e.target.value)}
              placeholder="https://youtube.com/@..."
              className="h-9 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-oled)] px-3 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>
          <div className="sm:col-span-2 flex justify-end pt-1">
            <Button type="submit" variant="primary" size="sm" loading={savingProfile} leftIcon={<Save className="h-3.5 w-3.5" />}>
              Guardar perfil
            </Button>
          </div>
        </form>
      </SurfaceCard>

      {/* Cambiar contraseña */}
      <SurfaceCard padding="md">
        <h2 className="flex items-center gap-2 text-sm font-semibold text-[var(--text-primary)]">
          <KeyRound className="h-4 w-4 text-[var(--accent)]" />
          Cambiar contraseña
        </h2>
        <form onSubmit={(e) => void handleChangePassword(e)} className="mt-4 grid gap-3 sm:grid-cols-2">
          <input
            type="password"
            required
            value={currentPw}
            onChange={(e) => setCurrentPw(e.target.value)}
            placeholder="Contraseña actual"
            className="h-9 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-oled)] px-3 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
          />
          <input
            type="password"
            required
            minLength={4}
            value={newPw}
            onChange={(e) => setNewPw(e.target.value)}
            placeholder="Nueva contraseña (mín. 4)"
            className="h-9 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-oled)] px-3 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
          />
          <div className="sm:col-span-2 flex justify-end">
            <Button type="submit" variant="secondary" size="sm" loading={savingPw}>
              Actualizar contraseña
            </Button>
          </div>
        </form>
      </SurfaceCard>
    </main>
  );
}

export default ProfilePage;
