# Studio Hub — Suite Modular para DJs y Productores

Monorepo modular 100% gratuito y sin tarjeta:
- **Frontend (`frontend/`)**: React + Vite + TypeScript + Tailwind CSS (Dark Mode) con lazy loading, `@tanstack/react-virtual`, `wavesurfer.js` y generador de Reels 9:16 (`Web Audio API` + `HTML5 Canvas` 60 FPS).
- **Backend (`backend/`)**: FastAPI (Python 3.11) + FFmpeg en Docker para Hugging Face Spaces (puerto `7860`, UID `1000`, `/tmp/studio-hub`).
- **Base de Datos (`scripts/init_db.sql`)**: Neon PostgreSQL + `pgvector` organizada por schemas (`core`, `splice`, `beats`).
- **Storage**: Backblaze B2 (previews Opus < 50 ms) + Google Drive OAuth 2.0 `refresh_token` (originales WAV en streaming con `Range`).
- **Cron (`scripts/radar_scraper.py` + `.github/workflows/radar_cron.yml`)**: Scraper cada 6 horas hacia Neon sin despertar Hugging Face.

## Desarrollo Local

### 1. Base de datos Neon
Ejecuta `scripts/init_db.sql` en tu proyecto de Neon.

### 2. Backend
```bash
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --host 0.0.0.0 --port 7860 --reload
```

### 3. Frontend
```bash
cd frontend
npm install
npm run dev
```

## Despliegue
- **Frontend**: Conecta `frontend/` a Cloudflare Pages o Vercel con `VITE_API_URL=https://<tu-space>.hf.space`.
- **Backend**: Sube `backend/` a un Space Docker de Hugging Face y configura las variables de `.env.example` en **Space Secrets**.
- **Radar Cron**: Añade `DATABASE_URL` en **GitHub Repository Secrets** para habilitar `.github/workflows/radar_cron.yml`.
