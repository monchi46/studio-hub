/**
 * Puente ligero entre el Editor React y la app de Windows Monchi Editor (Tauri v2).
 * En el navegador web normal todas las funciones degradan de forma limpia y sin errores.
 */

export interface DesktopCapabilities {
  is_desktop: boolean;
  version: string;
  ffmpeg_available: boolean;
  gpu_encoder: string;
  gpu_label: string;
}

interface TauriInternals {
  invoke?: <T = unknown>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

function getTauriInvoke(): TauriInternals["invoke"] | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { __TAURI_INTERNALS__?: TauriInternals };
  return w.__TAURI_INTERNALS__?.invoke ?? null;
}

export function isMonchiEditorDesktop(): boolean {
  return Boolean(getTauriInvoke());
}

export async function fetchDesktopCapabilities(): Promise<DesktopCapabilities | null> {
  const inv = getTauriInvoke();
  if (!inv) return null;
  try {
    return await inv<DesktopCapabilities>("get_desktop_capabilities");
  } catch {
    return null;
  }
}

export async function saveMp4NativeDesktop(
  blob: Blob,
  suggestedName: string,
  reencodeGpu = false
): Promise<string | null> {
  const inv = getTauriInvoke();
  if (!inv) return null;
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  const mp4_base64 = btoa(binary);
  return await inv<string>("save_mp4_native", {
    mp4Base64: mp4_base64,
    suggestedName,
    reencodeGpu,
  });
}

export async function openExternalUrlDesktop(url: string): Promise<void> {
  const inv = getTauriInvoke();
  if (!inv) {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  try {
    await inv("open_external_url", { url });
  } catch {
    window.open(url, "_blank", "noopener,noreferrer");
  }
}
