import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  DEFAULT_SHADER_ORDER,
  ShaderPresetId,
  VISUAL_SHADERS,
} from "../shaders/visualShaders";

export interface WebGLVisualStudioProps {
  /** Optional external image or video element as texture source; falls back to animated procedural canvas or webcam */
  sourceElement?: HTMLImageElement | HTMLVideoElement | HTMLCanvasElement | null;
  useWebcam?: boolean;
  presets?: ShaderPresetId[];
  onCapture?: (blob: Blob, dataUrl: string, shader: ShaderPresetId) => void;
  onClose?: () => void;
  className?: string;
}

export const WebGLVisualStudio: React.FC<WebGLVisualStudioProps> = ({
  sourceElement = null,
  useWebcam = false,
  presets = DEFAULT_SHADER_ORDER,
  onCapture,
  onClose,
  className = "",
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const glRef = useRef<WebGLRenderingContext | null>(null);
  const programRef = useRef<WebGLProgram | null>(null);
  const textureRef = useRef<WebGLTexture | null>(null);
  const texCoordBufRef = useRef<WebGLBuffer | null>(null);
  const mouseRef = useRef({ x: 0, y: 0 });
  const rafRef = useRef<number | null>(null);

  const [activeIndex, setActiveIndex] = useState(0);
  const [flashing, setFlashing] = useState(false);

  const activeShader = presets[activeIndex] ?? "default";

  // Procedural fallback canvas when no webcam/sourceElement is supplied
  const demoCanvasRef = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const c = document.createElement("canvas");
    c.width = 512;
    c.height = 512;
    demoCanvasRef.current = c;
  }, []);

  // Optional webcam stream
  useEffect(() => {
    if (!useWebcam) return;
    let stream: MediaStream | null = null;
    navigator.mediaDevices
      ?.getUserMedia({ video: { width: 720, height: 720 } })
      .then((s) => {
        stream = s;
        if (videoRef.current) {
          videoRef.current.srcObject = s;
          videoRef.current.play().catch(() => {});
        }
      })
      .catch(() => {});
    return () => {
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [useWebcam]);

  const initShader = useCallback((shaderId: ShaderPresetId) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let gl = glRef.current;
    if (!gl) {
      gl = canvas.getContext("webgl", { preserveDrawingBuffer: true });
      if (!gl) return;
      glRef.current = gl;
    }

    const { vertex, fragment } = VISUAL_SHADERS[shaderId];
    const compile = (src: string, type: number) => {
      const s = gl!.createShader(type);
      if (!s) return null;
      gl!.shaderSource(s, src);
      gl!.compileShader(s);
      if (!gl!.getShaderParameter(s, gl!.COMPILE_STATUS)) {
        gl!.deleteShader(s);
        return null;
      }
      return s;
    };

    const vs = compile(vertex, gl.VERTEX_SHADER);
    const fs = compile(fragment, gl.FRAGMENT_SHADER);
    if (!vs || !fs) return;

    const prog = gl.createProgram();
    if (!prog) return;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      gl.deleteProgram(prog);
      return;
    }

    if (programRef.current) gl.deleteProgram(programRef.current);
    gl.useProgram(prog);
    programRef.current = prog;

    const posLoc = gl.getAttribLocation(prog, "a_position");
    const posBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    );
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

    if (!texCoordBufRef.current) texCoordBufRef.current = gl.createBuffer();
    if (!textureRef.current) {
      textureRef.current = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, textureRef.current);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    }
  }, []);

  useEffect(() => {
    initShader(activeShader);
  }, [activeShader, initShader]);

  useEffect(() => {
    const render = (now: number) => {
      rafRef.current = requestAnimationFrame(render);
      const gl = glRef.current;
      const prog = programRef.current;
      const canvas = canvasRef.current;
      if (!gl || !prog || !canvas) return;

      let texSource: TexImageSource | null = null;
      let srcW = 512;
      let srcH = 512;

      if (useWebcam && videoRef.current && videoRef.current.readyState >= 2) {
        texSource = videoRef.current;
        srcW = videoRef.current.videoWidth || 512;
        srcH = videoRef.current.videoHeight || 512;
      } else if (sourceElement) {
        texSource = sourceElement;
        if (sourceElement instanceof HTMLImageElement) {
          srcW = sourceElement.naturalWidth || 512;
          srcH = sourceElement.naturalHeight || 512;
        } else if (sourceElement instanceof HTMLVideoElement) {
          srcW = sourceElement.videoWidth || 512;
          srcH = sourceElement.videoHeight || 512;
        } else {
          srcW = sourceElement.width;
          srcH = sourceElement.height;
        }
      } else if (demoCanvasRef.current) {
        const dc = demoCanvasRef.current;
        const ctx = dc.getContext("2d");
        if (ctx) {
          const sec = now * 0.001;
          const g = ctx.createLinearGradient(0, 0, 512, 512);
          g.addColorStop(0, `hsl(${(sec * 24) % 360}, 78%, 54%)`);
          g.addColorStop(1, `hsl(${(sec * 24 + 140) % 360}, 80%, 26%)`);
          ctx.fillStyle = g;
          ctx.fillRect(0, 0, 512, 512);
          ctx.beginPath();
          ctx.arc(256 + Math.cos(sec) * 50, 256 + Math.sin(sec * 1.2) * 50, 110, 0, Math.PI * 2);
          ctx.fillStyle = "rgba(255,255,255,0.28)";
          ctx.fill();
        }
        texSource = dc;
      }

      if (!texSource) return;

      const S = 500;
      canvas.width = S;
      canvas.height = S;

      const aspect = srcW / srcH;
      gl.bindTexture(gl.TEXTURE_2D, textureRef.current);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, texSource);

      const texLoc = gl.getAttribLocation(prog, "a_texCoord");
      if (texLoc >= 0 && texCoordBufRef.current) {
        let u0 = 0, u1 = 1, v0 = 0, v1 = 1;
        if (aspect > 1) {
          const m = (1 - 1 / aspect) / 2;
          u0 = m; u1 = 1 - m;
        } else {
          const m = (1 - aspect) / 2;
          v0 = m; v1 = 1 - m;
        }
        gl.bindBuffer(gl.ARRAY_BUFFER, texCoordBufRef.current);
        gl.bufferData(
          gl.ARRAY_BUFFER,
          new Float32Array([u0, v0, u1, v0, u0, v1, u0, v1, u1, v0, u1, v1]),
          gl.STATIC_DRAW
        );
        gl.enableVertexAttribArray(texLoc);
        gl.vertexAttribPointer(texLoc, 2, gl.FLOAT, false, 0, 0);
      }

      const uX = gl.getUniformLocation(prog, "u_mouseX");
      const uY = gl.getUniformLocation(prog, "u_mouseY");
      if (uX) gl.uniform1f(uX, mouseRef.current.x);
      if (uY) gl.uniform1f(uY, mouseRef.current.y);

      gl.viewport(0, 0, S, S);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    };

    rafRef.current = requestAnimationFrame(render);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [sourceElement, useWebcam]);

  const handleCapture = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    setFlashing(true);
    setTimeout(() => setFlashing(false), 550);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.94);
    canvas.toBlob((blob) => {
      if (blob && onCapture) onCapture(blob, dataUrl, activeShader);
    }, "image/jpeg", 0.94);
  }, [activeShader, onCapture]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Enter") handleCapture();
      else if (e.key === "Escape") onClose?.();
      else if (e.key === "ArrowUp") setActiveIndex((i) => (i - 1 + presets.length) % presets.length);
      else if (e.key === "ArrowDown") setActiveIndex((i) => (i + 1) % presets.length);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleCapture, onClose, presets.length]);

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const deadzone = 60;
    if ((x < deadzone && y > rect.height - deadzone) || (x > rect.width - deadzone && y > rect.height - deadzone)) {
      return;
    }
    mouseRef.current = { x: (x / rect.width) * 2 - 1, y: (y / rect.height) * 2 - 1 };
  };

  return (
    <div
      onMouseMove={handleMouseMove}
      className={className}
      style={{
        position: "relative",
        width: "100%",
        height: "100%",
        borderRadius: 16,
        overflow: "hidden",
        background: "#000",
      }}
    >
      <video ref={videoRef} playsInline muted autoPlay style={{ display: "none" }} />
      <canvas ref={canvasRef} style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }} />

      {flashing && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            background: "#fff",
            pointerEvents: "none",
            animation: "untitledShutterFlash 0.55s linear forwards",
          }}
        />
      )}

      {/* Bottom-left shader dot radio selector */}
      <div
        role="radiogroup"
        aria-label="Shader presets"
        style={{
          position: "absolute",
          bottom: 12,
          left: 12,
          display: "flex",
          flexDirection: "column",
          gap: 8,
          zIndex: 3,
        }}
      >
        {presets.map((id, idx) => (
          <button
            key={id}
            type="button"
            title={VISUAL_SHADERS[id].label}
            onClick={() => setActiveIndex(idx)}
            style={{
              width: 13,
              height: 13,
              borderRadius: 999,
              border: "1.5px solid rgba(255,255,255,0.55)",
              background: idx === activeIndex ? "#fff" : "rgba(255,255,255,0.25)",
              boxShadow: idx === activeIndex ? "0 0 8px rgba(255,255,255,0.7)" : "none",
              cursor: "pointer",
            }}
          />
        ))}
      </div>

      {/* Bottom-right shutter button */}
      <button
        type="button"
        onClick={handleCapture}
        title="Capture visual (Enter)"
        style={{
          position: "absolute",
          right: 12,
          bottom: 12,
          width: 48,
          height: 48,
          borderRadius: 999,
          border: "4px solid rgba(255,255,255,0.45)",
          background: "rgba(255,255,255,0.16)",
          cursor: "pointer",
          zIndex: 3,
        }}
      />
    </div>
  );
};
