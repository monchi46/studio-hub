"""
Plantilla base para añadir una nueva app al backend de Studio Hub (Fase 4).
Paso 2 de 3:
1. Copia este archivo como `backend/app/apps/<tu_app>_router.py`.
2. Define tus endpoints bajo `/api/<tu_app>`.
3. Registra `app.include_router(<tu_app>_router.router)` en `backend/app/main.py`.
"""

from fastapi import APIRouter

router = APIRouter(prefix="/api/template", tags=["template"])


@router.get("/ping")
async def ping_template_app():
    return {"app": "template", "status": "ready"}
