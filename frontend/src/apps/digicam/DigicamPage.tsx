import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowDown, ArrowLeft, ArrowUp, Copy, Heart, ImagePlus, Pause, Play,
  Save, Sticker, Trash2, X,
} from "lucide-react";
import { EFFECTS, FRAG, VERT, type EffectDef } from "./effects";
import { Button } from "../../core/ui/Button";
import { CatMascot } from "../../core/ui/CatMascot";

// Digicam — módulo separado de MonchiHub: foto/vídeo + looks digicam + stickers.
// Todo en el navegador, sin subir nada, sin marca de agua.

interface Placed { id: string; url: string; x: number; y: number; scale: number; rot: number }
interface LibSticker { id: string; blob: Blob; fav: boolean; ts: number }

// ---------- IndexedDB: biblioteca de stickers ----------
function idb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open("digicam", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("stickers", { keyPath: "id" });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function libAll(): Promise<LibSticker[]> {
  const db = await idb();
  return new Promise((res, rej) => {
    const rq = db.transaction("stickers").objectStore("stickers").getAll();
    rq.onsuccess = () => res((rq.result as LibSticker[]).sort((a, b) => b.ts - a.ts));
    rq.onerror = () => rej(rq.error);
  });
}
async function libPut(s: LibSticker) {
  const db = await idb();
  return new Promise<void>((res, rej) => {
    const rq = db.transaction("stickers", "readwrite").objectStore("stickers").put(s);
    rq.onsuccess = () => res(); rq.onerror = () => rej(rq.error);
  });
}
async function libDel(id: string) {
  const db = await idb();
  return new Promise<void>((res, rej) => {
    const rq = db.transaction("stickers", "readwrite").objectStore("stickers").delete(id);
    rq.onsuccess = () => res(); rq.onerror = () => rej(rq.error);
  });
}

// Quitar fondo sencillo: flood fill desde las esquinas con el color de esquina.
// Fiable con fondos lisos; con fondos complejos se deja tal cual (opción del usuario).
async function removeBackground(file: File): Promise<Blob> {
  const bmp = await createImageBitmap(file);
  const max = 900; const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * k), h = Math.round(bmp.height * k);
  const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
  const ctx = cv.getContext("2d")!; ctx.drawImage(bmp, 0, 0, w, h);
  const img = ctx.getImageData(0, 0, w, h); const d = img.data;
  const corners = [0, (w - 1) * 4, (h - 1) * w * 4, ((h - 1) * w + w - 1) * 4];
  const ref = corners.map((i) => [d[i], d[i + 1], d[i + 2]]);
  const seen = new Uint8Array(w * h); const stack: number[] = [0, w - 1, (h - 1) * w, h * w - 1];
  const tol = 42;
  while (stack.length) {
    const p = stack.pop()!; if (seen[p]) continue; seen[p] = 1;
    const i = p * 4;
    const close = ref.some((c) => Math.abs(d[i] - c[0]) + Math.abs(d[i + 1] - c[1]) + Math.abs(d[i + 2] - c[2]) < tol * 3);
    if (!close) continue;
    d[i + 3] = 0;
    const x = p % w, y = (p / w) | 0;
    if (x > 0) stack.push(p - 1); if (x < w - 1) stack.push(p + 1);
    if (y > 0) stack.push(p - w); if (y < h - 1) stack.push(p + w);
  }
  ctx.putImageData(img, 0, 0);
  return new Promise((res) => cv.toBlob((b) => res(b!), "image/png"));
}

const DATE_COLORS: Record<string, string> = {
  lima: "#b6ff3c", ambar: "#ffb02e", blanco: "#ffffff", naranja: "#ff7a1a",
};

export default function DigicamPage() {
  const [kind, setKind] = useState<"none" | "photo" | "video">("none");
  const [effect, setEffect] = useState<EffectDef>(EFFECTS[2]);
  const [presetIdx, setPresetIdx] = useState(0);
  const [sliders, setSliders] = useState<[number, number, number]>([60, 60, 30]);
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [playing, setPlaying] = useState(false);
  const [dateOn, setDateOn] = useState(true);
  const [dateText, setDateText] = useState(() => {
    const n = new Date();
    return `${String(n.getDate()).padStart(2, "0")}/${String(n.getMonth() + 1).padStart(2, "0")}/${n.getFullYear()}`;
  });
  const [placed, setPlaced] = useState<Placed[]>([]);
  const [selSticker, setSelSticker] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);
  const [lib, setLib] = useState<Array<LibSticker & { url: string }>>([]);
  const [cutBg, setCutBg] = useState(true);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const mediaRef = useRef<{ w: number; h: number; img?: HTMLImageElement }>({ w: 0, h: 0 });
  const stateRef = useRef({ effect, presetIdx, sliders });
  stateRef.current = { effect, presetIdx, sliders };
  const glRef = useRef<{
    gl: WebGLRenderingContext; prog: WebGLProgram; tex: WebGLTexture; prev: WebGLTexture;
    loc: Record<string, WebGLUniformLocation | null>; lastPrev: number;
  } | null>(null);

  const initGL = useCallback(() => {
    if (glRef.current || !canvasRef.current) return glRef.current;
    const gl = canvasRef.current.getContext("webgl", { preserveDrawingBuffer: true })!;
    const sh = (type: number, src: string) => {
      const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog); gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(prog, "aPos");
    gl.enableVertexAttribArray(aPos); gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
    const mkTex = (unit: number) => {
      const t = gl.createTexture()!; gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      return t;
    };
    const tex = mkTex(0); const prev = mkTex(1);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    const loc: Record<string, WebGLUniformLocation | null> = {};
    for (const n of ["uTex", "uPrev", "uMode", "uP", "uQ", "uTime", "uRes"]) loc[n] = gl.getUniformLocation(prog, n);
    gl.uniform1i(loc.uTex, 0); gl.uniform1i(loc.uPrev, 1);
    glRef.current = { gl, prog, tex, prev, loc, lastPrev: 0 };
    return glRef.current;
  }, []);

  const uploadSource = useCallback(() => {
    const g = initGL(); if (!g) return;
    const src: TexImageSource | null =
      kind === "video" ? videoRef.current : mediaRef.current.img ?? null;
    if (!src) return;
    const { gl, tex, prev } = g;
    const now = performance.now();
    if (kind === "video" && now - g.lastPrev > 90) {
      g.lastPrev = now;
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, prev);
      try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src); } catch { /* frame no listo */ }
    }
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex);
    try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src); } catch { /* idem */ }
    if (kind === "photo") {
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, prev);
      try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src); } catch { /* idem */ }
    }
  }, [initGL, kind]);

  const draw = useCallback((eff?: EffectDef, preset?: number, sl?: [number, number, number]) => {
    const g = initGL(); const cv = canvasRef.current; if (!g || !cv) return;
    const st = stateRef.current;
    const e = eff ?? st.effect;
    const p = e.presets[preset ?? st.presetIdx] ?? e.presets[0];
    const s = sl ?? st.sliders;
    const { gl, loc } = g;
    gl.viewport(0, 0, cv.width, cv.height);
    gl.uniform1f(loc.uMode, e.mode);
    gl.uniform3f(loc.uP, s[0] / 100, s[1] / 100, s[2] / 100);
    gl.uniform4f(loc.uQ, p.q[0], p.q[1], p.q[2], p.q[3]);
    gl.uniform1f(loc.uTime, performance.now() / 1000);
    gl.uniform2f(loc.uRes, cv.width, cv.height);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }, [initGL]);

  // Bucle de render: vídeo o efectos con tiempo; foto quieta se redibuja al cambiar.
  useEffect(() => {
    if (kind === "none") return;
    let raf = 0; let alive = true;
    const loop = () => {
      if (!alive) return;
      uploadSource(); draw();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => { alive = false; cancelAnimationFrame(raf); };
  }, [kind, uploadSource, draw]);

  const makeThumbs = useCallback(() => {
    const cv = canvasRef.current; if (!cv) return;
    const W = cv.width, H = cv.height;
    const tw = 120, th = Math.max(60, Math.round((120 * mediaRef.current.h) / Math.max(1, mediaRef.current.w)));
    cv.width = tw; cv.height = th; uploadSource();
    const out: Record<string, string> = {};
    for (const e of EFFECTS) {
      const sl: [number, number, number] = e.presets[0].sliders ??
        [e.sliders[0].def, e.sliders[1].def, e.sliders[2].def];
      draw(e, 0, sl);
      out[e.id] = cv.toDataURL("image/jpeg", 0.7);
    }
    cv.width = W; cv.height = H; uploadSource(); draw();
    setThumbs(out);
  }, [draw, uploadSource]);

  const fitCanvas = useCallback(() => {
    const cv = canvasRef.current; const box = boxRef.current;
    if (!cv || !box || !mediaRef.current.w) return;
    const bw = box.clientWidth, bh = box.clientHeight;
    const ar = mediaRef.current.w / mediaRef.current.h;
    let w = bw, h = bw / ar;
    if (h > bh) { h = bh; w = bh * ar; }
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.style.width = `${w}px`; cv.style.height = `${h}px`;
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  }, []);

  useEffect(() => {
    const onR = () => { fitCanvas(); };
    window.addEventListener("resize", onR);
    const ro = boxRef.current ? new ResizeObserver(onR) : null;
    if (boxRef.current && ro) ro.observe(boxRef.current);
    return () => { window.removeEventListener("resize", onR); ro?.disconnect(); };
  }, [fitCanvas, kind]);

  async function pickMedia(file: File) {
    setMsg(""); setPlaced([]); setSelSticker(null);
    if (file.type.startsWith("video/")) {
      const v = videoRef.current!;
      v.src = URL.createObjectURL(file);
      await new Promise<void>((res) => { v.onloadedmetadata = () => res(); });
      mediaRef.current = { w: v.videoWidth, h: v.videoHeight };
      setKind("video"); setPlaying(false);
      requestAnimationFrame(() => { fitCanvas(); uploadSource(); draw(); makeThumbs(); });
      return;
    }
    let blob: Blob = file;
    const isHeic = /heic|heif/i.test(file.type) || /\.(heic|heif)$/i.test(file.name);
    if (isHeic) {
      setBusy("Convirtiendo la foto del iPhone…");
      try {
        const heic2any = (await import("heic2any")).default as (o: object) => Promise<Blob | Blob[]>;
        const out = await heic2any({ blob: file, toType: "image/jpeg", quality: 0.92 });
        blob = Array.isArray(out) ? out[0] : out;
      } catch { setMsg("No pude convertir esa foto HEIC."); setBusy(""); return; }
      setBusy("");
    }
    const img = new Image();
    img.src = URL.createObjectURL(blob);
    await img.decode();
    mediaRef.current = { w: img.naturalWidth, h: img.naturalHeight, img };
    setKind("photo");
    requestAnimationFrame(() => { fitCanvas(); uploadSource(); draw(); makeThumbs(); });
  }

  function chooseEffect(e: EffectDef) {
    setEffect(e); setPresetIdx(0);
    setSliders(e.presets[0].sliders ?? [e.sliders[0].def, e.sliders[1].def, e.sliders[2].def]);
  }
  function choosePreset(i: number) {
    setPresetIdx(i);
    const p = effect.presets[i];
    if (p.sliders) setSliders(p.sliders);
  }

  // ---------- Exportar ----------
  async function composite(w: number, h: number): Promise<HTMLCanvasElement> {
    const cv = canvasRef.current!;
    const W = cv.width, H = cv.height;
    cv.width = w; cv.height = h; uploadSource(); draw();
    const out = document.createElement("canvas"); out.width = w; out.height = h;
    const ctx = out.getContext("2d")!;
    ctx.drawImage(cv, 0, 0);
    cv.width = W; cv.height = H; uploadSource(); draw();
    if (effect.date && dateOn) {
      ctx.font = `700 ${Math.round(w * 0.045)}px "IBM Plex Mono", monospace`;
      ctx.fillStyle = DATE_COLORS[effect.date];
      ctx.shadowColor = "rgba(0,0,0,.55)"; ctx.shadowBlur = w * 0.006;
      ctx.textAlign = "right";
      ctx.fillText(dateText, w * 0.96, h * 0.955);
      ctx.shadowBlur = 0;
    }
    for (const st of placed) {
      const im = new Image(); im.src = st.url; await im.decode();
      const sw = w * 0.34 * st.scale, sh = sw * (im.naturalHeight / im.naturalWidth);
      ctx.save();
      ctx.translate(st.x * w, st.y * h); ctx.rotate((st.rot * Math.PI) / 180);
      ctx.drawImage(im, -sw / 2, -sh / 2, sw, sh);
      ctx.restore();
    }
    return out;
  }

  async function savePhoto() {
    const { w, h } = mediaRef.current;
    const k = Math.min(1, 2048 / Math.max(w, h));
    setBusy("Guardando…");
    const out = await composite(Math.round(w * k), Math.round(h * k));
    out.toBlob(async (b) => {
      setBusy("");
      if (!b) return;
      const file = new File([b], `digicam-${Date.now()}.jpg`, { type: "image/jpeg" });
      const nav = navigator as Navigator & { canShare?: (d: object) => boolean };
      if (nav.canShare?.({ files: [file] })) {
        try { await navigator.share({ files: [file] }); return; } catch { /* cancelado */ }
      }
      const a = document.createElement("a");
      a.href = URL.createObjectURL(b); a.download = file.name; a.click();
    }, "image/jpeg", 0.92);
  }

  // Vídeo: experimental. Graba el lienzo compuesto en tiempo real con el audio
  // original si el navegador lo expone. MP4 donde se pueda, si no WebM.
  async function saveVideo() {
    const v = videoRef.current!;
    const { w, h } = mediaRef.current;
    const k = Math.min(1, 720 / Math.max(w, h));
    const W = Math.round(w * k / 2) * 2, H = Math.round(h * k / 2) * 2;
    setBusy("Grabando vídeo (experimental)… no cierres");
    const comp = document.createElement("canvas"); comp.width = W; comp.height = H;
    const ctx = comp.getContext("2d")!;
    const stream = comp.captureStream(30);
    try {
      const vs = (v as HTMLVideoElement & { captureStream?: () => MediaStream }).captureStream?.();
      vs?.getAudioTracks().forEach((t) => stream.addTrack(t));
    } catch { /* sin audio */ }
    const mime = ["video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm"]
      .find((m) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m)) ?? "";
    const rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 8_000_000 } : undefined);
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => chunks.push(e.data);
    const done = new Promise<Blob>((res) => { rec.onstop = () => res(new Blob(chunks, { type: mime || "video/webm" })); });
    v.currentTime = 0; await v.play(); setPlaying(true);
    rec.start(250);
    const cv = canvasRef.current!; const OW = cv.width, OH = cv.height;
    cv.width = W; cv.height = H;
    const stickerImgs = await Promise.all(placed.map(async (st) => {
      const im = new Image(); im.src = st.url; await im.decode(); return { st, im };
    }));
    await new Promise<void>((res) => {
      const tick = () => {
        uploadSource(); draw();
        ctx.drawImage(cv, 0, 0, W, H);
        if (effect.date && dateOn) {
          ctx.font = `700 ${Math.round(W * 0.045)}px "IBM Plex Mono", monospace`;
          ctx.fillStyle = DATE_COLORS[effect.date]; ctx.textAlign = "right";
          ctx.fillText(dateText, W * 0.96, H * 0.955);
        }
        for (const { st, im } of stickerImgs) {
          const sw = W * 0.34 * st.scale, sh = sw * (im.naturalHeight / im.naturalWidth);
          ctx.save(); ctx.translate(st.x * W, st.y * H); ctx.rotate((st.rot * Math.PI) / 180);
          ctx.drawImage(im, -sw / 2, -sh / 2, sw, sh); ctx.restore();
        }
        if (v.ended || v.paused) { res(); return; }
        requestAnimationFrame(tick);
      };
      tick();
    });
    rec.stop();
    const blob = await done;
    cv.width = OW; cv.height = OH; setBusy(""); setPlaying(false);
    const ext = blob.type.includes("mp4") ? "mp4" : "webm";
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `digicam-${Date.now()}.${ext}`; a.click();
    setMsg(ext === "mp4" ? "Vídeo guardado en MP4." : "Vídeo guardado en WebM (este navegador no graba MP4).");
  }

  // ---------- Stickers ----------
  const refreshLib = useCallback(async () => {
    const all = await libAll();
    setLib(all.map((s) => ({ ...s, url: URL.createObjectURL(s.blob) })));
  }, []);
  useEffect(() => { void refreshLib(); }, [refreshLib]);

  async function addStickerFile(file: File) {
    setBusy("Preparando sticker…");
    try {
      const blob = cutBg && !/png/i.test(file.type) ? await removeBackground(file) : file;
      await libPut({ id: crypto.randomUUID(), blob, fav: false, ts: Date.now() });
      await refreshLib();
    } catch { setMsg("No pude preparar ese sticker."); }
    setBusy("");
  }

  function placeSticker(url: string) {
    const id = crypto.randomUUID();
    setPlaced((p) => [...p, { id, url, x: 0.5, y: 0.5, scale: 1, rot: 0 }]);
    setSelSticker(id); setSheet(false);
  }

  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ id: string; startDist: number; startAng: number; orig: Placed } | null>(null);

  function stickerPointer(e: React.PointerEvent, st: Placed) {
    const el = e.currentTarget as HTMLElement;
    el.setPointerCapture(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    setSelSticker(st.id);
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      gesture.current = {
        id: st.id,
        startDist: Math.hypot(a.x - b.x, a.y - b.y),
        startAng: Math.atan2(b.y - a.y, b.x - a.x),
        orig: { ...st },
      };
    } else {
      gesture.current = { id: st.id, startDist: 0, startAng: 0, orig: { ...st } };
    }
  }
  function stickerMove(e: React.PointerEvent, st: Placed) {
    if (!pointers.current.has(e.pointerId) || !gesture.current) return;
    const prev = pointers.current.get(e.pointerId)!;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const box = boxRef.current!.getBoundingClientRect();
    const cv = canvasRef.current!.getBoundingClientRect();
    if (pointers.current.size === 2 && gesture.current.startDist > 0) {
      const [a, b] = [...pointers.current.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      const o = gesture.current.orig;
      setPlaced((p) => p.map((s) => s.id === st.id ? {
        ...s,
        scale: Math.min(4, Math.max(0.15, o.scale * (dist / gesture.current!.startDist))),
        rot: o.rot + ((ang - gesture.current!.startAng) * 180) / Math.PI,
      } : s));
    } else if (pointers.current.size === 1) {
      const dx = (e.clientX - prev.x) / cv.width, dy = (e.clientY - prev.y) / cv.height;
      void box;
      setPlaced((p) => p.map((s) => s.id === st.id
        ? { ...s, x: Math.min(1.1, Math.max(-0.1, s.x + dx)), y: Math.min(1.1, Math.max(-0.1, s.y + dy)) } : s));
    }
  }
  function stickerUp(e: React.PointerEvent) {
    pointers.current.delete(e.pointerId);
    if (pointers.current.size === 0) gesture.current = null;
  }

  const sel = placed.find((s) => s.id === selSticker);
  const libShown = lib.filter((s) => !search || (s.fav && "favorito".includes(search.toLowerCase())))
    .sort((a, b) => Number(b.fav) - Number(a.fav) || b.ts - a.ts);

  return (
    <div className="yt-enter mx-auto flex h-[calc(100dvh-104px-env(safe-area-inset-bottom,0px))] w-full max-w-[640px] flex-col bg-[var(--bg)] text-[var(--text)]">
      {/* Cabecera mínima */}
      <div className="flex items-center justify-between gap-3 px-4 pt-4 pb-2">
        <div className="flex min-w-0 items-center gap-3">
          <CatMascot variant="camara" size={54} className="shrink-0" />
          <div className="min-w-0">
            <h1 className="yt-h1">Digicam</h1>
            <p className="mt-0.5 text-[13px] text-[var(--label-2)]">
              {kind === "video" ? "Vídeo" : kind === "photo" ? "Foto" : "Looks digicam, sin marca de agua"}
            </p>
          </div>
        </div>
        <Link to="/" className="yt-pill-btn shrink-0" aria-label="Volver al hub">
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Hub</span>
        </Link>
      </div>

      {/* Vista previa, siempre visible */}
      <div ref={boxRef} className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden px-2"
        onPointerDown={(e) => { if (e.target === e.currentTarget) setSelSticker(null); }}>
        {kind === "none" ? (
          <label className="yt-group flex cursor-pointer flex-col items-center gap-3 px-8 py-10 text-center">
            <ImagePlus size={36} className="text-[var(--label-2)]" />
            <span className="text-[15px] font-[700] tracking-[-0.01em]">Elige una foto o un vídeo</span>
            <span className="yt-sub">Looks digicam, fecha y stickers. Sin marca de agua.</span>
            <input type="file" accept="image/*,video/*,.heic,.heif" className="hidden"
              onChange={(e) => e.target.files?.[0] && void pickMedia(e.target.files[0])} />
          </label>
        ) : (
          <div className="relative" style={{ lineHeight: 0 }}>
            <canvas ref={canvasRef} className="rounded-[16px]" />
            {effect.date && dateOn && (
              <div className="pointer-events-none absolute right-[4%] bottom-[4.5%] font-mono font-bold"
                style={{ color: DATE_COLORS[effect.date], fontSize: "clamp(13px,4.5vw,22px)", textShadow: "0 1px 4px rgba(0,0,0,.55)" }}>
                {dateText}
              </div>
            )}
            {placed.map((st) => (
              <img key={st.id} src={st.url} alt="" draggable={false}
                onPointerDown={(e) => stickerPointer(e, st)}
                onPointerMove={(e) => stickerMove(e, st)}
                onPointerUp={stickerUp} onPointerCancel={stickerUp}
                className="absolute touch-none select-none"
                style={{
                  left: `${st.x * 100}%`, top: `${st.y * 100}%`, width: `${34 * st.scale}%`,
                  transform: `translate(-50%,-50%) rotate(${st.rot}deg)`,
                  outline: selSticker === st.id ? "2px dashed #ffffff" : "none", outlineOffset: 4,
                }} />
            ))}
          </div>
        )}
        <video ref={videoRef} className="hidden" playsInline loop
          onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} />
        {busy && (
          <div className="absolute inset-x-0 top-2 mx-auto w-fit rounded-full border border-[var(--border)] bg-[rgba(28,28,30,0.94)] px-4 py-2 text-[13px] backdrop-blur-[14px]">{busy}</div>
        )}
      </div>

      {kind !== "none" && (
        <>
          {/* Herramientas del sticker seleccionado */}
          {sel && (
            <div className="flex items-center justify-center gap-2 px-4 pb-1">
              {[
                { icon: Copy, label: "Duplicar", fn: () => { const id = crypto.randomUUID();
                    setPlaced((p) => [...p, { ...sel, id, x: sel.x + 0.06, y: sel.y + 0.06 }]); setSelSticker(id); } },
                { icon: ArrowUp, label: "Al frente", fn: () => setPlaced((p) => [...p.filter((s) => s.id !== sel.id), sel]) },
                { icon: ArrowDown, label: "Atrás", fn: () => setPlaced((p) => [sel, ...p.filter((s) => s.id !== sel.id)]) },
                { icon: Trash2, label: "Borrar", fn: () => { setPlaced((p) => p.filter((s) => s.id !== sel.id)); setSelSticker(null); } },
              ].map(({ icon: Icon, label, fn }) => (
                <Button key={label} variant="oled" size="sm" onClick={fn}
                  leftIcon={<Icon className="h-4 w-4" />}>
                  {label}
                </Button>
              ))}
            </div>
          )}

          {/* Presets + fecha */}
          <div className="flex gap-2 overflow-x-auto px-4 py-1.5 [scrollbar-width:none]">
            {effect.presets.map((p, i) => (
              <button key={p.name} type="button" onClick={() => choosePreset(i)}
                className="min-h-[44px] shrink-0 rounded-full border px-3.5 text-[13px] font-medium"
                style={{
                  backgroundColor: i === presetIdx ? "#fff" : "var(--group)",
                  borderColor: "var(--border)",
                  color: i === presetIdx ? "#000" : "var(--text)",
                }}>
                {p.name}
              </button>
            ))}
            {effect.date && (
              <>
                <button type="button" onClick={() => setDateOn(!dateOn)}
                  className="min-h-[44px] shrink-0 rounded-full border px-3.5 text-[13px] font-medium"
                  style={{
                    backgroundColor: dateOn ? "#fff" : "var(--group)",
                    borderColor: "var(--border)",
                    color: dateOn ? "#000" : "var(--text)",
                  }}>
                  Fecha {dateOn ? "sí" : "no"}
                </button>
                {dateOn && (
                  <input value={dateText} onChange={(e) => setDateText(e.target.value)}
                    className="min-h-[44px] w-32 shrink-0 rounded-full border border-[var(--border)] bg-[var(--fill)] px-3 text-center text-[13px] tabular-nums outline-none focus:border-[rgba(255,255,255,0.42)]" />
                )}
              </>
            )}
          </div>

          {/* Sliders grandes, doble toque = valor por defecto */}
          <div className="space-y-1 px-5 py-1">
            {effect.sliders.map((s, i) => (
              <label key={s.label} className="flex items-center gap-3"
                onDoubleClick={() => setSliders((v) => { const n = [...v] as [number, number, number]; n[i] = s.def; return n; })}>
                <span className="w-28 shrink-0 text-[13px] text-[var(--label-2)]">{s.label}</span>
                <input type="range" min={0} max={100} value={sliders[i]}
                  onChange={(e) => setSliders((v) => { const n = [...v] as [number, number, number]; n[i] = Number(e.target.value); return n; })}
                  className="monchi-range h-11 flex-1"
                  style={{ "--range-fill": `${sliders[i]}%` } as React.CSSProperties} />
                <span className="w-8 text-right text-[13px] tabular-nums text-[var(--label-2)]">{sliders[i]}</span>
              </label>
            ))}
          </div>

          {/* Carril de efectos con tu propio contenido */}
          <div className="flex gap-2.5 overflow-x-auto px-4 py-2 [scrollbar-width:none]">
            {EFFECTS.map((e) => (
              <button key={e.id} onClick={() => chooseEffect(e)} className="w-[68px] shrink-0 text-center">
                {thumbs[e.id]
                  ? <img src={thumbs[e.id]} alt="" className={`h-[68px] w-[68px] rounded-[16px] object-cover ${
                      e.id === effect.id ? "outline-2 outline-white" : "outline-1 outline-[var(--border)]"}`} />
                  : <div className="yt-skel h-[68px] w-[68px] !rounded-[16px]" />}
                <span className={`mt-1 block truncate text-[11px] font-[560] ${e.id === effect.id ? "text-[var(--text)]" : "text-[var(--label-2)]"}`}>
                  {e.name}
                </span>
              </button>
            ))}
          </div>
        </>
      )}

      {msg && <p className="px-4 pb-1 text-center text-[13px] text-[var(--label-2)]">{msg}</p>}

      {/* Barra inferior: siempre en el mismo sitio, zona segura */}
      <div className="flex items-center gap-2 px-3 pt-1.5"
        style={{ paddingBottom: "10px" }}>
        <label className="inline-flex min-h-[48px] cursor-pointer items-center justify-center gap-2 rounded-full border border-[var(--border)] bg-[var(--group)] px-4 text-[13.5px] font-[560] text-[var(--label-2)] transition-all duration-150 select-none active:scale-[0.98]">
          <ImagePlus className="h-[18px] w-[18px]" /> Cambiar
          <input type="file" accept="image/*,video/*,.heic,.heif" className="hidden"
            onChange={(e) => e.target.files?.[0] && void pickMedia(e.target.files[0])} />
        </label>
        {kind === "video" && (
          <button aria-label={playing ? "Pausar" : "Reproducir"}
            onClick={() => { const v = videoRef.current!; if (v.paused) void v.play(); else v.pause(); }}
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--group)] text-[var(--text)] transition-all duration-150 active:scale-[0.98]">
            {playing ? <Pause className="h-[18px] w-[18px]" /> : <Play className="h-[18px] w-[18px]" />}
          </button>
        )}
        <Button variant="oled" size="lg" onClick={() => setSheet(true)} disabled={kind === "none"}
          leftIcon={<Sticker className="h-[18px] w-[18px]" />}>
          Stickers
        </Button>
        <Button variant="primary" size="lg" className="ml-auto" disabled={kind === "none" || !!busy}
          onClick={() => void (kind === "video" ? saveVideo() : savePhoto())}
          leftIcon={<Save className="h-[18px] w-[18px]" />}>
          Guardar
        </Button>
      </div>
      {kind === "video" && (
        <p className="px-4 pb-2 text-center text-[11px] text-[var(--label-3)]">
          Guardar vídeo es experimental: graba en tiempo real con el audio original.
        </p>
      )}

      {/* Hoja de stickers */}
      {sheet && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/60" onClick={() => setSheet(false)}>
          <div className="max-h-[78dvh] w-full overflow-y-auto rounded-t-[20px] border-t border-[var(--border)] bg-[var(--surface)] px-4 pt-3"
            style={{ paddingBottom: "max(18px, env(safe-area-inset-bottom))" }}
            onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-center gap-3">
              <h2 className="text-[17px] font-[700] tracking-[-0.02em]">Tus stickers</h2>
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar…"
                className="min-h-[44px] min-w-0 flex-1 rounded-full border border-[var(--border)] bg-[var(--fill)] px-3.5 text-[13.5px] outline-none placeholder:text-[var(--label-3)] focus:border-[rgba(255,255,255,0.42)]" />
              <Button variant="oled" size="icon" aria-label="Cerrar" onClick={() => setSheet(false)}>
                <X className="h-4 w-4" />
              </Button>
            </div>
            <label className="mb-3 flex min-h-[48px] items-center justify-between rounded-[16px] border border-[var(--border)] bg-[var(--group)] px-4 text-[14px] font-[560]">
              Quitar el fondo al subir
              <input type="checkbox" checked={cutBg} onChange={(e) => setCutBg(e.target.checked)}
                className="h-6 w-6 accent-white" />
            </label>
            <div className="grid grid-cols-4 gap-2.5">
              <label className="flex aspect-square cursor-pointer flex-col items-center justify-center gap-1 rounded-[16px] border border-dashed border-[var(--border-hi)] bg-[var(--group)] text-xs text-[var(--label-2)]">
                <ImagePlus size={24} className="text-[var(--label-2)]" /> Subir
                <input type="file" accept="image/*,.heic,.heif" className="hidden"
                  onChange={(e) => e.target.files?.[0] && void addStickerFile(e.target.files[0])} />
              </label>
              {libShown.map((s) => (
                <div key={s.id} className="relative aspect-square rounded-[16px] border border-[var(--border)] bg-[var(--group)] p-1.5">
                  <button onClick={() => placeSticker(s.url)} className="h-full w-full">
                    <img src={s.url} alt="" className="h-full w-full object-contain" />
                  </button>
                  <button aria-label="Favorito"
                    onClick={() => void libPut({ id: s.id, blob: s.blob, fav: !s.fav, ts: s.ts }).then(refreshLib)}
                    className="absolute top-1 left-1 flex h-7 w-7 items-center justify-center rounded-full bg-black/50">
                    <Heart size={14} className={s.fav ? "fill-white text-white" : "text-white"} />
                  </button>
                  <button aria-label="Borrar de la biblioteca"
                    onClick={() => void libDel(s.id).then(refreshLib)}
                    className="absolute top-1 right-1 flex h-7 w-7 items-center justify-center rounded-full bg-black/50">
                    <Trash2 size={14} className="text-white" />
                  </button>
                </div>
              ))}
            </div>
            {lib.length === 0 && (
              <p className="py-4 text-center text-[13px] text-[var(--label-2)]">
                Sube tu primer sticker: un PNG con transparencia o una foto y le quitamos el fondo.
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
