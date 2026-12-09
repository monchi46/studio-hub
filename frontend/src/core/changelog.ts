export interface ChangelogEntry {
  id: string;
  version: string;
  date: string;
  title: string;
  features: string[];
  fixes: string[];
}

export const HUB_CHANGELOG: ChangelogEntry[] = [
  {
    id: "v1.7",
    version: "Actualización",
    date: "09 Dic 2026",
    title: "[untitled] UI Kit & WebGL Visuals Studio en Beats + Motor completo Pioneer USB Sync",
    features: [
      "Nuevo diseño oficial estilo [untitled] en Beats (/beats) y enlaces compartidos (/s/:slug) con tipografía UntitledSans, modo oscuro #1a1a1a y superficies #262626.",
      "Portada interactiva con CD giratorio real (ProjectCoverDisc) que se desliza y gira automáticamente al reproducir un proyecto.",
      "Estudio de Portadas y Shaders WebGL (CoverModal + WebGLVisualStudio) con 6 shaders GLSL en tiempo real (Default, Kaleidoscope, Threshold 1-bit, Fisheye, Gradient Mix, Bars 32x4), modo Webcam o textura, captura con flash y galería de 48 portadas destacadas.",
      "Nuevo reproductor flotante (FloatingPlayer) con forma de onda interactiva y cabezal amarillo (#f5c518), más modal de detalles agrupados (••• TrackDetailsModal).",
      "Pioneer USB Sync (/rekordbox) completado al 100%: visor doble de onda 3-bandas, 8 Hot Cue Pads (A–H), metrónomo WebAudio, OAuth de Spotify, soporte de cookies.txt y transferencia asíncrona en tiempo real.",
    ],
    fixes: [
      "Solucionados todos los errores de resolución y descarga de enlaces de Spotify y SoundCloud, extracción de ondas 3-bandas y exportación en Pioneer USB Sync.",
    ],
  },
  {
    id: "v1.6",
    version: "Nueva App",
    date: "08 Dic 2026",
    title: "Pioneer USB Sync integrado en la web (Rekordbox / CDJ / XDJ)",
    features: [
      "Nueva herramienta «Pioneer USB Sync» (/rekordbox) con interfaz Dark Cockpit en 3 pasos para preparar tu pendrive DJ.",
      "Descarga directa desde enlaces de Spotify y SoundCloud (playlists, álbumes, sets, likes o temas), subida de archivos locales e importación desde Beats.",
      "Análisis automático de BPM, tonalidad Camelot, Beatgrid Zero-Drift, carátulas embebidas y detección de Hot Cues (A, B, C).",
      "Editor visual de Hot Cues en forma de onda estilo Rekordbox con zoom, desplazamiento, reproductor y atajos 1–4.",
      "Exportación completa PIONEER/ + Contents/ + rekordbox.xml en .zip universal o copia directa al USB desde Chrome/Edge.",
    ],
    fixes: [],
  },
  {
    id: "v1.5",
    version: "Actualización",
    date: "07 Dic 2026",
    title: "Visuales tipo reproductor, recorte libre y onda móvil en Beats",
    features: [
      "Nuevo selector de visuales en móvil con carrusel deslizable estilo [untitled], selector de proyectos de Beats y carga de beats externos.",
      "Nueva plantilla visual «Desplegable Beat» inspirada en la pantalla del reproductor expandido (portada, onda animada, minutero y controles).",
      "Selección libre del rango temporal sobre la onda: arrastra los bordes izquierdo y derecho para elegir exactamente el trozo que quieras (en móvil y escritorio).",
      "Onda de audio interactiva en el minirreproductor inferior de Beats en móvil en lugar de una línea simple.",
      "Nuevo menú de descarga en Beats para elegir entre MP3 (320 kbps) o la calidad original subida (WAV/FLAC/etc.).",
      "Control deslizante de volumen y botón de silencio en el reproductor de Beats en ordenador.",
    ],
    fixes: [
      "Corregido el salto al siguiente/anterior beat en el reproductor de Beats tanto al pulsar los botones como al finalizar la reproducción.",
      "Sincronización automática del reproductor expandido al cambiar de pista.",
      "Corregido el fallo por el que algunos vídeos exportados en Visuales salían sin sonido: ahora el audio AAC se incrusta directamente desde la pista original.",
    ],
  },
  {
    id: "v1.4",
    version: "Actualización",
    date: "07 Dic 2026",
    title: "Beats mejorado, Modo Oscuro global y vista móvil",
    features: [
      "Nuevo reproductor en pantalla completa al pulsar un beat (portada circular, onda con indicador amarillo, cola, comentarios y ajustes).",
      "Modo oscuro y claro disponible desde la barra superior en todo el estudio.",
      "Nuevo tablón de Novedades para ver fácilmente las últimas mejoras y correcciones.",
      "Guía paso a paso en Beats («Añadir al móvil») para instalar la web en iPhone y Android como una app.",
      "Subida directa arrastrando y soltando archivos (Drag & Drop) dentro de tus proyectos de Beats.",
      "Edición directa del nombre de tus proyectos en Beats.",
      "Nuevo diseño de pistas en Beats más cómodo y legible desde el móvil.",
      "Nuevo estilo visual «Aura & Ondas», selector de tipografías minimalistas y conexión directa entre Beats y Visuales.",
    ],
    fixes: [
      "Corregido el fallo por el que los comentarios en Beats se quedaban cargando indefinidamente.",
      "Corregida la barra de progreso del reproductor de Beats en móvil, ahora más visible y permite adelantar o retroceder tocando.",
      "Corregida la cabecera y barra de navegación en móvil para evitar superposiciones y desbordamientos.",
      "Al cambiar de Beats a otra herramienta, la reproducción se detiene automáticamente.",
    ],
  },
];
