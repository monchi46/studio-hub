# Guía de Integración y Especificación Técnica — `[untitled]` UI Kit & Visuals Studio (React + TypeScript)

Este paquete contiene los componentes React, shaders WebGL (GLSL), tokens CSS, tipografías y assets extraídos de `untitled.stream` listos para integrarse en cualquier aplicación **React + TypeScript** (Vite, Next.js o CRA).

---

## 1. Contenido del ZIP (`untitled-ui-kit/`)

```text
untitled-ui-kit/
├── INTEGRATION_GUIDE.md          # Esta guía (para desarrolladores y agentes)
├── index.ts                      # Barrel export de componentes y shaders
├── tokens.css                    # Variables CSS (Light/Dark), @font-face y @keyframes
├── shaders/
│   └── visualShaders.ts          # 6 shaders GLSL exactos + tipos TypeScript
├── components/
│   ├── WebGLVisualStudio.tsx     # Estudio WebGL 500x500 con shaders y captura
│   ├── CoverModal.tsx            # Modal de portada con ScrollPicker + WebGL Studio
│   ├── ProjectCoverDisc.tsx      # Portada cuadrada con CD giratorio animado
│   ├── FloatingPlayer.tsx        # Reproductor flotante con waveform y playhead amarillo
│   └── TrackDetailsModal.tsx     # Modal de detalles estilo tarjetas agrupadas
└── assets/
    ├── default-disc.png          # Textura real del CD
    ├── gradient-6.png            # Degradado base
    ├── fonts/
    │   ├── UntitledSans-Regular.woff2
    │   ├── UntitledSans-Medium.woff2
    │   ├── UntitledSans-Bold.woff2
    │   └── IBMPlexMono-Regular.woff2
    └── featured/                 # 48 portadas de galería (00079.png ... 02422.png)
```

---

## 2. Instrucciones para el Agente Encargado de la Web

Si estás delegando la integración a otro agente de programación, indícale que siga exactamente estos pasos en orden:

### Paso 1: Copiar el paquete al proyecto
- Copiar la carpeta `untitled-ui-kit/` dentro de `src/untitled-ui-kit/` en el proyecto destino.
- **Si usa Next.js (App Router / Pages):**
  - Las fuentes e imágenes referenciadas por URL relativa en `tokens.css` (`./assets/fonts/*.woff2`) funcionan automáticamente con Vite/Webpack/Next.js siempre que `tokens.css` se importe desde `src/`.
  - Para imágenes pasadas por prop (`discUrl`, `coverUrl`), impórtalas como módulos ES (`import discImg from "./untitled-ui-kit/assets/default-disc.png"`) o muévelas a `public/assets/` si prefieres rutas absolutas (`/assets/default-disc.png`).

### Paso 2: Activar tokens y Dark Mode global
- Importar `tokens.css` una sola vez en el punto de entrada de la app (`src/main.tsx` o `src/app/layout.tsx`):
  ```tsx
  import "./untitled-ui-kit/tokens.css";
  ```
- Asegurar el atributo `data-theme="dark"` en `<html>` (o en el contenedor raíz) para usar la paleta oscura idéntica a `untitled.stream`:
  - Fondo principal: `#1a1a1a` (`--untitled-bg-primary`)
  - Superficies/tarjetas: `#262626` (`--untitled-bg-surface`)
  - Playhead del waveform: `#f5c518` (`--untitled-yellow`)
  - Acciones destructivas: `#ff453a` (`--untitled-red`)

### Paso 3: Conectar los 5 componentes principales

1. **Portada + CD giratorio (`ProjectCoverDisc`)**
   - Renderiza la portada cuadrada (`border-radius: 16px`) y detrás el CD (`default-disc.png`), que se desliza `46px` a la derecha y gira continuamente cuando `isPlaying={true}`.
   - Conectar `onClick` para abrir `CoverModal`.

2. **Estudio de Visuales y Portadas (`CoverModal` + `WebGLVisualStudio`)**
   - Mantener en estado un array `covers: CoverVersion[]` y `selectedId: string`.
   - En `onCaptureNew(blob, dataUrl, shader)`:
     - Añadir `{ id, url: dataUrl }` al inicio de `covers` y seleccionarlo.
     - *(Opcional backend)* Subir `blob` (`image/jpeg`) vía `FormData` a tu endpoint `/api/projects/:id/artwork`.
   - En `onUploadFile(file)`: crear `URL.createObjectURL(file)` (o subir al backend) y añadirlo a `covers`.

3. **Reproductor Flotante (`FloatingPlayer`)**
   - Mantener una instancia de `<audio ref={audioRef} />` o Web Audio API en el layout principal.
   - Conectar `currentTimeSec`, `durationSec`, `isPlaying`, `onTogglePlay` y `onSeek(ratio)` (`audioRef.current.currentTime = ratio * durationSec`).
   - Posicionarlo fijo abajo al centro (`position: fixed; bottom: 22px; left: 50%; transform: translateX(-50%)`).

4. **Modal de Detalles de Pista (`TrackDetailsModal`)**
   - Abrir al hacer clic en el botón `•••` de una pista.
   - Conectar `onAction(action)` con tus handlers (`"share"`, `"Notes"`, `"Comments"`, `"Replace audio"`, `"Split stems"`, `"Add to queue"`, `"Export"`, `"Move"`, `"Duplicate"`, `"delete"`).

---

## 3. Referencia Técnica de los Shaders WebGL (`visualShaders.ts`)

`WebGLVisualStudio` compila y ejecuta en tiempo real un contexto WebGL `500×500` (`preserveDrawingBuffer: true` para permitir captura con `canvas.toBlob` / `toDataURL`).

| Preset ID | Efecto | Uniforms utilizados |
| :--- | :--- | :--- |
| `default` | Espejo / inversión UV estándar | `u_videoTexture` |
| `kaleidoscope` | Grid / pixelado dinámico (`2` a `14` cols/rows) | `u_videoTexture`, `u_mouseX`, `u_mouseY` |
| `threshold` | 1-bit blanco/negro por luminancia (invierte si `u_mouseX < 0`) | `u_videoTexture`, `u_mouseX` |
| `fisheye` | Lente ojo de pez con compensación de escala | `u_videoTexture`, `u_mouseX` |
| `gradient` | Mezcla lineal entre el centro y la esquina | `u_videoTexture` |
| `kaleidoscope-ii` | Bandas horizontales/verticales fijas `32×4` | `u_videoTexture` |

### Interacción y atajos de teclado incluidos
- **Mouse move**: normaliza el cursor a `[-1, 1]` en `u_mouseX` / `u_mouseY`, ignorando la zona muerta de `60×60 px` en ambas esquinas inferiores (para no interferir con los controles).
- **Teclado**:
  - `↑` / `↓`: cambia al shader anterior / siguiente.
  - `Enter`: dispara el flash blanco y captura la imagen (`onCapture`).
  - `Esc`: cierra el estudio (`onClose`).

---

## 4. Ejemplo mínimo de uso en `App.tsx`

```tsx
import { useState } from "react";
import "./untitled-ui-kit/tokens.css";
import discImg from "./untitled-ui-kit/assets/default-disc.png";
import gradImg from "./untitled-ui-kit/assets/gradient-6.png";
import {
  ProjectCoverDisc,
  FloatingPlayer,
  CoverModal,
  TrackDetailsModal,
  CoverVersion,
} from "./untitled-ui-kit";

export default function App() {
  const [isPlaying, setIsPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [coverOpen, setCoverOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [covers, setCovers] = useState<CoverVersion[]>([
    { id: "default", url: gradImg },
  ]);
  const [selectedCover, setSelectedCover] = useState("default");

  const activeUrl = covers.find((c) => c.id === selectedCover)?.url ?? gradImg;

  return (
    <div style={{ minHeight: "100vh", background: "var(--untitled-bg-primary)", padding: 40 }}>
      <ProjectCoverDisc
        coverUrl={activeUrl}
        discUrl={discImg}
        isPlaying={isPlaying}
        onClick={() => setCoverOpen(true)}
      />

      <button onClick={() => setDetailsOpen(true)}>Abrir Details</button>

      <div style={{ position: "fixed", bottom: 22, left: "50%", transform: "translateX(-50%)" }}>
        <FloatingPlayer
          coverUrl={activeUrl}
          trackTitle="sample-3s"
          projectTitle="untitled project"
          currentTimeSec={time}
          durationSec={180}
          isPlaying={isPlaying}
          onTogglePlay={() => setIsPlaying((p) => !p)}
          onSeek={(r) => setTime(r * 180)}
        />
      </div>

      <CoverModal
        open={coverOpen}
        covers={covers}
        selectedId={selectedCover}
        onSelect={setSelectedCover}
        onCaptureNew={(_blob, dataUrl) => {
          const id = `cap-${Date.now()}`;
          setCovers((prev) => [{ id, url: dataUrl }, ...prev]);
          setSelectedCover(id);
        }}
        onClose={() => setCoverOpen(false)}
      />

      <TrackDetailsModal
        open={detailsOpen}
        title="sample-3s"
        durationLabel="3s"
        filename="sample-3s.mp3"
        onClose={() => setDetailsOpen(false)}
      />
    </div>
  );
}
```
