/**
 * Puente entre el Editor React y la app de Windows Monchi Editor (Tauri v2).
 * En el navegador web normal todas las funciones degradan de forma limpia y sin errores.
 */

export interface DesktopCapabilities {
  is_desktop: boolean;
  version: string;
  ffmpeg_available: boolean;
  gpu_encoder: string;
  gpu_label: string;
}

export interface DesktopUpdateInfo {
  has_update: boolean;
  current_version: string;
  latest_version: string;
  download_url: string | null;
  release_url: string | null;
  notes: string;
}

export interface LiveDatamoshSessionInfo {
  ws_url: string;
  width: number;
  height: number;
  codec: string;
  camera: string;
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
  return Boolean(getTauriInvoke()) || import.meta.env.VITE_DESKTOP_EDITOR === "1";
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function base64ToBlob(b64: string, mime = "video/mp4"): Blob {
  const binary = atob(b64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type: mime });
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

export async function checkDesktopUpdates(): Promise<DesktopUpdateInfo | null> {
  const inv = getTauriInvoke();
  if (!inv) return null;
  return await inv<DesktopUpdateInfo>("check_for_updates");
}

export async function installDesktopUpdate(downloadUrl: string): Promise<string | null> {
  const inv = getTauriInvoke();
  if (!inv) return null;
  return await inv<string>("install_update", { downloadUrl });
}

export async function reverseVideoNativeDesktop(blob: Blob): Promise<Blob | null> {
  const inv = getTauriInvoke();
  if (!inv) return null;
  const buf = await blob.arrayBuffer();
  const videoBase64 = bytesToBase64(new Uint8Array(buf));
  const outB64 = await inv<string>("reverse_video_native", { videoBase64 });
  return base64ToBlob(outB64, "video/mp4");
}

export async function listCamerasDesktop(): Promise<string[]> {
  const inv = getTauriInvoke();
  if (!inv) return [];
  try {
    return await inv<string[]>("list_cameras_native");
  } catch {
    return [];
  }
}

export async function listSystemFontsDesktop(): Promise<string[]> {
  const inv = getTauriInvoke();
  if (inv) {
    try {
      return await inv<string[]>("list_system_fonts");
    } catch {
      /* fallback */
    }
  }
  try {
    const w = window as unknown as {
      queryLocalFonts?: () => Promise<Array<{ family: string }>>;
    };
    if (typeof w.queryLocalFonts === "function") {
      const list = await w.queryLocalFonts();
      return Array.from(new Set(list.map((f) => f.family))).sort().slice(0, 150);
    }
  } catch {
    /* ignore */
  }
  return [];
}

export async function startLiveDatamoshDesktop(
  cameraName?: string,
  codec: "h264" | "mpeg4" = "h264"
): Promise<LiveDatamoshSessionInfo | null> {
  const inv = getTauriInvoke();
  if (!inv) return null;
  return await inv<LiveDatamoshSessionInfo>("start_live_datamosh_native", {
    cameraName: cameraName || null,
    codec,
  });
}

export async function setLiveDatamoshControlsDesktop(controls: {
  breaking: boolean;
  stretching: boolean;
  gliding: boolean;
  stretchFactor?: number;
}): Promise<void> {
  const inv = getTauriInvoke();
  if (!inv) return;
  await inv("set_live_datamosh_controls_native", {
    breaking: controls.breaking,
    stretching: controls.stretching,
    gliding: controls.gliding,
    stretchFactor: controls.stretchFactor ?? 4,
  }).catch(() => undefined);
}

export async function cleanLiveDatamoshDesktop(): Promise<void> {
  const inv = getTauriInvoke();
  if (!inv) return;
  await inv("clean_live_datamosh_native").catch(() => undefined);
}

export async function stopLiveDatamoshDesktop(): Promise<void> {
  const inv = getTauriInvoke();
  if (!inv) return;
  await inv("stop_live_datamosh_native").catch(() => undefined);
}

export async function saveMp4NativeDesktop(
  blob: Blob,
  suggestedName: string,
  reencodeGpu = false
): Promise<string | null> {
  const inv = getTauriInvoke();
  if (!inv) return null;
  const buf = await blob.arrayBuffer();
  const mp4Base64 = bytesToBase64(new Uint8Array(buf));
  return await inv<string>("save_mp4_native", {
    mp4Base64,
    suggestedName,
    reencodeGpu,
  });
}

export interface NativeDepthStripResult {
  width: number;
  height: number;
  modelUsed: string;
  frames: Float32Array[];
}

export async function computeDepthNativeDesktop(
  blob: Blob,
  kind: "video" | "image",
  fps = 10,
  durationSec?: number
): Promise<NativeDepthStripResult | null> {
  const inv = getTauriInvoke();
  if (!inv) return null;
  const buf = await blob.arrayBuffer();
  const inputBase64 = bytesToBase64(new Uint8Array(buf));
  const res = await inv<{
    width: number;
    height: number;
    model_used: string;
    frames_b64: string[];
  }>("compute_depth_native", {
    inputBase64,
    kind,
    fps,
    durationSec: durationSec ?? null,
  });

  const frames: Float32Array[] = res.frames_b64.map((b64) => {
    const bin = atob(b64);
    const out = new Float32Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i) / 255;
    }
    return out;
  });

  return {
    width: res.width,
    height: res.height,
    modelUsed: res.model_used,
    frames,
  };
}

export async function downloadYoutubeMp4Desktop(
  url: string
): Promise<{ filename: string; blob: Blob; sizeBytes: number } | null> {
  const inv = getTauriInvoke();
  if (!inv) return null;
  const res = await inv<{
    filename: string;
    mp4_base64: string;
    size_bytes: number;
  }>("download_youtube_mp4_native", { url });
  return {
    filename: res.filename,
    blob: base64ToBlob(res.mp4_base64, "video/mp4"),
    sizeBytes: res.size_bytes,
  };
}

export async function datamoshPacketsNativeDesktop(
  clipABlob: Blob,
  mode: "iframe_drop" | "bloom" | "transfer",
  opts?: { clipBBlob?: Blob | null; bloomFrames?: number }
): Promise<Blob | null> {
  const inv = getTauriInvoke();
  if (!inv) return null;
  const bufA = await clipABlob.arrayBuffer();
  const clipABase64 = bytesToBase64(new Uint8Array(bufA));
  let clipBBase64: string | null = null;
  if (opts?.clipBBlob) {
    const bufB = await opts.clipBBlob.arrayBuffer();
    clipBBase64 = bytesToBase64(new Uint8Array(bufB));
  }
  const res = await inv<{ mp4_base64: string; size_bytes: number }>("datamosh_packets_native", {
    clipABase64,
    clipBBase64,
    mode,
    bloomFrames: opts?.bloomFrames ?? 6,
  });
  return base64ToBlob(res.mp4_base64, "video/mp4");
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
