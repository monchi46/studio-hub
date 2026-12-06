from __future__ import annotations

import asyncio
import html
import re
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from typing import Any
from urllib.parse import quote_plus

import httpx

REDDIT_SOURCES = [
    {"subreddit": "Drumkits", "category": "drumkit"},
    {"subreddit": "freedrumkits", "category": "drumkit"},
    {"subreddit": "SerumPresets", "category": "preset"},
    {"subreddit": "VitalSynth", "category": "preset"},
    {"subreddit": "FreeVST", "category": "plugin"},
    {"subreddit": "AudioProductionDeals", "category": "plugin"},
    {"subreddit": "SamplePacks", "category": "pack"},
]

RSS_SOURCES = [
    {"name": "Kits4Beats", "url": "https://kits4beats.com/feed/", "category": "pack"},
    {"name": "AudioTools", "url": "https://audiotools.me/feed/", "category": "plugin"},
]

ALL_RADAR_SOURCE_NAMES = [f"r/{s['subreddit']}" for s in REDDIT_SOURCES] + [s["name"] for s in RSS_SOURCES]

USER_AGENT = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"

_TAG_RE = re.compile(r"<[^>]+>")
_WS_RE = re.compile(r"\s+")
_IMG_RE = re.compile(r'<img[^>]+src=["\']([^"\']+)["\']', re.IGNORECASE)


def clean_html_summary(raw: str | None, max_len: int = 320) -> str | None:
    if not raw:
        return None
    text = html.unescape(_TAG_RE.sub(" ", raw))
    text = _WS_RE.sub(" ", text).strip()
    if not text:
        return None
    if len(text) > max_len:
        return text[: max_len - 1].rstrip() + "…"
    return text


def classify_category(title: str, default_category: str) -> str:
    t = title.lower()
    if any(k in t for k in ("drumkit", "drum kit", "808", "oneshot", "one-shot", "snare", "kick")):
        return "drumkit"
    if any(k in t for k in ("serum", "vital", "preset", "wavetable", "bank", "synth patch", "midi")):
        return "preset"
    if any(k in t for k in ("vst", "au", "plugin", "plug-in", "freeware", "synth", "compressor", "eq", "reverb")):
        return "plugin"
    if any(k in t for k in ("sample pack", "loop", "loops", "stems", "samplepack")):
        return "pack"
    return default_category


def _extract_reddit_thumbnail(post: dict[str, Any]) -> str | None:
    preview = post.get("preview")
    if isinstance(preview, dict):
        images = preview.get("images") or []
        if images and isinstance(images[0], dict):
            src = images[0].get("source", {}).get("url")
            if isinstance(src, str) and src.startswith("http"):
                return html.unescape(src)
    thumb = post.get("thumbnail")
    if isinstance(thumb, str) and thumb.startswith("http"):
        return thumb
    return None


def _parse_rss_date(raw: str | None) -> datetime:
    if not raw:
        return datetime.now(timezone.utc)
    try:
        dt = parsedate_to_datetime(raw.strip())
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except Exception:
        pass
    try:
        dt = datetime.fromisoformat(raw.strip().replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except Exception:
        return datetime.now(timezone.utc)


def _parse_reddit_posts(posts: list[dict[str, Any]], subreddit: str, category: str) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    for post in posts:
        if post.get("stickied"):
            continue
        permalink = post.get("permalink", "")
        post_url = post.get("url") or (f"https://www.reddit.com{permalink}" if permalink else "")
        if not post_url:
            continue
        title = (post.get("title") or "Untitled")[:300]
        created_utc = post.get("created_utc")
        published_at = (
            datetime.fromtimestamp(float(created_utc), tz=timezone.utc)
            if created_utc
            else datetime.now(timezone.utc)
        )
        items.append(
            {
                "title": title,
                "source": f"r/{subreddit}",
                "category": classify_category(title, category),
                "url": post_url,
                "author": post.get("author"),
                "thumbnail_url": _extract_reddit_thumbnail(post),
                "summary": clean_html_summary(post.get("selftext")),
                "published_at": published_at,
            }
        )
    return items


async def _fetch_reddit(client: httpx.AsyncClient, subreddit: str, category: str) -> list[dict[str, Any]]:
    pullpush_url = (
        f"https://api.pullpush.io/reddit/search/submission/"
        f"?subreddit={subreddit}&sort=desc&sort_type=created_utc&size=20"
    )
    try:
        resp = await client.get(pullpush_url, timeout=12.0)
        resp.raise_for_status()
        data = resp.json().get("data", [])
        if isinstance(data, list) and data:
            return _parse_reddit_posts(data, subreddit, category)
    except Exception:
        pass

    reddit_url = f"https://www.reddit.com/r/{subreddit}/new.json?limit=20"
    try:
        resp = await client.get(reddit_url, timeout=12.0)
        resp.raise_for_status()
        children = resp.json().get("data", {}).get("children", [])
        posts = [c.get("data", {}) for c in children if isinstance(c, dict)]
        return _parse_reddit_posts(posts, subreddit, category)
    except Exception:
        return []


def _find_child_text(el: ET.Element, *names: str) -> str | None:
    for child in el:
        tag = child.tag.split("}", 1)[-1]
        if tag in names and child.text:
            return child.text.strip()
    return None


def _extract_rss_thumbnail(el: ET.Element, raw_html: str) -> str | None:
    for child in el:
        tag = child.tag.split("}", 1)[-1]
        if tag in ("thumbnail", "content") and child.attrib.get("url"):
            u = child.attrib["url"]
            if u.startswith("http"):
                return u
        if tag == "enclosure" and (child.attrib.get("type", "").startswith("image/")):
            u = child.attrib.get("url", "")
            if u.startswith("http"):
                return u
    m = _IMG_RE.search(raw_html or "")
    if m and m.group(1).startswith("http"):
        return html.unescape(m.group(1))
    return None


async def _fetch_rss(client: httpx.AsyncClient, source_name: str, feed_url: str, category: str) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    try:
        resp = await client.get(feed_url, timeout=12.0)
        resp.raise_for_status()
        root = ET.fromstring(resp.text)
        entries = root.findall(".//item")
        is_atom = False
        if not entries:
            entries = [el for el in root.iter() if el.tag.split("}", 1)[-1] == "entry"]
            is_atom = True

        for entry in entries[:20]:
            if is_atom:
                title = _find_child_text(entry, "title") or "Untitled"
                link = None
                for child in entry:
                    if child.tag.split("}", 1)[-1] == "link" and child.attrib.get("href"):
                        link = child.attrib["href"]
                        break
                raw_summary = _find_child_text(entry, "summary", "content") or ""
                pub_raw = _find_child_text(entry, "published", "updated")
                author = _find_child_text(entry, "name") or source_name
            else:
                title = _find_child_text(entry, "title") or "Untitled"
                link = _find_child_text(entry, "link")
                raw_summary = _find_child_text(entry, "description", "encoded") or ""
                pub_raw = _find_child_text(entry, "pubDate", "date")
                author = _find_child_text(entry, "creator", "author") or source_name

            if not link:
                continue

            title_clean = html.unescape(title)[:300]
            items.append(
                {
                    "title": title_clean,
                    "source": source_name,
                    "category": classify_category(title_clean, category),
                    "url": link.strip(),
                    "author": author,
                    "thumbnail_url": _extract_rss_thumbnail(entry, raw_summary),
                    "summary": clean_html_summary(raw_summary),
                    "published_at": _parse_rss_date(pub_raw),
                }
            )
    except Exception:
        pass
    return items


async def fetch_all_radar_items() -> list[dict[str, Any]]:
    async with httpx.AsyncClient(headers={"User-Agent": USER_AGENT}, follow_redirects=True) as client:
        tasks = [
            _fetch_reddit(client, src["subreddit"], src["category"]) for src in REDDIT_SOURCES
        ] + [
            _fetch_rss(client, src["name"], src["url"], src["category"]) for src in RSS_SOURCES
        ]
        results = await asyncio.gather(*tasks, return_exceptions=True)

    all_items: list[dict[str, Any]] = []
    seen_urls: set[str] = set()
    for res in results:
        if isinstance(res, list):
            for item in res:
                if item["url"] not in seen_urls:
                    seen_urls.add(item["url"])
                    all_items.append(item)
    return all_items


async def _search_reddit(
    client: httpx.AsyncClient, subreddit: str, category: str, query: str, limit: int = 25
) -> list[dict[str, Any]]:
    encoded_q = quote_plus(query)
    urls = [
        f"https://arctic-shift.photon-reddit.com/api/posts/search?subreddit={subreddit}&title={encoded_q}&limit={limit}&sort=desc",
        f"https://api.pullpush.io/reddit/search/submission/?subreddit={subreddit}&q={encoded_q}&sort=desc&sort_type=created_utc&size={limit}",
    ]
    async with _REDDIT_SEM:
        for url in urls:
            try:
                resp = await client.get(url, timeout=12.0)
                resp.raise_for_status()
                data = resp.json().get("data", [])
                if isinstance(data, list) and data:
                    return _parse_reddit_posts(data, subreddit, category)
            except Exception:
                continue

        reddit_url = f"https://www.reddit.com/r/{subreddit}/search.json?q={encoded_q}&restrict_sr=1&sort=new&limit={limit}"
        try:
            resp = await client.get(reddit_url, timeout=10.0)
            resp.raise_for_status()
            children = resp.json().get("data", {}).get("children", [])
            posts = [c.get("data", {}) for c in children if isinstance(c, dict)]
            return _parse_reddit_posts(posts, subreddit, category)
        except Exception:
            return []


async def _search_wordpress(
    client: httpx.AsyncClient, source_name: str, feed_url: str, category: str, query: str, limit: int = 20
) -> list[dict[str, Any]]:
    base = feed_url.split("/feed")[0].rstrip("/")
    encoded_q = quote_plus(query)
    rss_search_url = f"{base}/?s={encoded_q}&feed=rss2"
    items = await _fetch_rss(client, source_name, rss_search_url, category)
    if items:
        return items[:limit]

    # Fallback a WP REST API v2
    wp_url = f"{base}/wp-json/wp/v2/posts?search={encoded_q}&per_page={limit}&_embed=1"
    wp_items: list[dict[str, Any]] = []
    try:
        resp = await client.get(wp_url, timeout=10.0)
        resp.raise_for_status()
        posts = resp.json()
        if not isinstance(posts, list):
            return []
        for post in posts:
            link = post.get("link")
            if not link:
                continue
            raw_title = (post.get("title") or {}).get("rendered") or "Untitled"
            title_clean = html.unescape(_TAG_RE.sub("", raw_title))[:300]
            raw_excerpt = (post.get("excerpt") or {}).get("rendered") or ""
            thumb = None
            embedded = post.get("_embedded") or {}
            media = embedded.get("wp:featuredmedia") or []
            if media and isinstance(media[0], dict):
                src = media[0].get("source_url")
                if isinstance(src, str) and src.startswith("http"):
                    thumb = src
            wp_items.append(
                {
                    "title": title_clean,
                    "source": source_name,
                    "category": classify_category(title_clean, category),
                    "url": link.strip(),
                    "author": source_name,
                    "thumbnail_url": thumb,
                    "summary": clean_html_summary(raw_excerpt),
                    "published_at": _parse_rss_date(post.get("date_gmt") or post.get("date")),
                }
            )
    except Exception:
        pass

    # Fallback 3: leer el feed principal y filtrar localmente por las palabras buscadas
    if not wp_items:
        feed_items = await _fetch_rss(client, source_name, feed_url, category)
        tokens = [t.lower() for t in query.split() if t.strip()]
        for it in feed_items:
            hay = f"{it['title']} {it.get('summary') or ''}".lower()
            if all(tok in hay for tok in tokens):
                wp_items.append(it)
    return wp_items[:limit]


async def search_all_radar_sources(query: str, limit_per_source: int = 25) -> list[dict[str, Any]]:
    clean_q = query.strip()
    if not clean_q:
        return []
    async with httpx.AsyncClient(headers={"User-Agent": USER_AGENT}, follow_redirects=True) as client:
        tasks = [
            _search_reddit(client, src["subreddit"], src["category"], clean_q, limit=limit_per_source)
            for src in REDDIT_SOURCES
        ] + [
            _search_wordpress(client, src["name"], src["url"], src["category"], clean_q, limit=limit_per_source)
            for src in RSS_SOURCES
        ]
        results = await asyncio.gather(*tasks, return_exceptions=True)

    all_items: list[dict[str, Any]] = []
    seen_urls: set[str] = set()
    for res in results:
        if isinstance(res, list):
            for item in res:
                if item["url"] not in seen_urls:
                    seen_urls.add(item["url"])
                    all_items.append(item)
    all_items.sort(key=lambda x: x["published_at"], reverse=True)
    return all_items
