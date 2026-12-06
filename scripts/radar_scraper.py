"""
Studio Hub - Radar Scraper (Flujo D)
Ejecutado cada 6 horas por GitHub Actions (.github/workflows/radar_cron.yml).
Reutiliza backend/app/core/radar_fetcher.py para consultar fuentes Reddit + RSS
e inserta novedades directamente en Neon (schema splice.radar_items).
"""

from __future__ import annotations

import asyncio
import os
import sys
from pathlib import Path

import psycopg

ROOT_DIR = Path(__file__).resolve().parents[1]
BACKEND_DIR = ROOT_DIR / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.core.radar_fetcher import fetch_all_radar_items  # noqa: E402


def main() -> int:
    database_url = os.getenv("DATABASE_URL")
    if not database_url:
        print("[ERROR] DATABASE_URL is not set", file=sys.stderr)
        return 1

    all_items = asyncio.run(fetch_all_radar_items())
    if not all_items:
        print("[INFO] No items fetched from sources.")
        return 0

    inserted = 0
    with psycopg.connect(database_url) as conn:
        with conn.cursor() as cur:
            for item in all_items:
                cur.execute(
                    """
                    INSERT INTO splice.radar_items
                        (title, source, category, url, author, thumbnail_url, summary, published_at)
                    VALUES
                        (%(title)s, %(source)s, %(category)s, %(url)s, %(author)s, %(thumbnail_url)s, %(summary)s, %(published_at)s)
                    ON CONFLICT (url) DO UPDATE SET
                        thumbnail_url = COALESCE(splice.radar_items.thumbnail_url, EXCLUDED.thumbnail_url),
                        summary = COALESCE(splice.radar_items.summary, EXCLUDED.summary)
                    """,
                    item,
                )
                inserted += cur.rowcount
        conn.commit()

    print(f"[OK] Fetched {len(all_items)} items, upserted {inserted} radar items.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
