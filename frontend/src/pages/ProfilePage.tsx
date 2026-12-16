import { useState } from "react";
import { Check } from "lucide-react";
import { AlertBanner, Button, CatMascot, Input, SurfaceCard } from "../core/ui";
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
    <main className="yt-enter yt-safe-x mx-auto w-full max-w-[760px] px-4 pt-4 pb-10 sm:px-6">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <div className="yt-eyebrow break-all">Tu cuenta · @{user.username}</div>
          <h1 className="yt-h1 mt-1">Perfil</h1>
          <p className="yt-sub mt-1.5">
            Misma cuenta en todo MonchiHub · Rol: {user.role || "producer"}
          </p>
        </div>
        <CatMascot variant="idle" size={68} className="shrink-0" />
      </div>

      {/* Almacenamiento */}
      <div className="yt-group-label mt-6 mb-2 flex-wrap px-1">
        <span>Almacenamiento en la nube</span>
        <span className="yt-hint tabular-nums">
          {formatBytes(used)} / {formatBytes(quota)} ({pct}%)
        </span>
      </div>
      <SurfaceCard padding="md">
        <div className="h-[7px] w-full overflow-hidden rounded-full bg-[var(--fill-2)]">
          <div
            className="h-full rounded-full bg-[#ffffff] transition-all duration-300"
            style={{ width: `${pct}%` }}
          />
        </div>
      </SurfaceCard>

      {error && (
        <div className="mt-4">
          <AlertBanner tone="error">{error}</AlertBanner>
        </div>
      )}

      {/* Redes sociales */}
      <div className="yt-group-label mt-6 mb-2 px-1">
        <span>Redes y enlaces</span>
        <span className="yt-hint">Opcionales</span>
      </div>
      <SurfaceCard padding="md">
        <form onSubmit={(e) => void handleSave(e)} className="space-y-3.5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Input
              type="text"
              label="Instagram"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="next"
              value={instagram}
              onChange={(e) => setInstagram(e.target.value)}
              placeholder="@usuario"
            />
            <Input
              type="text"
              label="TikTok"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="next"
              value={tiktok}
              onChange={(e) => setTiktok(e.target.value)}
              placeholder="@usuario"
            />
            <Input
              type="url"
              label="SoundCloud"
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="next"
              value={soundcloud}
              onChange={(e) => setSoundcloud(e.target.value)}
              placeholder="https://soundcloud.com/..."
            />
            <Input
              type="url"
              label="Spotify"
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              enterKeyHint="next"
              value={spotify}
              onChange={(e) => setSpotify(e.target.value)}
              placeholder="https://open.spotify.com/..."
            />
          </div>
          <Input
            type="url"
            label="YouTube"
            inputMode="url"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="done"
            value={youtube}
            onChange={(e) => setYoutube(e.target.value)}
            placeholder="https://youtube.com/@..."
          />
          <div className="flex flex-wrap items-center justify-end gap-3 pt-1">
            {savedOk && (
              <span className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-[var(--ok)]">
                <Check className="h-3.5 w-3.5" /> Guardado
              </span>
            )}
            <Button type="submit" variant="primary" size="md" loading={saving} className="w-full sm:w-auto">
              {saving ? "Guardando..." : "Guardar perfil"}
            </Button>
          </div>
        </form>
      </SurfaceCard>

      {/* Cambiar contraseña */}
      <div className="yt-group-label mt-6 mb-2 flex items-center justify-between px-1">
        <div className="flex items-center gap-2">
          <span>Seguridad</span>
          <span className="yt-hint">Contraseña de acceso</span>
        </div>
        <CatMascot variant="la_roca" size={40} className="-my-2 shrink-0" />
      </div>
      <SurfaceCard padding="md">
        <form onSubmit={(e) => void handlePassword(e)} className="space-y-3.5">
          {pwMsg && <AlertBanner tone="success">{pwMsg}</AlertBanner>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Input
              type="password"
              required
              label="Contraseña actual"
              autoComplete="current-password"
              enterKeyHint="next"
              value={currentPw}
              onChange={(e) => setCurrentPw(e.target.value)}
              placeholder="••••••••"
            />
            <Input
              type="password"
              required
              minLength={4}
              label="Nueva contraseña"
              autoComplete="new-password"
              enterKeyHint="done"
              value={newPw}
              onChange={(e) => setNewPw(e.target.value)}
              placeholder="Mínimo 4 caracteres"
            />
          </div>
          <div className="flex justify-end pt-1">
            <Button type="submit" variant="secondary" size="md" loading={savingPw} className="w-full sm:w-auto">
              {savingPw ? "Actualizando..." : "Actualizar contraseña"}
            </Button>
          </div>
        </form>
      </SurfaceCard>
    </main>
  );
}

export default ProfilePage;
