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

export async function reverseVideoNativeDesktop(
  blob: Blob,
  opts?: { startSec?: number; durationSec?: number; stagedPath?: string | null }
): Promise<Blob | null> {
  const inv = getTauriInvoke();
  if (!inv) return null;
  const ts = Date.now();
  let ownInPath: string | null = null;
  let outPath: string | null = null;
  try {
    let inPath = opts?.stagedPath ?? null;
    if (!inPath) {
      ownInPath = await stageBlobToTempFile(blob, `rev_in_${ts}.mp4`);
      inPath = ownInPath;
    }
    const res = await inv<{ outPath: string; sizeBytes: number }>("reverse_video_native", {
      videoPath: inPath,
      videoBase64: null,
      startSec: opts?.startSec ?? null,
      durationSec: opts?.durationSec ?? null,
    });
    outPath = res.outPath;
    return await readTempFileToBlob(res.outPath, "video/mp4");
  } finally {
    await Promise.all([deleteTempFile(ownInPath), deleteTempFile(outPath)]);
  }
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
  codec: "h264" | "mpeg4" = "mpeg4"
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
  let stagedPath: string | null = null;
  try {
    stagedPath = await stageBlobToTempFile(blob, `export_${Date.now()}.mp4`);
    return await inv<string>("save_mp4_native", {
      mp4Path: stagedPath,
      mp4Base64: null,
      suggestedName,
      reencodeGpu,
    });
  } finally {
    await deleteTempFile(stagedPath);
  }
}

export async function pickExportFolderDesktop(): Promise<string | null> {
  const inv = getTauriInvoke();
  if (!inv) return null;
  try {
    return await inv<string>("pick_export_folder_native");
  } catch {
    return null;
  }
}

export async function saveMp4ToFolderDesktop(
  blob: Blob,
  folderPath: string,
  fileName: string,
  reencodeGpu = false
): Promise<string | null> {
  const inv = getTauriInvoke();
  if (!inv) return null;
  let stagedPath: string | null = null;
  try {
    stagedPath = await stageBlobToTempFile(blob, `batch_${Date.now()}.mp4`);
    return await inv<string>("save_mp4_to_folder_native", {
      mp4Path: stagedPath,
      folderPath,
      fileName,
      reencodeGpu,
    });
  } finally {
    await deleteTempFile(stagedPath);
  }
}

export interface NativeDepthStripResult {
  width: number;
  height: number;
  modelUsed: string;
  frames: Uint8Array[];
}

export async function computeDepthNativeDesktop(
  blob: Blob,
  kind: "video" | "image",
  fps = 10,
  durationSec?: number
): Promise<NativeDepthStripResult | null> {
  const inv = getTauriInvoke();
  if (!inv) return null;
  const ts = Date.now();
  let inPath: string | null = null;
  let outPath: string | null = null;
  try {
    inPath = await stageBlobToTempFile(
      blob,
      `depth_in_${ts}.${kind === "image" ? "png" : "mp4"}`
    );
    const res = await inv<{
      width: number;
      height: number;
      model_used: string;
      frame_count?: number;
      out_path?: string | null;
      frames_b64: string[];
    }>("compute_depth_native", {
      inputPath: inPath,
      inputBase64: null,
      kind,
      fps,
      durationSec: durationSec ?? null,
    });

    const frameSize = res.width * res.height;
    let frames: Uint8Array[];
    if (res.out_path) {
      outPath = res.out_path;
      const binBlob = await readTempFileToBlob(res.out_path, "application/octet-stream");
      const allBytes = new Uint8Array(await binBlob.arrayBuffer());
      const count = res.frame_count ?? Math.floor(allBytes.length / frameSize);
      frames = [];
      for (let i = 0; i < count; i++) {
        const start = i * frameSize;
        if (start + frameSize <= allBytes.length) {
          frames.push(allBytes.subarray(start, start + frameSize));
        }
      }
    } else {
      frames = res.frames_b64.map((b64) => {
        const bin = atob(b64);
        const out = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) {
          out[i] = bin.charCodeAt(i);
        }
        return out;
      });
    }

    return {
      width: res.width,
      height: res.height,
      modelUsed: res.model_used,
      frames,
    };
  } finally {
    await Promise.all([deleteTempFile(inPath), deleteTempFile(outPath)]);
  }
}

export async function downloadYoutubeMp4Desktop(
  url: string
): Promise<{ filename: string; blob: Blob; sizeBytes: number } | null> {
  const inv = getTauriInvoke();
  if (!inv) return null;
  const res = await inv<{
    filename: string;
    out_path?: string | null;
    mp4_base64: string;
    size_bytes: number;
  }>("download_youtube_mp4_native", { url });
  if (res.out_path) {
    try {
      const blob = await readTempFileToBlob(res.out_path, "video/mp4");
      return {
        filename: res.filename,
        blob,
        sizeBytes: res.size_bytes,
      };
    } finally {
      await deleteTempFile(res.out_path);
    }
  }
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

const IPC_CHUNK_BYTES = 3 * 1024 * 1024; // 3 MB por trozo: evita picos de 800MB–1GB de RAM

export async function stageBlobToTempFile(blob: Blob, fileName: string): Promise<string> {
  const inv = getTauriInvoke();
  if (!inv) throw new Error("Solo disponible en escritorio Windows");
  let offset = 0;
  let stagedPath = "";
  let first = true;
  while (offset < blob.size) {
    const slice = blob.slice(offset, offset + IPC_CHUNK_BYTES);
    const ab = await slice.arrayBuffer();
    const b64 = bytesToBase64(new Uint8Array(ab));
    stagedPath = await inv<string>("write_temp_media_chunk", {
      fileName,
      chunkBase64: b64,
      reset: first,
    });
    first = false;
    offset += slice.size;
  }
  return stagedPath;
}

async function readTempFileToBlob(path: string, mime = "video/mp4"): Promise<Blob> {
  const inv = getTauriInvoke();
  if (!inv) throw new Error("Solo disponible en escritorio Windows");
  const parts: Uint8Array[] = [];
  let offset = 0;
  while (true) {
    const res = await inv<{
      chunkBase64: string;
      bytesRead: number;
      totalSize: number;
      eof: boolean;
    }>("read_temp_media_chunk", {
      path,
      offset,
      length: IPC_CHUNK_BYTES,
    });
    if (res.bytesRead > 0) {
      const bin = atob(res.chunkBase64);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      parts.push(arr);
      offset += res.bytesRead;
    }
    if (res.eof || res.bytesRead === 0) break;
  }
  return new Blob(parts as BlobPart[], { type: mime });
}

export async function deleteTempFile(path: string | null | undefined): Promise<void> {
  if (!path) return;
  const inv = getTauriInvoke();
  if (!inv) return;
  try {
    await inv("delete_temp_media_file", { path });
  } catch {
    /* ignore */
  }
}

export interface DatamoshStudioDesktopParams {
  mode: "cut" | "bloom" | "transfer" | "bpm" | "vectors";
  blobA: Blob;
  stagedPathA?: string | null;
  isImageA?: boolean;
  clipAStartSec?: number;
  clipADurationSec?: number;
  blobB?: Blob | null;
  stagedPathB?: string | null;
  clipBStartSec?: number;
  clipBDurationSec?: number;
  bloomSubtype?: "glide" | "bloom" | "echo";
  atSec?: number;
  durationSec?: number;
  repeatFactor?: number;
  bpm?: number;
  beatDivision?: number;
  vectorStyle?: "gravity" | "amplify" | "vortex" | "invert";
  strength?: number;
  width?: number;
  height?: number;
  previewMode?: boolean;
  onProgress?: (pct: number, stage: string) => void;
}

export async function datamoshStudioNativeDesktop(
  params: DatamoshStudioDesktopParams
): Promise<{ blob: Blob; engine: string } | null> {
  const inv = getTauriInvoke();
  if (!inv) return null;

  const ts = Date.now();
  let ownPathA: string | null = null;
  let ownPathB: string | null = null;
  let outPath: string | null = null;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const tauriEvent = (window as any).__TAURI__?.event;
  let unlisten: (() => void) | null = null;
  if (tauriEvent?.listen && params.onProgress) {
    try {
      unlisten = await tauriEvent.listen(
        "datamosh-progress",
        (ev: { payload?: { pct?: number; stage?: string } }) => {
          if (ev?.payload) {
            params.onProgress?.(ev.payload.pct ?? 50, ev.payload.stage ?? "Procesando datamosh…");
          }
        }
      );
    } catch {
      /* ignore */
    }
  }

  try {
    let pathA = params.stagedPathA ?? null;
    if (!pathA) {
      params.onProgress?.(4, "Preparando Vídeo A…");
      ownPathA = await stageBlobToTempFile(
        params.blobA,
        `mosh_a_${ts}.${params.isImageA ? "png" : "mp4"}`
      );
      pathA = ownPathA;
    }
    let pathB = params.stagedPathB ?? null;
    if (!pathB && params.blobB) {
      params.onProgress?.(10, "Preparando Vídeo B…");
      ownPathB = await stageBlobToTempFile(params.blobB, `mosh_b_${ts}.mp4`);
      pathB = ownPathB;
    }

    const res = await inv<{ outPath: string; sizeBytes: number; engine: string }>(
      "datamosh_studio_native",
      {
        req: {
          mode: params.mode,
          clipAPath: pathA,
          clipAIsImage: Boolean(params.isImageA),
          clipAStartSec: params.clipAStartSec ?? null,
          clipADurationSec: params.clipADurationSec ?? null,
          clipBPath: pathB,
          clipBStartSec: params.clipBStartSec ?? null,
          clipBDurationSec: params.clipBDurationSec ?? null,
          bloomSubtype: params.bloomSubtype ?? "bloom",
          atSec: params.atSec ?? 0.5,
          durationSec: params.durationSec ?? 2.0,
          repeatFactor: params.repeatFactor ?? 4,
          bpm: params.bpm ?? 140,
          beatDivision: params.beatDivision ?? 1,
          vectorStyle: params.vectorStyle ?? "gravity",
          strength: params.strength ?? 65,
          width: params.width ?? 1080,
          height: params.height ?? 1920,
          previewMode: Boolean(params.previewMode),
        },
      }
    );

    outPath = res.outPath;
    params.onProgress?.(94, "Cargando MP4 datamoshed…");
    const blob = await readTempFileToBlob(res.outPath, "video/mp4");
    params.onProgress?.(100, "Datamosh real listo");
    return { blob, engine: res.engine };
  } finally {
    if (unlisten) unlisten();
    await Promise.all([
      deleteTempFile(ownPathA),
      deleteTempFile(ownPathB),
      deleteTempFile(outPath),
    ]);
  }
}

