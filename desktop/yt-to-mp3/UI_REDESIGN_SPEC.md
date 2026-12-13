# YT to MP3 — Guía de Frontend y UI para Rediseño

Este documento describe **todo lo necesario para rediseñar la interfaz completa** de la aplicación de escritorio **YT to MP3 (MonchiHub)** (`v1.3.0`). No hace falta tocar nada del backend: basta con reemplazar `web/index.html` manteniendo los endpoints descritos abajo.

---

## 1. Arquitectura y restricciones del frontend

- **Dónde vive la UI:** un único archivo autocontenido [`web/index.html`](web/index.html) (HTML + CSS + JS inline).
- **Cómo se ejecuta:** la app abre una ventana nativa de escritorio (`pywebview` / Edge WebView2 en Windows, `980×760`, tamaño mínimo `760×620`, fondo inicial `#090a0d`) apuntando a un servidor HTTP local `http://127.0.0.1:<puerto>`.
- **Reglas clave:**
  - **Sin paso de compilación** (sin React/Vite/Tailwind CLI) — debe abrirse tal cual como `web/index.html`.
  - **Evitar dependencias externas obligatorias** (CDNs que puedan fallar offline); usar tipografías del sistema (`Inter`, `Segoe UI`, `-apple-system`, `sans-serif`) e iconos SVG inline o Unicode limpio.
  - **Todo en español** (textos, botones, avisos, errores).
  - **Responsive dentro de ventana de escritorio** (`760px` a `1400px` de ancho).
  - No hay selector de cookies ni login: al ejecutarse en el PC del usuario, todo funciona directo.

---

## 2. Flujo de usuario (3 pasos)

La app es un asistente paso a paso con barra superior fija (marca + versión `vX.Y.Z` + navegación de pasos `1 · Enlaces`, `2 · Carpeta`, `3 · Descarga`).

> **Regla de navegación:** mientras una descarga o reintento está en curso (`running = true`), no se puede volver al Paso 1 ni al Paso 2. No se puede pasar al Paso 2 si la cola está vacía.

### Banner global de actualización (encima de los pasos)
- Al abrir la app se llama a `GET /api/update/check`.
- Si `has_update === true`, se muestra un banner discreto en la parte superior con:
  - Versión actual vs. nueva (`v1.3.0` → `v1.4.0`)
  - Lista de cambios (`notes`, máximo 4 bullets)
  - Botón **«Actualizar ahora»** → llama a `POST /api/update/install`, deshabilita el botón con estado `"Descargando…"` y al completar muestra `"Abriendo instalador…"` (la app se cerrará sola para lanzar el instalador).

---

### Paso 1 · Enlaces (`step-1`)
Objetivo: construir la cola de descarga y elegir el formato de salida.

1. **Input de enlace + botón «+ Añadir enlace»** (también funciona pulsando `Enter`):
   - Acepta enlaces de **Spotify** (playlist, álbum, canción), **SoundCloud** (canción, playlist/set, likes) y **YouTube** (vídeo, shorts, playlist).
   - Al pulsar, llama a `POST /api/parse-url`. Mientras responde, el botón muestra `"Leyendo…"`.
   - Evita duplicados por `value` (URL normalizada) y muestra un toast si no es válido o ya está en la cola.
2. **Selector de formato de audio** (chips/botones excluyentes, persiste automáticamente con `POST /api/config`):
   - `MP3 · 320 kbps` (`audio_format: "mp3"`, `mp3_bitrate: "320"`) — por defecto
   - `MP3 · 192 kbps` (`audio_format: "mp3"`, `mp3_bitrate: "192"`)
   - `M4A · AAC` (`audio_format: "m4a"`, `mp3_bitrate: "320"`)
   - `FLAC · Sin pérdida` (`audio_format: "flac"`, `mp3_bitrate: "320"`)
   - `WAV · PCM` (`audio_format: "wav"`, `mp3_bitrate: "320"`)
3. **Cola de descarga:**
   - Cabecera con total de enlaces y estimado total de pistas (`~N pista(s)`).
   - Estado vacío cuando no hay enlaces.
   - Cada ítem muestra: etiqueta de plataforma (`spotify`, `soundcloud`, `youtube`), título resuelto, URL recortada con ellipsis, badge de `N pistas` (si `track_count` existe) y botón `✕` para quitarlo.
4. **Acción principal:** botón **«Siguiente: Carpeta →»** (deshabilitado si la cola está vacía).

---

### Paso 2 · Carpeta y opciones (`step-2`)
Objetivo: elegir dónde guardar los archivos, cómo organizarlos y si permitir SoundCloud automático.

1. **Selector de carpeta destino:**
   - Campo de texto editable con la ruta actual (`output_dir`) + botón **«Examinar…»** que abre el selector nativo de Windows mediante `POST /api/pick-folder`.
2. **Organización de carpetas** (2 tarjetas seleccionables, persiste con `POST /api/config`):
   - **`playlist` (Recomendada):** *"Carpetas separadas por playlist"* — crea una subcarpeta con el nombre de cada playlist/enlace.
   - **`single`:** *"Todo junto en una misma carpeta"* — guarda todas las canciones juntas en la carpeta elegida.
3. **Opción de respaldo en SoundCloud** (checkbox/switch, persiste con `POST /api/config`):
   - `allow_soundcloud_fallback` (activado por defecto).
   - Texto: *"Buscar automáticamente en SoundCloud si no está en YouTube"*.
   - Subtítulo explicando que si se desactiva, las canciones que solo existen en Spotify aparecerán al final para elegir manualmente el enlace de SoundCloud o YouTube.
4. **Navegación:** botón **«← Atrás»** y botón principal **«Iniciar descarga ↓»** (llama a `POST /api/download/start` y pasa al Paso 3).

---

### Paso 3 · Descarga, progreso y resumen (`step-3`)
Tiene **dos estados visuales**: *En curso* y *Finalizado (completado o con error)*.

#### Estado A: En curso
- Título (`Descargando canciones…` o `Reintentando N fallida(s)…`), subtítulo dinámico (`<playlist> · <canción actual>`).
- Badge de **ETA** calculado suavizado en cliente (`Calculando…`, `01:24`, `< 5 s`).
- Botón **«Cancelar»** (`POST /api/download/cancel`).
- Barra de progreso (`0%` a `100%`) actualizada haciendo polling a `GET /api/download/status` cada `900 ms`.
- Consola de logs en tiempo real con scroll automático y colores semánticos (verde `✓/listo`, ámbar `⚠/aviso/respaldo/soundcloud`, rojo `✗/error/falló`).

#### Estado B: Resumen final (`busy === false` y `status === "completed" | "error"`)
- Oculta «Cancelar» y «ETA», muestra:
  1. **4 tarjetas de estadísticas:**
     - **Descargadas** (`summary.exported_tracks`)
     - **Otra fuente** (`fallback_tracks.length`, color aviso)
     - **Errores** (`failed_tracks.length`, color error)
     - **Tamaño** (`summary.size_bytes` en MB)
  2. **Reproductor de pre-escucha integrado** (oculto hasta que se pulsa *«▶ Escuchar»*):
     - Etiqueta con el nombre de la pista en reproducción (o `"Cargando pre-escucha…"`).
     - Elemento `<audio controls>` apuntando a `GET /api/preview/audio?url=<encoded>`.
     - Botón `✕` para detener y cerrar la barra.
  3. **Lista de incidencias y canciones de otra fuente** (combina `failed_tracks` y `fallback_tracks`):
     - Cada fila muestra: estado (`•` rojo si falló, `•` ámbar si vino de otra fuente, `✓` verde si el usuario ya la resolvió manualmente), `Artista — Título`, motivo y botón **«Poner enlace»** / **«Cambiar enlace»**.
     - Al abrir el panel inline de una fila:
       - Input para pegar cualquier enlace de **SoundCloud o YouTube**.
       - Botón **«▶ Escuchar»** (pre-escucha de 20 s dentro de la app del enlace pegado).
       - Botón **«Descargar»** (`POST /api/download/manual-track`) — descarga ese enlace, le aplica las etiquetas y carátula de Spotify y lo guarda en la carpeta destino de la playlist (actualizando los contadores).
       - Botón **«Buscar en SoundCloud»** (`POST /api/search/soundcloud`) — despliega hasta 5 candidatos mostrando título, usuario y duración (`mm:ss`), cada uno con **«▶ Escuchar»** y **«Usar este»**.
  4. **Acciones finales:**
     - **«Abrir carpeta de descarga»** (`POST /api/open-folder`)
     - **«↻ Reintentar fallidas (N)»** (solo visible si quedan pistas fallidas sin resolver; llama a `POST /api/download/retry-failed` y vuelve al Estado A)
     - **«Nueva descarga»** (detiene pre-escucha y vuelve al Paso 1)
  5. **Consola de logs** (sigue visible o colapsable debajo).

---

## 3. Contrato completo de la API local

Todas las rutas son relativas al origen (`fetch("/api/...")`) con JSON UTF-8 salvo `/api/preview/audio` que devuelve `audio/mpeg`.

| Método | Ruta | Request | Response |
|---|---|---|---|
| `GET` | `/api/config` | — | `{ version, output_dir, audio_format, mp3_bitrate, org_mode, allow_soundcloud_fallback }` |
| `POST` | `/api/config` | Cualquier subconjunto de `{ output_dir, audio_format, mp3_bitrate, org_mode, allow_soundcloud_fallback }` | Config actualizada |
| `GET` | `/api/update/check` | — | `{ current_version, latest_version, has_update, notes: string[], download_url, asset_name }` |
| `POST` | `/api/update/install` | `{ download_url, asset_name }` | `{ ok: true }` (o `400/500 { error }`) |
| `POST` | `/api/pick-folder` | `{ initial_dir }` | `{ folder: string \| null }` |
| `POST` | `/api/open-folder` | `{ folder }` | `{ ok: boolean }` |
| `POST` | `/api/parse-url` | `{ url }` | `{ valid: true, platform: "spotify"\|"soundcloud"\|"youtube", kind, value, title, track_count: number \| null }` o `{ valid: false }` |
| `POST` | `/api/download/start` | `{ sources: [{ kind, value, title, target_name }], output_dir, org_mode, audio_format, mp3_bitrate, allow_soundcloud_fallback }` | `{ started: true }` (`target_name` = `"YT_to_MP3"` si `org_mode === "single"`, si no `q.title`) |
| `POST` | `/api/download/cancel` | — | `{ ok: true }` |
| `GET` | `/api/download/status` | — | `{ busy: boolean, progress: { fraction, phase, playlist, song, status: "idle"\|"running"\|"completed"\|"error", error, summary, failed_tracks, fallback_tracks }, logs: [{ n, msg }] }` |
| `POST` | `/api/download/retry-failed` | `{ tracks: failedTrack[], output_dir, audio_format, mp3_bitrate, allow_soundcloud_fallback }` | `{ started: true, count }` |
| `POST` | `/api/search/soundcloud` | `{ artist, title }` | `{ items: [{ url, title, uploader, duration_sec }] }` |
| `POST` | `/api/download/manual-track` | `{ url, artist, title, cover_url, target_folder, audio_format, mp3_bitrate }` | `{ ok: true, filename, path, size_bytes }` (o `400/500 { error }`) |
| `GET` | `/api/preview/audio?url=...` | Query `url` (SoundCloud o YouTube) | Stream binario `audio/mpeg` (clip MP3 de 20 s, cacheado en servidor) |

### Estructura de `failed_tracks` y `fallback_tracks`
```json
{
  "playlist": "Nombre de la playlist",
  "artist": "Cartier Manson",
  "title": "ME VOY A IR MUNDIAL",
  "url": "https://open.spotify.com/track/...",
  "cover_url": "https://i.scdn.co/image/...",
  "target_folder": "C:\\Users\\...\\Music\\YT to MP3\\Nombre",
  "source": "soundcloud",
  "reason": "Descargada desde SoundCloud (no disponible en YouTube Music)"
}
```

---

## 4. Archivos incluidos en este paquete

- `UI_REDESIGN_SPEC.md` — esta especificación.
- `web/index.html` — la UI actual completa y funcional (referencia de toda la lógica JS y llamadas a la API).
- `version.json` — versión actual y notas de cambios.
- `main.py` — configuración de la ventana nativa (`pywebview`, tamaño y `background_color`, por si el rediseño cambia el color de fondo inicial).
- `src/web_server.py` — referencia de rutas HTTP (no es necesario modificarlo salvo que el rediseño requiera algo nuevo).
