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
    id: "v1.4",
    version: "Actualización",
    date: "07 Dic 2026",
    title: "Beats mejorado, Modo Oscuro global y vista móvil",
    features: [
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
      "Corregido el diseño móvil del panel de administración para que no se descuadre.",
      "Al cambiar de Beats a otra herramienta, la reproducción se detiene automáticamente.",
    ],
  },
];
