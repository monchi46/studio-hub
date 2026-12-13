# ==============================================================================
# Studio Hub Backend - Dockerfile para Hugging Face Spaces
# Requisitos críticos:
# - Python 3.11 + FFmpeg
# - Usuario no-root (UID 1000)
# - Directorio temporal /tmp/studio-hub con permisos para UID 1000
# - Exponer siempre el puerto 7860 en 0.0.0.0
# ==============================================================================
FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    TEMP_DIR=/tmp/studio-hub \
    PORT=7860 \
    HOME=/home/user \
    PATH="/home/user/.local/bin:$PATH"

# Instalar FFmpeg y unrar/p7zip para extracción segura de packs
RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    p7zip-full \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Crear usuario no-root UID 1000 requerido por Hugging Face Spaces
RUN useradd -m -u 1000 user

# Crear directorio temporal efímero con permisos para UID 1000
RUN mkdir -p /tmp/studio-hub && chown -R user:user /tmp/studio-hub

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir -r requirements.txt

COPY --chown=user:user . .

USER user

EXPOSE 7860

CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-7860}"]
