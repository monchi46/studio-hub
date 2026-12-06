# Cómo añadir una nueva app a Studio Hub (en 3 pasos)

Gracias a la arquitectura modular del monorepo y a la infraestructura compartida (Neon por schemas, Backblaze B2 por prefijos y Google Drive por subcarpetas), añadir una nueva app toma 3 pasos:

## Paso 1: Frontend (`frontend/src/apps/<tu_app>/`)
1. Crea la carpeta `frontend/src/apps/<tu_app>/` reutilizando los componentes de `frontend/src/core/ui/` (`Button`, `Input`, `SurfaceCard`, `OledDisplay`, `BpmBadge`, `KeyBadge`, `Modal`).
2. Registra la ruta con `lazy(() => import("./apps/<tu_app>/<TuApp>"))` en `frontend/src/App.tsx`.

## Paso 2: Backend (`backend/app/apps/`)
1. Copia `backend/app/apps/_template_router.py` a `backend/app/apps/<tu_app>_router.py`.
2. Define tus endpoints bajo `/api/<tu_app>`.
3. Registra `app.include_router(<tu_app>_router.router)` en `backend/app/main.py`.
4. Si necesitas tablas nuevas en Neon, crea un schema aislado en `scripts/init_db.sql` (ej. `CREATE SCHEMA IF NOT EXISTS <tu_app>;`).

## Paso 3: Tarjeta en el Hub (`frontend/src/pages/HubSelector.tsx`)
1. Añade una entrada al arreglo `LAUNCHER_APPS` en `frontend/src/pages/HubSelector.tsx` indicando `id`, `title`, `subtitle`, `description`, `to`, `icon`, `engine` y `requiresBackend`.
