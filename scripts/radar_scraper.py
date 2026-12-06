"""
Studio Hub - Radar Scraper (Flujo D)
Ejecutado cada 6 horas por GitHub Actions (.github/workflows/radar_cron.yml).
Consulta fuentes configurables (Reddit JSON + RSS/WP-JSON) e inserta novedades
directamente en Neon (schema splice.radar_items) evitando duplicados por URL.
"""

from __future__ import annotations

import os
import sys
from datetime import datetime, timezone
from typing import Any

import feedparser
import httpx
import psycopg

REDDIT_SOURCES = [
    {"subreddit": "Drumkits", "category": "drumkit"},
    {"subreddit": "SerumPresets", "category": "preset"},
]

RSS_SOURCES = [
    {"name": "Kits4Beats", "url": "https://kits4beats.com/feed/", "category": "pack"},
    {"name": "AudioTools", "url": "https://audiotools.in/feed/", "category": "plugin"},
]

USER_AGENT = "StudioHubRadarBot/1.0 (+https://github.com/studio-hub)"


def fetch_reddit(client: httpx.Client, subreddit: str, category: str) -> list[dict[str, Any]]:
    url = f"https://www.reddit.com/r/{subreddit}/new.json?limit=25"
    items: list[dict[str, Any]] = []
    try:
        resp = client.get(url, timeout=15.0)
        resp.raise_for_status()
        data = resp.json()
        for child in data.get("data", {}).get("children", []):
            post = child.get("data", {})
            permalink = post.get("permalink", "")
            post_url = post.get("url") or f"https://www.reddit.com{permalink}"
            if not post_url:
                continue
            created_utc = post.get("created_utc")
            published_at = (
                datetime.fromtimestamp(created_utc, tz=timezone.utc)
                if created_utc
                else datetime.now(timezone.utc)
            )
            thumb = post.get("thumbnail")
            if not isinstance(thumb, str) or not thumb.startswith("http"):
                thumb = None
            items.append(
                {
                    "title": (post.get("title") or "Untitled")[:300],
                    "source": f"r/{subreddit}",
                    "category": category,
                    "url": post_url,
                    "author": post.get("author"),
                    "thumbnail_url": thumb,
                    "summary": (post.get("selftext") or "")[:400] or None,
                    "published_at": published_at,
                }
            )
    except Exception as exc:
        print(f"[WARN] Reddit r/{subreddit} failed: {exc}", file=sys.stderr)
    return items


def fetch_rss(client: httpx.Client, source_name: str, feed_url: str, category: str) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    try:
        resp = client.get(feed_url, timeout=15.0)
        resp.raise_for_status()
        parsed = feedparser.parse(resp.text)
        for entry in parsed.entries[:25]:
            link = entry.get("link")
            if not link:
                continue
            published_at = datetime.now(timezone.utc)
            if entry.get("published_parsed"):
                published_at = datetime(*entry.published_parsed[:6], tzinfo=timezone.utc)
            items.append(
                {
                    "title": (entry.get("title") or "Untitled")[:300],
                    "source": source_name,
                    "category": category,
                    "url": link,
                    "author": entry.get("author"),
                    "thumbnail_url": None,
                    "summary": (entry.get("summary") or "")[:400] or None,
                    "published_at": published_at,
                }
            )
    except Exception as exc:
        print(f"[WARN] RSS {source_name} failed: {exc}", file=sys.stderr)
    return items


def main() -> int:
    database_url = os.getenv("DATABASE_URL")
    if not database_url:
        print("[ERROR] DATABASE_URL is not set", file=sys.stderr)
        return 1

    all_items: list[dict[str, Any]] = []
    with httpx.Client(headers={"User-Agent": USER_AGENT}, follow_redirects=True) as client:
        for src in REDDIT_SOURCES:
            all_items.extend(fetch_reddit(client, src["subreddit"], src["category"]))
        for src in RSS_SOURCES:
            all_items.extend(fetch_rss(client, src["name"], src["url"], src["category"]))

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
                    ON CONFLICT (url) DO NOTHING
                    """,
                    item,
                )
                inserted += cur.rowcount
        conn.commit()

    print(f"[OK] Fetched {len(all_items)} items, inserted {inserted} new radar items.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
