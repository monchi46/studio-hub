from __future__ import annotations

import asyncio
import html
import json
import ipaddress
import os
import socket
import urllib.error
import urllib.request
import re
import time
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from typing import Any
from urllib.parse import parse_qsl, quote_plus, urlencode, urlparse

import httpx

REDDIT_SOURCES = [
    {"subreddit": "Drumkits", "category": "drumkit"},
    {"subreddit": "kitsupplyyy", "category": "drumkit"},
    {"subreddit": "tradingdrumkits", "category": "drumkit"},
    {"subreddit": "freedrumkits", "category": "drumkit"},
    {"subreddit": "LoopKits", "category": "pack"},
    {"subreddit": "SerumPresets", "category": "preset"},
    {"subreddit": "VitalSynth", "category": "preset"},
    {"subreddit": "FreeVST", "category": "plugin"},
    {"subreddit": "AudioProductionDeals", "category": "plugin"},
]

RSS_SOURCES = [
    {"name": "AudioTools", "url": "https://audiotools.me/feed/", "category": "plugin", "pages": 5},
    {"name": "Kits4Beats", "url": "https://kits4beats.com/feed/", "category": "pack", "pages": 1},
]

ALL_RADAR_SOURCE_NAMES = [f"r/{s['subreddit']}" for s in REDDIT_SOURCES] + [s["name"] for s in RSS_SOURCES]

# Fuentes principales para drum kits de artista: a igualdad de relevancia
# van primero. El resto de fuentes permitidas sigue entrando detrás.
SOURCE_PRIORITY = {
    "r/drumkits": 0,
    "r/kitsupplyyy": 1,
    "kits4beats": 2,
    "audiotools": 3,
    "r/tradingdrumkits": 4,
    "r/freedrumkits": 5,
    "r/loopkits": 6,
    "r/serumpresets": 7,
    "r/vitalsynth": 8,
    "r/freevst": 9,
    "r/audioproductiondeals": 10,
}


def source_priority(source: str | None) -> int:
    return SOURCE_PRIORITY.get((source or "").lower(), 50)


# Alias de artistas underground/rage: los kits se titulan a menudo solo
# con el nombre corto ("Carti type drum kit", "Rex type kit") y buscar
# el nombre completo dejaba fuera la mayoría. Lista abierta: añadir un
# artista es una línea; sin alias, la búsqueda funciona igual que antes.
ARTIST_ALIASES: dict[str, list[str]] = {
    "playboi carti": ["carti"],
    "carti": ["playboi carti"],
    "bleood": ["b l e o o d"],
    "rexv2": ["rex v2", "rex"],
    "rex v2": ["rexv2", "rex"],
    "nine vicious": ["9vicious", "9 vicious"],
    "9vicious": ["nine vicious"],
    "maajins": ["maajin"],
    "osamason": ["osama son"],
    "ken carson": ["kencarson"],
    "destroy lonely": ["lonely"],
    "nettspend": ["nett spend"],
    "prettifun": ["pretty fun"],
    "izaya tiji": ["tiji"],
    "homixide gang": ["homixide"],
    "summrs": ["summrsxo"],
    "autumn": ["autumnxo", "twinuzis"],
    "kankan": ["kan kan"],
    "slump6s": ["slump"],
    "midwxst": ["midwest"],
    "ericdoa": ["eric doa"],
    "yeat": ["yeat type"],
    "lucki": ["lucki type"],
    "che": ["che type"],
    "tana": ["tana type"],
    "glaive": ["glaive type"],
    "sofaygo": ["faygo"],
    "ssgkobe": ["kobe"],
    "d savage": ["dsavage"],
    "young nudy": ["nudy"],
    "metro boomin": ["metro"],
}

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

# Cortocircuito por proveedor: Arctic Shift responde 422
# {"error": "Timeout. Maybe slow down a bit"} cuando la IP va saturada.
# Reintentar al instante solo alarga el castigo y dejaba la búsqueda en 0
# tras quemar el presupuesto en el primer subreddit. Si un proveedor
# limita, se deja de pedirle durante el enfriamiento y la búsqueda sigue
# por las demás vías (PullPush, AudioTools, Neon y el navegador, que
# busca en Reddit con la IP del usuario en una sola petición multi-sub).
_PROVIDER_COOLDOWN_UNTIL: dict[str, float] = {}
_PROVIDER_COOLDOWN_SECONDS = 180.0


def _provider_cooling_down(provider: str) -> bool:
    return time.monotonic() < _PROVIDER_COOLDOWN_UNTIL.get(provider, 0.0)


def _trip_provider_cooldown(provider: str) -> None:
    _PROVIDER_COOLDOWN_UNTIL[provider] = (
        time.monotonic() + _PROVIDER_COOLDOWN_SECONDS
    )

_TAG_RE = re.compile(r"<[^>]+>")
_WS_RE = re.compile(r"\s+")
_IMG_RE = re.compile(r'<img[^>]+src=["\']([^"\']+)["\']', re.IGNORECASE)


# Palabras comunes que en el cuerpo de un texto no significan el producto:
# "vital para tu mezcla" no es el sintetizador Vital.
_AMBIGUOUS_TOKENS = {"vital", "free", "pack", "bank", "loop", "kit", "pro", "audio"}
_AMBIGUOUS_CONTEXT = {
    "vital": re.compile(
        r"vital\s+(synth|audio|preset|presets|bank|wavetable|wavetables|vst|plugin)"
        r"|\.vital\b|for vital|vital\s+v?\d",
        re.IGNORECASE,
    ),
}


# Variantes de escritura del mismo concepto de producción: buscar
# "drum kit" debe encontrar "Drumkit" y al revés; igual hi-hat/hihat,
# lo-fi/lofi, boom-bap/boombap, one-shot/oneshot, samplepack/sample pack.
_COMPOUND_CANON = [
    (re.compile(r"\bdrum\s*-?\s*kits?\b"), "drum kit"),
    (re.compile(r"\bhi\s*-?\s*hats?\b"), "hi hat"),
    (re.compile(r"\blo\s*-?\s*fi\b"), "lo fi"),
    (re.compile(r"\bboom\s*-?\s*bap\b"), "boom bap"),
    (re.compile(r"\bone\s*-?\s*shots?\b"), "one shot"),
    (re.compile(r"\bsample\s*-?\s*packs?\b"), "sample pack"),
    (re.compile(r"\bloop\s*-?\s*kits?\b"), "loop kit"),
]


def canonicalize_text(text: str) -> str:
    out = (text or "").lower().replace("-", " ").replace("_", " ")
    for pattern, replacement in _COMPOUND_CANON:
        out = pattern.sub(replacement, out)
    return _WS_RE.sub(" ", out).strip()


def query_tokens(query: str) -> list[str]:
    return [t for t in re.split(r"[^a-z0-9]+", canonicalize_text(query)) if t]


def query_term_sets(query: str) -> list[list[str]]:
    """Conjuntos de tokens alternativos: el término tal cual y sus alias
    de artista conocidos. Un resultado es relevante si casa cualquiera."""
    canon = canonicalize_text(query)
    sets = [query_tokens(query)]
    for alias in ARTIST_ALIASES.get(canon, []):
        toks = query_tokens(alias)
        # "yeat type" como alias de "yeat" no aporta tokens nuevos útiles
        # para relevancia (exigiría "type"); solo sirve de consulta.
        if toks and toks not in sets and not set(toks) > set(sets[0]):
            sets.append(toks)
    return [t for t in sets if t]


def alias_search_terms(query: str) -> list[str]:
    """Formas alternativas de pedirlo a las fuentes (nombre corto)."""
    canon = canonicalize_text(query)
    out = []
    for alias in ARTIST_ALIASES.get(canon, []):
        if alias != canon and alias not in out:
            out.append(alias)
    return out


def search_query_variants(query: str) -> list[str]:
    """Formas de pedir lo mismo a la fuente (su índice no siempre casa
    "drum kit" con "drumkit"). Máximo 2 para no quemar rate-limit."""
    clean = " ".join((query or "").strip().split())
    variants = [clean]
    canon = canonicalize_text(clean)
    joined = (
        canon.replace("drum kit", "drumkit")
        .replace("hi hat", "hihat")
        .replace("lo fi", "lofi")
        .replace("boom bap", "boombap")
        .replace("one shot", "oneshot")
        .replace("sample pack", "samplepack")
    )
    for cand in (canon, joined):
        if cand and cand.lower() not in {v.lower() for v in variants}:
            variants.append(cand)
    return variants[:2]


def _token_in(token: str, text: str) -> bool:
    """Coincidencia de palabra (admite sufijo numérico/plural: Serum2, 808s)."""
    if not token or not text:
        return False
    return re.search(
        rf"(?<![a-z0-9]){re.escape(token)}(?:s|\d+)?(?![a-z])",
        canonicalize_text(text),
    ) is not None


def relevance_score(title: str, summary: str | None, query: str) -> int | None:
    """Mejor puntuación entre el término y sus alias de artista."""
    best: int | None = None
    for tokens in query_term_sets(query):
        score = _relevance_for_tokens(title, summary, tokens)
        if score is not None and (best is None or score < best):
            best = score
            if best == 0:
                break
    return best


def _relevance_for_tokens(title: str, summary: str | None, tokens: list[str]) -> int | None:
    """
    0 = el término está en el título (relevante seguro).
    1 = solo está en la descripción, pero de forma inequívoca.
    None = no es un resultado de esta búsqueda.
    El nombre de la fuente NUNCA cuenta: buscar "Serum" no debe devolver
    todo r/SerumPresets ni "Vital" todo r/VitalSynth.
    """
    if not tokens:
        return None

    if all(_token_in(tok, title or "") for tok in tokens):
        return 0
    body = summary or ""
    # Coincidencia solo en descripción: exige que al menos un token esté
    # en el título y que todos estén entre título+descripción. Sin esto
    # entraba basura de AudioTools/ofertas que solo mencionan el término
    # de pasada en el cuerpo ("vital para...", librerías "for Kontakt"
    # con título de otra cosa).
    if not any(_token_in(tok, title or "") for tok in tokens):
        # Resultado de índice tipo buscador: el término puede estar solo
        # en la descripción que devuelve el índice y aun así ser el hilo
        # que el usuario encuentra en Google. Va detrás de título (0) y
        # de descripción inequívoca con token en título (1), y nunca para
        # una búsqueda de una sola palabra ambigua ("vital para...").
        if len(tokens) == 1 and tokens[0] in _AMBIGUOUS_TOKENS:
            ctx = _AMBIGUOUS_CONTEXT.get(tokens[0])
            if ctx is None or not ctx.search(body):
                return None
        if all(_token_in(tok, body) for tok in tokens):
            return 2
        return None
    if not all(_token_in(tok, f"{title} {body}") for tok in tokens):
        return None
    for tok in tokens:
        if tok in _AMBIGUOUS_TOKENS:
            # "kit/free/pack" solo bloquean si la búsqueda entera es
            # ambigua; en "trap drumkit" el resto de tokens ya acota.
            if tok != "vital" and not all(t in _AMBIGUOUS_TOKENS for t in tokens):
                continue
            ctx = _AMBIGUOUS_CONTEXT.get(tok)
            if ctx is None or not ctx.search(f"{title} {body}"):
                return None
    return 1


_REQUEST_RE = re.compile(r"\[\s*(req|request|lf|wtb|trade)\s*\]|\b(looking for|requesting|want to buy|trade for)\b", re.IGNORECASE)


def is_request_post(title: str) -> bool:
    return bool(_REQUEST_RE.search(title or ""))


def filter_relevant(items: list[dict[str, Any]], query: str) -> list[dict[str, Any]]:
    scored = []
    for it in items:
        score = relevance_score(it.get("title") or "", it.get("summary"), query)
        if score is not None:
            scored.append((score + (10 if is_request_post(it.get('title') or '') else 0), it))
    scored.sort(key=lambda x: x[1]["published_at"], reverse=True)
    scored.sort(key=lambda x: source_priority(x[1].get("source")))
    scored.sort(key=lambda x: x[0])
    return [it for _, it in scored]


def normalize_radar_url(url: str) -> str:
    try:
        u = urlparse((url or "").strip())
    except Exception:
        return (url or "").strip().lower()
    host = (u.netloc or "").lower()
    for prefix in ("www.", "old.", "np.", "m."):
        if host.startswith(prefix):
            host = host[len(prefix):]
    path = re.sub(r"/+$", "", u.path or "")
    query = urlencode(
        [(k, v) for k, v in parse_qsl(u.query)
         if not k.lower().startswith("utm_") and k.lower() not in ("fbclid", "gclid", "ref")]
    )
    return f"{host}{path}" + (f"?{query}" if query else "")


def _title_key(item: dict[str, Any]) -> str:
    title = re.sub(r"[^a-z0-9]+", " ", (item.get("title") or "").lower()).strip()
    return f"{(item.get('source') or '').lower()}|{title}"


_NEAR_DUP_STOP = {
    "free", "demo", "the", "a", "an", "for", "and", "style", "pack",
    "preset", "presets", "download", "full", "version", "vol", "volume",
}
_NUM_WORDS = {"one": "1", "two": "2", "three": "3", "four": "4", "five": "5"}


def _near_title_tokens(item: dict[str, Any]) -> set[str]:
    raw = canonicalize_text(item.get("title") or "")
    toks = []
    for tok in re.split(r"[^a-z0-9]+", raw):
        if not tok or tok in _NEAR_DUP_STOP:
            continue
        toks.append(_NUM_WORDS.get(tok, tok))
    return set(toks)


def _is_near_duplicate(a: dict[str, Any], b: dict[str, Any]) -> bool:
    """Casi-duplicado: misma fuente, títulos casi iguales tras quitar
    [FREE]/demo/style/vol y unificar Vol 1 = Volume One. Si los números
    difieren (Vol. 1 frente a Vol. 2) NO es duplicado."""
    if (a.get("source") or "").lower() != (b.get("source") or "").lower():
        return False
    ta, tb = _near_title_tokens(a), _near_title_tokens(b)
    if len(ta) < 3 or len(tb) < 3:
        return False
    nums_a = {t for t in ta if t.isdigit()}
    nums_b = {t for t in tb if t.isdigit()}
    if nums_a != nums_b:
        return False
    return len(ta & tb) / max(1, len(ta | tb)) >= 0.8


_HTTPS = "https" + "://"
DOWNLOAD_HOSTS: dict[str, str] = {}
DOWNLOAD_HOSTS.update({"drive.google.com": "Google Drive", "docs.google.com": "Google Drive"})
DOWNLOAD_HOSTS.update({"dropbox.com": "Dropbox", "www.dropbox.com": "Dropbox"})
DOWNLOAD_HOSTS.update({"mediafire.com": "MediaFire", "www.mediafire.com": "MediaFire"})
DOWNLOAD_HOSTS.update({"pixeldrain.com": "Pixeldrain", "gofile.io": "Gofile"})
DOWNLOAD_HOSTS["mega" + ".nz"] = "Mega"
DOWNLOAD_HOSTS["pasteindex" + ".com"] = "PasteIndex"
DOWNLOAD_HOSTS["www.pasteindex" + ".com"] = "PasteIndex"
# PasteIndex es un gate, no un host de descarga abrible desde
# MonchiHub: exige Referer de kits4beats.com (o del propio
# PasteIndex) y verificacion humana; desde otro origen responde
# 302 a https://kits4beats.com/ (verificado 2026-12-14). Nunca se
# devuelve como URL a abrir ni se resuelve por detras: si es el
# unico enlace del post, se abre el post de Kits4Beats, donde el
# boton de descarga si llega al gate con el Referer correcto.
GATE_HOSTS = {"pasteindex" + ".com", "www.pasteindex" + ".com"}
_BLOCKED_EXTS = (".exe", ".dmg", ".msi", ".bat", ".scr", ".com", ".jar", ".apk")
_HREF_RE = re.compile(r'href=["\']([^"\']+)', re.IGNORECASE)
_BARE_URL_RE = re.compile(r"https?://[^\s<>\"')\]]+")


def clean_download_url(url: str) -> str | None:
    try:
        u = urlparse(html.unescape((url or "").strip()))
    except Exception:
        return None
    host = (u.netloc or "").lower().split("@")[-1].split(":")[0]
    if u.scheme != "https" or host not in DOWNLOAD_HOSTS:
        return None
    if u.path.lower().endswith(_BLOCKED_EXTS):
        return None
    if host in ("drive.google.com", "docs.google.com"):
        m = re.search(r"/file/d/([A-Za-z0-9_-]+)", u.path)
        if m:
            return _HTTPS + "drive.google.com/uc?export=download&id=" + m.group(1)
        fid = dict(parse_qsl(u.query)).get("id")
        return _HTTPS + "drive.google.com/uc?export=download&id=" + fid if fid else None
    if host.endswith("dropbox.com"):
        q = dict(parse_qsl(u.query)); q["dl"] = "1"
        return _HTTPS + "www.dropbox.com" + u.path + "?" + urlencode(q)
    return _HTTPS + host + u.path + (("?" + u.query) if u.query else "")


def download_host_label(url: str) -> str | None:
    return DOWNLOAD_HOSTS.get((urlparse(url or "").netloc or "").lower())


def is_gate_download_url(url: str | None) -> bool:
    """True si la URL es un gate (PasteIndex) que no se puede abrir
    directo desde MonchiHub: redirige a la raiz de Kits4Beats."""
    host = (urlparse(url or "").netloc or "").lower().split("@")[-1].split(":")[0]
    return host in GATE_HOSTS


def extract_download_links(text: str | None) -> list[str]:
    raw = html.unescape(text or "")
    found: list[str] = []
    for cand in _HREF_RE.findall(raw) + _BARE_URL_RE.findall(raw):
        clean = clean_download_url(cand.rstrip(".,;"))
        if clean and clean not in found:
            found.append(clean)
    return found


def download_fingerprint(item: dict[str, Any]) -> str | None:
    for text in (item.get("download_url"), item.get("url"), item.get("summary")):
        links = extract_download_links(str(text or ""))
        if links:
            u = urlparse(links[0])
            fid = dict(parse_qsl(u.query)).get("id") or u.path.strip("/")
            return u.netloc.lower() + "|" + fid.lower()
    return None



def _host_resolves_public(host: str) -> bool:
    try:
        infos = socket.getaddrinfo(host, 443, proto=socket.IPPROTO_TCP)
    except Exception:
        return False
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
            return False
    return bool(infos)


def _download_result(ok: bool, target: str | None, fallback: str,
                     host_label: str | None = None,
                     gate: bool = False) -> dict[str, Any]:
    label = host_label or (download_host_label(target) if target else None)
    return {"ok": ok, "download_url": target, "host": label,
            "mode": ("open_tab" if label in ("Mega", "MediaFire", "Kits4Beats") else "redirect") if ok else None,
            "fallback_url": fallback, "gate": gate}


async def resolve_radar_download(url: str, source: str = "") -> dict[str, Any]:
    fallback = (url or "").strip()
    direct = clean_download_url(fallback)
    if direct and not is_gate_download_url(direct):
        return _download_result(True, direct, fallback)
    host = (urlparse(fallback).netloc or "").lower()
    if host not in {"kits4beats.com", "www.kits4beats.com", "audiotools.me", "www.audiotools.me", "www.reddit.com", "old.reddit.com", "reddit.com"}:
        return _download_result(False, None, fallback)
    links: list[str] = []
    async with httpx.AsyncClient(headers={"User-Agent": USER_AGENT}, follow_redirects=False) as client:
        bare_host = host[4:] if host.startswith("www.") else host
        wp_domain = WORDPRESS_COM_SITES.get(source) or (bare_host if bare_host in WORDPRESS_COM_SITES.values() else None)
        if wp_domain:
            slug = urlparse(fallback).path.strip("/").split("/")[-1]
            if slug:
                try:
                    resp = await client.get(
                        _HTTPS + "public-api.wordpress.com/rest/v1.1/sites/" + wp_domain + "/posts/slug:" + slug,
                        params={"fields": "content,URL"}, timeout=4.0)
                    if resp.status_code == 200:
                        links = extract_download_links(str((resp.json() or {}).get("content") or ""))
                except Exception:
                    pass
        if not links and host.endswith("reddit.com"):
            try:
                resp = await client.get(fallback.rstrip("/") + ".json", timeout=3.5)
                if resp.status_code == 200:
                    links = extract_download_links(resp.text)
            except Exception:
                pass
    if not links:
        return _download_result(False, None, fallback)
    # Host directo primero: un post puede traer gate de PasteIndex y
    # ademas Pixeldrain/Drive/MediaFire; el gate nunca se abre desde
    # MonchiHub (Referer + verificacion humana, ver GATE_HOSTS).
    direct_links = [link for link in links if not is_gate_download_url(link)]
    if direct_links:
        # Solo redirigimos/abrimos pestana en el navegador del usuario:
        # el servidor nunca fetchea el destino, asi que no hay SSRF que
        # bloquear aqui (la whitelist de hosts ya acota el destino).
        # _host_resolves_public queda para un futuro proxy streaming.
        return _download_result(True, direct_links[0], fallback)
    if host in {"kits4beats.com", "www.kits4beats.com"} or source == "Kits4Beats":
        # Solo hay gate: abrir el post de Kits4Beats (no la raiz, no
        # el gate), donde su boton llega a PasteIndex con el Referer
        # correcto y la verificacion humana la hace el usuario.
        return _download_result(True, fallback, fallback,
                                host_label="Kits4Beats", gate=True)
    return _download_result(False, None, fallback)

def dedupe_radar_items(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    items = [it for it in items if not is_dead_radar_item(it)]
    """Deduplica por URL normalizada, título+fuente y casi-duplicados."""
    seen_urls: set[str] = set()
    seen_titles: set[str] = set()
    seen_downloads: set[str] = set()
    out: list[dict[str, Any]] = []
    for it in items:
        url_key = normalize_radar_url(it.get("url") or "")
        title_key = _title_key(it)
        fp = download_fingerprint(it)
        if url_key in seen_urls or title_key in seen_titles or (fp and fp in seen_downloads):
            for kept in out:
                if normalize_radar_url(kept.get("url") or "") == url_key or _title_key(kept) == title_key:
                    if not kept.get("thumbnail_url") and it.get("thumbnail_url"):
                        kept["thumbnail_url"] = it["thumbnail_url"]
                    break
            continue
        if any(_is_near_duplicate(it, kept) for kept in out):
            continue
        seen_urls.add(url_key)
        seen_titles.add(title_key)
        if fp:
            seen_downloads.add(fp)
        out.append(it)
    return out


def clean_html_summary(raw: str | None, max_len: int = 320) -> str | None:
    if not raw:
        return None
    text = html.unescape(_TAG_RE.sub(" ", raw)).replace("\x00", "")
    text = _WS_RE.sub(" ", text).strip()
    if not text:
        return None
    if len(text) > max_len:
        return text[: max_len - 1].rstrip() + "…"
    return text


def classify_category(title: str, default_category: str) -> str:
    t = title.lower()
    if any(k in t for k in ("loop kit", "loopkit", "sample pack", "samplepack")):
        return "pack"
    if any(k in t for k in ("drumkit", "drum kit", "808", "oneshot", "one-shot", "snare", "kick")) or re.search(r"\bkit\b", t):
        return "drumkit"
    if any(k in t for k in ("serum", "vital", "preset", "wavetable", "bank", "synth patch", "midi")):
        return "preset"
    if any(k in t for k in ("vst", "au", "plugin", "plug-in", "freeware", "compressor", "eq", "reverb")):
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


_DEAD_MARKERS = {"[deleted]", "[removed]", "deleted", "removed"}


def is_dead_reddit_post(post: dict[str, Any]) -> bool:
    """Post de Reddit que ya no existe: autor borrado, cuerpo
    [removed]/[deleted] o marcas de moderación (PullPush/Reddit JSON
    traen removed_by_category/banned_by; Arctic no los expone, pero
    sí author/selftext). Sin esto el Radar enseñaba hilos que al
    abrirlos están eliminados o baneados."""
    author = str(post.get("author") or "").strip().lower()
    if not author or author in _DEAD_MARKERS:
        return True
    for key in ("title", "selftext"):
        if str(post.get(key) or "").strip().lower() in ("[deleted]", "[removed]"):
            return True
    for key in ("removed_by_category", "banned_by", "removal_reason"):
        if post.get(key):
            return True
    meta = post.get("_meta") or {}
    if isinstance(meta, dict) and meta.get("removal_type"):
        return True
    return bool(post.get("removed") or post.get("spam"))


def is_dead_radar_item(item: dict[str, Any]) -> bool:
    """Item ya normalizado (Neon/caché/índice) claramente muerto por
    los metadatos guardados: autor [deleted] o resumen [removed]."""
    if not str(item.get("source") or "").startswith("r/"):
        return False
    author = str(item.get("author") or "").strip().lower()
    if author in _DEAD_MARKERS:
        return True
    return str(item.get("summary") or "").strip().lower() in ("[deleted]", "[removed]")


def reddit_post_id_from_url(url: str | None) -> str | None:
    m = re.search(r"reddit\.com/r/[^/]+/comments/([a-z0-9]+)", url or "", re.I)
    return m.group(1).lower() if m else None


async def verify_reddit_posts_alive(post_ids: list[str]) -> dict[str, bool]:
    """Verificación en background (nunca en la ruta síncrona): pregunta
    a Arctic por IDs y devuelve {id: vivo}. Solo marca muerto con
    evidencia (autor/cuerpo borrado); si Arctic limita o no responde,
    el ID queda fuera del dict = no tocar. Un post ausente en la
    respuesta NO se da por muerto: el archivo puede no tenerlo."""
    ids = [i for i in dict.fromkeys(post_ids) if i][:50]
    if not ids or _provider_cooling_down("arctic"):
        return {}
    url = (
        "https://arctic-shift.photon-reddit.com/api/posts/ids"
        f"?ids={','.join(ids)}"
    )
    try:
        async with httpx.AsyncClient(headers={"User-Agent": USER_AGENT}) as client:
            resp = await client.get(url, timeout=10.0)
        if resp.status_code != 200:
            if resp.status_code in (400, 422, 429):
                _trip_provider_cooldown("arctic")
            return {}
        data = resp.json().get("data") or []
    except Exception:
        return {}
    out: dict[str, bool] = {}
    for post in data if isinstance(data, list) else []:
        if isinstance(post, dict) and post.get("id"):
            out[str(post["id"]).lower()] = not is_dead_reddit_post(post)
    return out


def _parse_reddit_posts(posts: list[dict[str, Any]], subreddit: str, category: str) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    for post in posts:
        if not isinstance(post, dict) or post.get("stickied"):
            continue
        if is_dead_reddit_post(post):
            continue
        permalink = post.get("permalink", "")
        post_url = post.get("url") or (f"https://www.reddit.com{permalink}" if permalink else "")
        if not post_url:
            continue
        raw_title = (post.get("title") or "Untitled").replace("\x00", "").strip()
        if not raw_title or raw_title.lower() in ("[deleted]", "[removed]"):
            continue
        title = html.unescape(raw_title)[:300]
        created_utc = post.get("created_utc")
        published_at = (
            datetime.fromtimestamp(float(created_utc), tz=timezone.utc)
            if created_utc
            else datetime.now(timezone.utc)
        )
        selftext = post.get("selftext")
        items.append(
            {
                "title": title,
                "source": f"r/{subreddit}",
                "category": classify_category(title, category),
                "url": post_url.strip(),
                "author": post.get("author"),
                "thumbnail_url": _extract_reddit_thumbnail(post),
                "summary": clean_html_summary(selftext),
                "published_at": published_at,
            }
        )
    return items


async def _fetch_single_subreddit(
    client: httpx.AsyncClient, subreddit: str, category: str, limit: int = 45
) -> list[dict[str, Any]]:
    """
    Novedades de un subreddit: Arctic Shift una sola vez (sin reintentos
    ante 422, que es "slow down": insistir alarga el castigo), con
    fallback a PullPush y Reddit JSON. Si un proveedor limita, entra en
    enfriamiento y las siguientes consultas ni lo intentan.
    """
    as_url = f"https://arctic-shift.photon-reddit.com/api/posts/search?subreddit={subreddit}&limit={limit}&sort=desc"
    if not _provider_cooling_down("arctic"):
        try:
            resp = await client.get(as_url, timeout=10.0)
            if resp.status_code == 200:
                data = resp.json().get("data") or []
                if isinstance(data, list) and data:
                    return _parse_reddit_posts(data, subreddit, category)
            elif resp.status_code in (422, 429):
                _trip_provider_cooldown("arctic")
        except Exception:
            pass

    pp_url = (
        f"https://api.pullpush.io/reddit/search/submission/"
        f"?subreddit={subreddit}&sort=desc&sort_type=created_utc&size={min(limit, 25)}"
    )
    try:
        resp = (
            None
            if _provider_cooling_down("pullpush")
            else await client.get(pp_url, timeout=8.0)
        )
        if resp is not None and resp.status_code == 200:
            data = resp.json().get("data") or []
            if isinstance(data, list) and data:
                return _parse_reddit_posts(data, subreddit, category)
        elif resp is not None and resp.status_code in (422, 429):
            _trip_provider_cooldown("pullpush")
    except Exception:
        pass

    reddit_url = f"https://www.reddit.com/r/{subreddit}/new.json?limit={min(limit, 25)}&raw_json=1"
    try:
        resp = await client.get(reddit_url, timeout=8.0)
        if resp.status_code == 200:
            children = resp.json().get("data", {}).get("children", [])
            posts = [c.get("data", {}) for c in children if isinstance(c, dict)]
            return _parse_reddit_posts(posts, subreddit, category)
    except Exception:
        pass

    return []


async def _fetch_all_reddit_paced(client: httpx.AsyncClient, limit_per_sub: int = 45) -> list[dict[str, Any]]:
    """
    Recorre los subreddits secuencialmente con una pausa breve para respetar
    el rate-limit de Arctic Shift y evitar respuestas 422.
    """
    out: list[dict[str, Any]] = []
    for idx, src in enumerate(REDDIT_SOURCES):
        if idx > 0:
            await asyncio.sleep(0.9)
        sub_items = await _fetch_single_subreddit(
            client, src["subreddit"], src["category"], limit=limit_per_sub
        )
        out.extend(sub_items)
    return out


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
        if tag == "enclosure" and child.attrib.get("type", "").startswith("image/"):
            u = child.attrib.get("url", "")
            if u.startswith("http"):
                return u
    m = _IMG_RE.search(raw_html or "")
    if m and m.group(1).startswith("http"):
        return html.unescape(m.group(1))
    return None


async def _fetch_rss_single_page(
    client: httpx.AsyncClient, source_name: str, feed_url: str, category: str
) -> list[dict[str, Any]]:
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

        for entry in entries[:25]:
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
                raw_summary = _find_child_text(entry, "encoded", "description") or ""
                pub_raw = _find_child_text(entry, "pubDate", "date")
                author = _find_child_text(entry, "creator", "author") or source_name

            if not link:
                continue

            title_clean = html.unescape(title).replace("\x00", "").strip()[:300]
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


async def _fetch_rss_multi_page(
    client: httpx.AsyncClient, source_name: str, feed_url: str, category: str, pages: int = 1
) -> list[dict[str, Any]]:
    all_rss: list[dict[str, Any]] = []
    for p in range(1, max(1, pages) + 1):
        page_url = feed_url if p == 1 else f"{feed_url.rstrip('/')}/?paged={p}"
        batch = await _fetch_rss_single_page(client, source_name, page_url, category)
        if not batch:
            break
        all_rss.extend(batch)
    return all_rss


async def fetch_all_radar_items(limit_per_sub: int = 45) -> list[dict[str, Any]]:
    async with httpx.AsyncClient(headers={"User-Agent": USER_AGENT}, follow_redirects=True) as client:
        reddit_task = _fetch_all_reddit_paced(client, limit_per_sub=limit_per_sub)
        rss_tasks = [
            _fetch_rss_multi_page(
                client, src["name"], src["url"], src["category"], pages=int(src.get("pages", 1))
            )
            for src in RSS_SOURCES
        ]
        results = await asyncio.gather(reddit_task, *rss_tasks, return_exceptions=True)

    all_items: list[dict[str, Any]] = []
    for res in results:
        if isinstance(res, list):
            all_items.extend(res)
    return dedupe_radar_items(all_items)


async def _search_single_subreddit(
    client: httpx.AsyncClient,
    subreddit: str,
    category: str,
    query: str,
    limit: int = 25,
    arctic_gate: asyncio.Semaphore | None = None,
) -> list[dict[str, Any]]:
    # 1. Arctic Shift por título, probando la variante pegada si la hay
    #    ("drumkit" además de "drum kit"). Una petición a la vez en toda
    #    la búsqueda (arctic_gate) y sin reintentos: un 422 es
    #    "Timeout. Maybe slow down a bit", así que se abre el
    #    cortocircuito y el resto de subreddits ni lo intentan; pasan
    #    directos al respaldo en vez de quemar 7 s cada uno y dejar la
    #    búsqueda en 0 al agotarse el presupuesto.
    rate_limited = _provider_cooling_down("arctic")
    # Alias corto PRIMERO y acumulado entre variantes. Causa del fallo
    # "nine vicious" sin Reddit: Arctic agota su timeout (422) con el
    # nombre completo de dos palabras raras, se abría el cortocircuito
    # y el alias "9vicious" (una sola palabra, el que sí encuentra los
    # hilos) nunca se intentaba. Igual con "playboi carti"/"carti" o
    # "rexv2"/"rex v2": el alias va primero, un 422 en una variante no
    # impide probar la siguiente y los hits de todas se suman.
    variants: list[str] = []
    for cand in alias_search_terms(query) + search_query_variants(query):
        if cand.lower() not in {v.lower() for v in variants}:
            variants.append(cand)
    collected: list[dict[str, Any]] = []
    seen_urls: set[str] = set()

    def _add(hits: list[dict[str, Any]]) -> None:
        for hit in hits:
            key = normalize_radar_url(hit.get("url") or "")
            if key and key not in seen_urls:
                seen_urls.add(key)
                collected.append(hit)

    if not rate_limited:
        # Arctic: máximo 2 variantes (alias + término) para no quemar
        # su límite ni el presupuesto; PullPush prueba todas.
        arctic_variants = variants[:2]
        for idx, variant in enumerate(arctic_variants):
            if _provider_cooling_down("arctic"):
                rate_limited = True
                break
            as_search_url = (
                f"https://arctic-shift.photon-reddit.com/api/posts/search"
                f"?subreddit={subreddit}&title={quote_plus(variant)}&limit={limit}&sort=desc"
                "&fields=id,title,url,author,created_utc,subreddit,selftext"
            )
            try:
                if arctic_gate is not None:
                    async with arctic_gate:
                        if _provider_cooling_down("arctic"):
                            rate_limited = True
                            break
                        resp = await client.get(as_search_url, timeout=6.0)
                else:
                    resp = await client.get(as_search_url, timeout=6.0)
            except Exception:
                continue
            if resp.status_code == 200:
                data = resp.json().get("data") or []
                if isinstance(data, list) and data:
                    _add(filter_relevant(
                        _parse_reddit_posts(data, subreddit, category), query
                    )[:limit])
                continue
            if resp.status_code in (422, 429):
                rate_limited = True
                # Solo se abre el cortocircuito si ya no quedan
                # variantes por probar en este subreddit.
                if idx == len(arctic_variants) - 1:
                    _trip_provider_cooldown("arctic")
                continue
            break

    # 2. PullPush como respaldo de búsqueda, también alias primero y
    # acumulando: si Arctic limitó en el nombre completo, el alias
    # todavía puede entrar por aquí.
    if not _provider_cooling_down("pullpush"):
        for idx, variant in enumerate(variants):
            if _provider_cooling_down("pullpush"):
                rate_limited = True
                break
            pp_url = (
                f"https://api.pullpush.io/reddit/search/submission/"
                f"?subreddit={subreddit}&title={quote_plus(variant)}"
                f"&sort=desc&sort_type=created_utc&size={min(limit, 25)}"
            )
            try:
                resp = await client.get(pp_url, timeout=4.0)
            except Exception:
                continue
            if resp.status_code == 200:
                data = resp.json().get("data") or []
                if isinstance(data, list) and data:
                    _add(filter_relevant(
                        _parse_reddit_posts(data, subreddit, category), query
                    )[:limit])
                continue
            if resp.status_code in (422, 429):
                rate_limited = True
                if idx == len(variants) - 1:
                    _trip_provider_cooldown("pullpush")
                continue
            break
    else:
        rate_limited = True

    if collected:
        return filter_relevant(collected, query)[:limit]
    if rate_limited:
        return []
    # 3. Último recurso: recientes del subreddit filtrados en local.
    if _provider_cooling_down("arctic"):
        return []
    as_recent_url = (
        f"https://arctic-shift.photon-reddit.com/api/posts/search"
        f"?subreddit={subreddit}&limit=60&sort=desc"
    )
    try:
        resp = await client.get(as_recent_url, timeout=4.0)
        if resp.status_code == 200:
            data = resp.json().get("data") or []
            if isinstance(data, list) and data:
                return filter_relevant(
                    _parse_reddit_posts(data, subreddit, category), query
                )[:limit]
    except Exception:
        pass
    return []


async def _search_wordpress(
    client: httpx.AsyncClient, source_name: str, feed_url: str, category: str, query: str, limit: int = 25
) -> list[dict[str, Any]]:
    base = feed_url.split("/feed")[0].rstrip("/")
    encoded_q = quote_plus(query)
    # 1. WP REST con orden por relevancia: el RSS de búsqueda devuelve por
    #    fecha y enterraba el resultado bueno (p. ej. "Serum 2" quedaba fuera
    #    de los primeros y luego el filtro de Neon lo descartaba).
    wp_url = (
        f"{base}/wp-json/wp/v2/posts?search={encoded_q}"
        f"&per_page={limit}&orderby=relevance&_embed=1"
        f"&_fields=title,link,date_gmt,date,excerpt,_links,_embedded"
    )
    wp_items: list[dict[str, Any]] = []
    try:
        resp = await client.get(wp_url, timeout=5.0)
        if resp.status_code == 200:
            posts = resp.json()
            if isinstance(posts, list):
                for post in posts:
                    link = post.get("link")
                    if not link:
                        continue
                    raw_title = (post.get("title") or {}).get("rendered") or "Untitled"
                    title_clean = html.unescape(_TAG_RE.sub("", raw_title)).replace("\x00", "")[:300]
                    raw_excerpt = (post.get("excerpt") or {}).get("rendered") or ""
                    summary = clean_html_summary(raw_excerpt)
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
                            "summary": summary,
                            "published_at": _parse_rss_date(post.get("date_gmt") or post.get("date")),
                        }
                    )
    except Exception:
        pass

    if wp_items:
        # WP busca también en el cuerpo: "vital para..." no es Vital.
        # Solo quedan título o descripción inequívoca, título primero.
        relevant = filter_relevant(wp_items, query)
        if len(relevant) >= 3 or not _is_generic_term(query):
            return relevant[:limit]
        # Artista con pocos resultados: segunda pasada con contexto
        # "drum kit" y con el alias corto, que es como se titulan.
        extra_queries = [f"{query} drum kit"] + alias_search_terms(query)[:1]
        for extra_q in extra_queries:
            try:
                resp = await client.get(
                    f"{base}/wp-json/wp/v2/posts?search={quote_plus(extra_q)}"
                    f"&per_page={limit}&orderby=relevance&_embed=1"
                    f"&_fields=title,link,date_gmt,date,excerpt,_links,_embedded",
                    timeout=5.0,
                )
                if resp.status_code != 200:
                    continue
                for post in resp.json() or []:
                    link = post.get("link")
                    if not link or any(i["url"] == link for i in wp_items):
                        continue
                    raw_title = (post.get("title") or {}).get("rendered") or "Untitled"
                    title_clean = html.unescape(_TAG_RE.sub("", raw_title)).replace("\x00", "")[:300]
                    thumb = None
                    media = ((post.get("_embedded") or {}).get("wp:featuredmedia") or [])
                    if media and isinstance(media[0], dict):
                        src = media[0].get("source_url")
                        if isinstance(src, str) and src.startswith("http"):
                            thumb = src
                    wp_items.append({
                        "title": title_clean,
                        "source": source_name,
                        "category": classify_category(title_clean, category),
                        "url": link.strip(),
                        "author": source_name,
                        "thumbnail_url": thumb,
                        "summary": clean_html_summary((post.get("excerpt") or {}).get("rendered") or ""),
                        "published_at": _parse_rss_date(post.get("date_gmt") or post.get("date")),
                    })
            except Exception:
                pass
        return filter_relevant(wp_items, query)[:limit]

    # 2. RSS de búsqueda de WordPress (Kits4Beats suele bloquear al servidor
    #    con Cloudflare; en ese caso el navegador del usuario lo intenta).
    rss_search_url = f"{base}/?s={encoded_q}&feed=rss2"
    items = await _fetch_rss_single_page(client, source_name, rss_search_url, category)
    return filter_relevant(items, query)[:limit]


# Kits4Beats y AudioTools tienen Jetpack conectado: la API pública de
# WordPress.com busca en sus posts sin clave y sin pasar por el
# Cloudflare que bloquea al servidor (y al navegador en IP de centro de
# datos) en kits4beats.com/wp-json. Verificado 2026-12-14:
# sites/kits4beats.com/posts?search=maajins -> found 27 con 9 en el
# título; rexv2 30/5, bleood 53/10, nine vicious 14/6, metro boomin
# 93/9, y CORS Access-Control-Allow-Origin: *. Es la vía principal de
# Kits4Beats; el índice tipo Google queda para Reddit/AudioTools.
WORDPRESS_COM_SITES = {
    "Kits4Beats": "kits4beats.com",
    "AudioTools": "audiotools.me",
}


async def _search_wordpress_com(
    client: httpx.AsyncClient, source_name: str, category: str, query: str, limit: int = 25
) -> list[dict[str, Any]]:
    domain = WORDPRESS_COM_SITES.get(source_name)
    if not domain:
        return []
    # Término y alias corto en paralelo: WP busca en título+cuerpo y
    # ordena por fecha, así que se piden 50 por término y la relevancia
    # se decide aquí (título primero) con filter_relevant.
    terms = [query] + [a for a in alias_search_terms(query)[:1] if a != query.lower()]

    async def _one(term: str) -> list[dict[str, Any]]:
        url = (
            f"https://public-api.wordpress.com/rest/v1.1/sites/{domain}/posts"
            f"?search={quote_plus(term)}&number=50"
            f"&fields=ID,title,URL,date,excerpt,featured_image"
        )
        try:
            resp = await client.get(url, timeout=9.0)
            if resp.status_code != 200:
                print(f"[radar-wpcom] {source_name} {term!r} estado {resp.status_code}")
                return []
            posts = (resp.json() or {}).get("posts") or []
        except Exception as exc:
            print(f"[radar-wpcom] {source_name} {term!r} error {type(exc).__name__}")
            return []
        out: list[dict[str, Any]] = []
        for post in posts:
            if not isinstance(post, dict):
                continue
            link = str(post.get("URL") or "").strip()
            title_clean = html.unescape(
                _TAG_RE.sub("", str(post.get("title") or ""))
            ).replace("\x00", "").strip()[:300]
            if not link.startswith("http") or not title_clean:
                continue
            thumb = post.get("featured_image")
            out.append(
                {
                    "title": title_clean,
                    "source": source_name,
                    "category": classify_category(title_clean, category),
                    "url": link,
                    "author": source_name,
                    "thumbnail_url": thumb if isinstance(thumb, str) and thumb.startswith("http") else None,
                    "summary": clean_html_summary(str(post.get("excerpt") or "")),
                    "published_at": _parse_rss_date(post.get("date")),
                }
            )
        return out

    per_term = await asyncio.gather(*(_one(t) for t in terms), return_exceptions=True)
    items: list[dict[str, Any]] = []
    seen: set[str] = set()
    for batch in per_term:
        if not isinstance(batch, list):
            continue
        for item in batch:
            if item["url"] in seen:
                continue
            seen.add(item["url"])
            items.append(item)
    relevant = filter_relevant(items, query)
    print(f"[radar-wpcom] {source_name} {query!r} -> {len(relevant)} relevantes")
    return relevant[:limit]


# --- Búsqueda tipo Google por fuentes -------------------------------------
# El usuario busca como en Google: un índice web ya tiene Reddit,
# Kits4Beats y AudioTools indexados desde hace años, incluidos hilos de
# 2023 que Neon (solo novedades), Arctic Shift (422 por título con
# términos raros/antiguos) y PullPush (429 a servidores) no alcanzan.
# Aquí se consulta ese índice con consultas site: por fuente y se filtra
# en local a SOLO las fuentes del Radar (subreddits permitidos,
# kits4beats.com y audiotools.me). Volumen bajo a propósito: máximo 3
# consultas por búsqueda, caché de 30 min en search_all_radar_sources y
# cortocircuito de 2 min si el índice limita. Si en Render se pone
# BRAVE_SEARCH_API_KEY se usa la API oficial de Brave Search (plan
# Search, con crédito mensual) en vez del índice público; sin clave se
# usa el índice público de Brave, que es el que hoy devuelve los hilos
# antiguos (Bing desde IP de servidor devolvía resultados basura y
# DuckDuckGo/Mojeek/Qwant bloquean con 202/403).
_INDEX_CACHE: dict[str, tuple[float, list[dict[str, Any]]]] = {}
_INDEX_CACHE_TTL = 1800.0
_INDEX_COOLDOWN_UNTIL = 0.0

_ALLOWED_SUBS = {s["subreddit"].lower(): s for s in REDDIT_SOURCES}
_INDEX_EXCLUDE_PATH = re.compile(
    r"^/(category|tag|page|author|wp-|feed|vst-plugins|free-drum-kits/?$|drum-kits/?$)"
    r"|/page/\d+/?$|archives",
    re.IGNORECASE,
)


def _js_unescape(raw: str) -> str:
    try:
        return json.loads(f'"{raw}"')
    except Exception:
        return html.unescape(raw.replace('\\"', '"').replace("\\/", "/"))


def _is_generic_term(query: str) -> bool:
    canon = canonicalize_text(query)
    return not any(
        k in canon
        for k in ("drum", "kit", "preset", "serum", "vital", "plugin", "vst",
                  "pack", "loop", "808", "snare", "kick", "sample")
    )


def _index_queries(query: str, target_source: str) -> list[tuple[str, str, int]]:
    """Consultas site: por fuente con (consulta, fuente, tope redirects).

    Orden: fuentes principales primero (Kits4Beats, que solo entra por
    el índice porque Cloudflare bloquea su búsqueda directa; Reddit,
    donde viven r/Drumkits y r/kitsupplyyy) y variantes de cobertura
    (término, término drum kit, término type drum kit, alias corto)
    para que un artista underground no se quede en 2 resultados si el
    índice tiene más. Cada consulta extra es una página del índice más
    sus redirects, así que los topes por consulta son bajos y los
    candidatos se prefiltran por relevancia antes de resolver.
    """
    generic = _is_generic_term(query)
    ctx = " drumkit" if generic else ""
    aliases = [a for a in alias_search_terms(query) if a != canonicalize_text(query)]
    short_alias = aliases[0] if aliases else None

    if target_source == "Kits4Beats":
        # Kits4Beats entra por WordPress.com (Jetpack); gastar índice
        # aquí solo quemaba el límite de Brave desde la IP de Render y
        # en producción devolvía 0 en todas las búsquedas.
        return []
    if target_source == "AudioTools":
        return [(f"site:audiotools.me {query}", "AudioTools", 8)]
    if target_source.startswith("r/"):
        qs = [(f"site:reddit.com {query}{ctx}", target_source, 10)]
        if generic:
            qs.append((f"site:reddit.com {query} type drum kit", target_source, 8))
        if short_alias:
            qs.append((f"site:reddit.com {short_alias} drumkit", target_source, 8))
        return qs
    # all: Reddit primero (r/Drumkits, r/kitsupplyyy), variantes de
    # cobertura después y AudioTools al final. Kits4Beats ya no va por
    # el índice: entra por WordPress.com y sus consultas site: eran
    # las primeras en limitar desde Render, dejando la búsqueda sin
    # índice entero y Kits4Beats en 0 en producción.
    # Alias corto primero: es como se titulan los kits y su consulta es
    # la que menos limita; si el índice corta a mitad, que ya haya
    # entrado la variante que encuentra los hilos (p. ej. "9vicious").
    qs: list[tuple[str, str, int]] = []
    if generic and short_alias:
        qs.append((f"site:reddit.com {short_alias} drumkit", "all", 8))
    qs.append((f"site:reddit.com {query}{ctx}", "all", 10))
    if generic:
        qs.append((f"site:reddit.com {query} type drum kit", "all", 8))
    qs.append((f"site:audiotools.me {query}", "AudioTools", 6))
    return qs


def _index_item_from_result(
    title: str,
    url: str,
    description: str | None,
    page_age: str | None,
    thumbnail: str | None,
    target_source: str,
) -> dict[str, Any] | None:
    """Convierte un resultado del índice en item del Radar, o None si no
    es de una fuente permitida (otro subreddit, home de subreddit,
    categoría/tag, etc.)."""
    try:
        u = urlparse(url)
    except Exception:
        return None
    host = (u.netloc or "").lower().removeprefix("www.")
    path = u.path or "/"
    clean_title = clean_html_summary(_TAG_RE.sub("", title or ""), max_len=300) or ""
    summary = clean_html_summary(_TAG_RE.sub(" ", description or ""))
    published = _parse_rss_date(page_age) if page_age else datetime.now(timezone.utc)

    if host.endswith("reddit.com"):
        m = re.match(r"^/r/([A-Za-z0-9_]+)/comments/", path)
        if not m:
            return None
        meta = _ALLOWED_SUBS.get(m.group(1).lower())
        if not meta:
            return None
        source = f"r/{meta['subreddit']}"
        if target_source.startswith("r/") and source.lower() != target_source.lower():
            return None
        clean_title = re.sub(
            r"^r/[A-Za-z0-9_]+ on Reddit:\s*", "", clean_title, flags=re.IGNORECASE
        )
        category = classify_category(clean_title, meta["category"])
        author = None
    elif host == "kits4beats.com" or host == "audiotools.me":
        source = "Kits4Beats" if host == "kits4beats.com" else "AudioTools"
        if target_source != "all" and source != target_source:
            return None
        if path in ("", "/") or _INDEX_EXCLUDE_PATH.search(path):
            return None
        if "archives" in clean_title.lower():
            return None
        clean_title = re.sub(
            r"\s*[-|]\s*(Kits4Beats|AudioTools).*$", "", clean_title, flags=re.IGNORECASE
        ).strip()
        default_cat = "pack" if source == "Kits4Beats" else "plugin"
        category = classify_category(clean_title, default_cat)
        author = source
    else:
        return None

    if not clean_title:
        return None
    return {
        "title": clean_title[:300],
        "source": source,
        "category": category,
        "url": url.strip(),
        "author": author,
        "thumbnail_url": thumbnail if thumbnail and thumbnail.startswith("http") else None,
        "summary": summary,
        "published_at": published,
    }


def _fetch_index_text_sync(url: str, timeout: float = 10.0) -> tuple[int, str]:
    """GET síncrono al índice. Con httpx el índice respondía 429 por
    huella TLS aunque curl/urllib con la misma IP y UA recibían 200;
    se ejecuta en un hilo para no bloquear el event loop."""
    # curl_cffi imita la huella TLS de Chrome: con urllib/httpx el
    # índice respondía 429 a esta misma IP aunque curl recibía 200.
    try:
        from curl_cffi import requests as curl_requests

        resp = curl_requests.get(
            url,
            headers={"User-Agent": USER_AGENT},
            impersonate="chrome",
            timeout=timeout,
        )
        return resp.status_code, resp.text
    except Exception:
        pass
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.status, resp.read().decode("utf-8", "ignore")
    except urllib.error.HTTPError as exc:
        try:
            return exc.code, exc.read().decode("utf-8", "ignore")
        except Exception:
            return exc.code, ""
    except Exception:
        return 0, ""


async def _resolve_index_redirect(
    client: httpx.AsyncClient, go_url: str, gate: asyncio.Semaphore
) -> str | None:
    """La URL real va tras el redirect /go/v1/ del índice; su página
    intermedia enlaza el destino con class="destination"."""
    async with gate:
        status, text = await asyncio.to_thread(
            _fetch_index_text_sync, f"https://search.brave.com{go_url}", 4.0
        )
    if status != 200:
        return None
    m = re.search(r'class="destination[^"]*" href="([^"]+)"', text)
    return html.unescape(m.group(1)) if m else None


async def _search_index_brave_html(
    client: httpx.AsyncClient,
    index_query: str,
    query: str,
    target_source: str,
    cap: int = 10,
    seen_title_keys: set[str] | None = None,
    force: bool = False,
) -> tuple[list[dict[str, Any]], bool]:
    """(items, ok). ok=False si el índice limitó (403/429 en la página
    de búsqueda o en la mayoría de redirects): ese parcial no debe
    cachearse como total. Antes los redirects fallidos se descartaban
    en silencio y la búsqueda se daba por completa con 0 del índice,
    cacheando el total parcial 10 minutos (metro boomin en 3)."""
    global _INDEX_COOLDOWN_UNTIL
    if not force and time.monotonic() < _INDEX_COOLDOWN_UNTIL:
        return [], False
    status, body = await asyncio.to_thread(
        _fetch_index_text_sync,
        "https://search.brave.com/search?source=web&q=" + quote_plus(index_query),
        10.0,
    )
    if status in (403, 429):
        # Enfriamiento corto: el llamante decide si prueba otra fuente o
        # reintenta; un castigo largo dejaba Kits4Beats invisible en
        # búsquedas siguientes aunque el límite ya hubiera pasado.
        _INDEX_COOLDOWN_UNTIL = time.monotonic() + 45.0
        print(f"[radar-index] limitado {status} en {index_query!r}")
        return [], False
    if status != 200:
        print(f"[radar-index] estado {status} en {index_query!r}")
        return [], False
    starts = [
        m for m in re.finditer(r'\{title:"((?:[^"\\]|\\.)*)",url:"(/go/v1/[^"]+)"', body)
    ]
    raw_results: list[dict[str, Any]] = []
    for i, m in enumerate(starts[:30]):
        seg_end = starts[i + 1].start() if i + 1 < len(starts) else m.start() + 4000
        seg = body[m.start():min(seg_end, m.start() + 4000)]

        def field(name: str) -> str | None:
            fm = re.search(rf'{name}:"((?:[^"\\]|\\.)*)"', seg)
            return _js_unescape(fm.group(1)) if fm else None

        raw_results.append(
            {
                "title": _js_unescape(m.group(1)),
                "go_url": m.group(2),
                "description": field("description"),
                "page_age": field("page_age"),
                "hostname": (field("hostname") or "").lower(),
                "path": field("path") or "",
                "thumbnail": field("original"),
            }
        )

    # Filtrar por fuente y relevancia ANTES de resolver redirects:
    # cada redirect es una petición más al índice y resolver resultados
    # que luego el filtro de relevancia descarta (p. ej. colecciones de
    # otros artistas en la consulta de Kits4Beats) quemaba el límite y
    # dejaba fuera las fuentes siguientes. Fuentes principales primero.
    candidates: list[dict[str, Any]] = []
    for r in raw_results:
        host = r["hostname"].removeprefix("www.")
        if host.endswith("reddit.com"):
            pm = re.search(r"r/([A-Za-z0-9_]+)", r["path"], re.IGNORECASE)
            if not pm or pm.group(1).lower() not in _ALLOWED_SUBS:
                continue
            if target_source.startswith("r/") and (
                f"r/{pm.group(1)}".lower() != target_source.lower()
            ):
                continue
            r["source_hint"] = f"r/{_ALLOWED_SUBS[pm.group(1).lower()]['subreddit']}"
        elif host in ("kits4beats.com", "audiotools.me"):
            r["source_hint"] = "Kits4Beats" if host == "kits4beats.com" else "AudioTools"
            if target_source not in ("all", r["source_hint"]):
                continue
        else:
            continue
        clean_title = clean_html_summary(_TAG_RE.sub("", r["title"] or ""), max_len=300) or ""
        if relevance_score(clean_title, r["description"], query) is None:
            continue
        title_key = f"{r['source_hint'].lower()}|{re.sub(r'[^a-z0-9]+', ' ', clean_title.lower()).strip()}"
        if seen_title_keys is not None and title_key in seen_title_keys:
            continue
        r["title_key"] = title_key
        candidates.append(r)

    # Intercalado por fuente: si se ordena solo por prioridad, el tope
    # lo llena r/Drumkits y r/kitsupplyyy/trading nunca entran.
    per_source_idx: dict[str, int] = {}
    for r in candidates:
        idx_in_source = per_source_idx.get(r["source_hint"], 0)
        r["idx_in_source"] = idx_in_source
        per_source_idx[r["source_hint"]] = idx_in_source + 1
    candidates.sort(key=lambda r: (r["idx_in_source"], source_priority(r["source_hint"])))
    candidates = candidates[:cap]
    if seen_title_keys is not None:
        seen_title_keys.update(r["title_key"] for r in candidates)
    gate = asyncio.Semaphore(5)
    resolved = await asyncio.gather(
        *(_resolve_index_redirect(client, r["go_url"], gate) for r in candidates),
        return_exceptions=True,
    )
    items: list[dict[str, Any]] = []
    for r, url in zip(candidates, resolved):
        if not isinstance(url, str) or not url:
            continue
        item = _index_item_from_result(
            r["title"], url, r["description"], r["page_age"], r["thumbnail"],
            target_source,
        )
        if item:
            items.append(item)
    resolved_ok = sum(1 for u in resolved if isinstance(u, str) and u)
    ok = not candidates or resolved_ok * 2 >= len(candidates)
    if not ok:
        _INDEX_COOLDOWN_UNTIL = time.monotonic() + 45.0
        print(
            f"[radar-index] redirects fallidos {resolved_ok}/{len(candidates)}"
            f" en {index_query!r}"
        )
    return items, ok


async def _search_index_brave_api(
    client: httpx.AsyncClient,
    api_key: str,
    index_query: str,
    query: str,
    target_source: str,
) -> tuple[list[dict[str, Any]], bool]:
    """API oficial de Brave Search (si hay clave en Render)."""
    global _INDEX_COOLDOWN_UNTIL
    if time.monotonic() < _INDEX_COOLDOWN_UNTIL:
        return [], False
    try:
        resp = await client.get(
            "https://api.search.brave.com/res/v1/web/search",
            params={"q": index_query, "count": 20},
            headers={"X-Subscription-Token": api_key, "Accept": "application/json"},
            timeout=10.0,
        )
    except Exception:
        return [], False
    if resp.status_code in (403, 429):
        _INDEX_COOLDOWN_UNTIL = time.monotonic() + 45.0
        return [], False
    if resp.status_code != 200:
        return [], False
    try:
        results = (resp.json().get("web") or {}).get("results") or []
    except Exception:
        return [], False
    items: list[dict[str, Any]] = []
    for r in results:
        if not isinstance(r, dict):
            continue
        thumb = ((r.get("thumbnail") or {}).get("src"))
        item = _index_item_from_result(
            r.get("title") or "",
            r.get("url") or "",
            r.get("description"),
            r.get("page_age") or r.get("age"),
            thumb,
            target_source,
        )
        if item:
            items.append(item)
    return items, True


async def search_index_sources(
    client: httpx.AsyncClient, query: str, target_source: str = "all"
) -> tuple[list[dict[str, Any]], bool]:
    """Búsqueda tipo Google limitada a las fuentes del Radar.

    Devuelve (items, completo). completo=False si el índice limitó
    (429/cooldown) y alguna consulta site: no se pudo hacer: ese
    resultado parcial NO debe cachearse como si fuera el total, o
    repetir la búsqueda devuelve lo mismo incompleto durante minutos
    (metro boomin se quedó en 3 resultados así).
    """
    cache_key = f"{target_source}|{canonicalize_text(query)}"
    cached = _INDEX_CACHE.get(cache_key)
    if cached and time.monotonic() - cached[0] < _INDEX_CACHE_TTL:
        return list(cached[1]), True
    api_key = (os.getenv("BRAVE_SEARCH_API_KEY") or "").strip()
    queries = _index_queries(query, target_source)
    # En serie con pausa: consultas site: en paralelo hacían que el
    # índice respondiera 429 y las fuentes siguientes quedaran fuera.
    # Si una consulta limita NO se abandona la búsqueda entera (antes
    # Kits4Beats, la primera, fallaba y Reddit/AudioTools ni se
    # intentaban: en pantalla solo quedaba lo del navegador): se
    # reintenta una vez si aún no hay nada y, si no, se prueba la
    # siguiente fuente; dos fallos seguidos sí paran.
    items: list[dict[str, Any]] = []
    complete = True
    started = time.monotonic()
    seen_title_keys: set[str] = set()
    consecutive_failures = 0

    async def _run(iq: str, src: str, cap: int, force: bool):
        if api_key:
            return await _search_index_brave_api(client, api_key, iq, query, src)
        return await _search_index_brave_html(
            client, iq, query, src, cap=cap,
            seen_title_keys=seen_title_keys, force=force,
        )

    for idx, (iq, src, cap) in enumerate(queries):
        # Plazo interno: si una consulta se alarga, se devuelve lo ya
        # conseguido en vez de que el wait_for del llamante cancele la
        # vía entera y se pierdan también las fuentes que sí entraron.
        if idx and time.monotonic() - started > 19.0:
            complete = False
            break
        # Con resultados de sobra de las fuentes principales no se
        # quema más índice en variantes: el total ya es amplio.
        if idx >= 2 and len(items) >= 40:
            break
        if idx:
            await asyncio.sleep(0.6)
        q_started = time.monotonic()
        try:
            res, ok = await _run(iq, src, cap, force=idx > 0)
        except Exception:
            res, ok = [], False
        if not ok and not items and consecutive_failures == 0:
            # Reintento único tras pausa: un 429 transitorio en la
            # primera consulta (Kits4Beats) dejaba la búsqueda sin
            # índice entero.
            await asyncio.sleep(2.5)
            try:
                res, ok = await _run(iq, src, cap, force=True)
            except Exception:
                res, ok = [], False
        if ok:
            consecutive_failures = 0
        else:
            complete = False
            consecutive_failures += 1
            if consecutive_failures >= 2:
                break
        items.extend(res)
        print(
            f"[radar-index] {iq!r} -> {len(res)} ok={ok}"
            f" en {time.monotonic() - q_started:.1f}s"
        )
    print(
        f"[radar-index] {query!r} -> {len(items)} items"
        f" completo={complete} en {time.monotonic() - started:.1f}s"
    )
    # Relevancia de buscador: título primero, descripción después, sin
    # descartar lo que el índice devuelve como relevante para la fuente.
    items = dedupe_radar_items(filter_relevant(items, query))
    if items and complete:
        _INDEX_CACHE[cache_key] = (time.monotonic(), list(items))
    return items, complete


_SEARCH_CACHE: dict[str, tuple[float, list[dict[str, Any]], float]] = {}
_SEARCH_CACHE_TTL = 21600.0  # 6 h
# Caché negativa corta: si una búsqueda acaba de dar 0 porque las fuentes
# limitaban, repetirla al instante solo vuelve a golpearlas. Neon y el
# navegador siguen respondiendo en pantalla mientras tanto.
_SEARCH_EMPTY_CACHE: dict[str, float] = {}
_SEARCH_EMPTY_TTL = 60.0


async def search_all_radar_sources(
    query: str, target_source: str = "all", limit_per_source: int = 25, full: bool = False
) -> list[dict[str, Any]]:
    """full=False: sincrono rapido sin Reddit-servidor ni Brave HTML.
    full=True: vias lentas en segundo plano para indexar en Neon."""
    clean_q = query.strip()
    if not clean_q:
        return []
    cache_key = f"{target_source}|{canonicalize_text(clean_q)}|{limit_per_source}|{int(full)}"
    cached = _SEARCH_CACHE.get(cache_key)
    if cached and time.monotonic() - cached[0] < cached[2]:
        return list(cached[1])
    empty_at = _SEARCH_EMPTY_CACHE.get(cache_key)
    if empty_at and time.monotonic() - empty_at < _SEARCH_EMPTY_TTL:
        return list(cached[1]) if cached else []

    q_lower = clean_q.lower()
    if target_source.startswith("r/"):
        sub_name = target_source[2:]
        reddit_targets = [s for s in REDDIT_SOURCES if s["subreddit"].lower() == sub_name.lower()]
        rss_targets: list[dict[str, Any]] = []
    elif target_source != "all":
        reddit_targets = []
        rss_targets = [s for s in RSS_SOURCES if s["name"].lower() == target_source.lower()]
    else:
        # Enrutado por categoría: buscar drum kits en r/SerumPresets y
        # r/VitalSynth solo quema el rate-limit de Arctic/PullPush y era
        # parte de que la búsqueda en vivo devolviera 0. Neon y el
        # navegador siguen cubriendo todas las fuentes.
        canon_q = canonicalize_text(clean_q)
        if any(k in canon_q for k in ("drum", "808", "snare", "kick", "hi hat", "percussion", "boom bap")):
            wanted = {"Drumkits", "kitsupplyyy", "tradingdrumkits", "freedrumkits", "LoopKits"}
        elif "serum" in canon_q:
            wanted = {"SerumPresets", "LoopKits", "Drumkits", "kitsupplyyy"}
        elif "vital" in canon_q:
            wanted = {"VitalSynth", "FreeVST"}
        else:
            # Término genérico ("maajins", "opium", "metro boomin"):
            # en el servidor solo los subreddits de kits/loops, que es
            # donde viven esos resultados. Buscar los 7 en serie era
            # quemar el límite de Arctic y agotar el presupuesto antes
            # de llegar a r/LoopKits. El navegador busca en los 7 a la
            # vez con una sola petición multi-sub, el archivo PullPush desde
            # el navegador y Neon cubren el resto.
            wanted = {"Drumkits", "kitsupplyyy", "tradingdrumkits", "freedrumkits", "LoopKits", "FreeVST"}
        reddit_targets = sorted(
            [src for src in REDDIT_SOURCES if src["subreddit"] in wanted],
            key=lambda s: 0 if q_lower in s["subreddit"].lower() else 1,
        )
        # Kits4Beats bloquea al servidor con Cloudflare en su dominio,
        # pero entra por la API pública de WordPress.com (Jetpack), ver
        # _search_wordpress_com. AudioTools directo sigue como está.
        rss_targets = [s for s in RSS_SOURCES if s["name"] != "Kits4Beats"]

    collected_reddit: list[dict[str, Any]] = []

    async def _parallel_reddit_search(client: httpx.AsyncClient) -> None:
        # Dos subreddits a la vez, pero Arctic de uno en uno: Arctic se
        # satura en paralelo (422 "slow down") y, si limita, el
        # cortocircuito hace que los demás ni lo intenten y pasen
        # directos a PullPush, que sí va en paralelo. Antes todo iba en
        # serie con presupuesto de 16 s y la búsqueda se quedaba en 0.
        semaphore = asyncio.Semaphore(2)
        arctic_gate = asyncio.Semaphore(1)

        async def _one(idx: int, src: dict[str, Any]) -> None:
            await asyncio.sleep(0.4 * idx)
            async with semaphore:
                hits = await _search_single_subreddit(
                    client,
                    src["subreddit"],
                    src["category"],
                    clean_q,
                    limit=limit_per_source,
                    arctic_gate=arctic_gate,
                )
                collected_reddit.extend(hits)

        await asyncio.gather(
            *(_one(idx, src) for idx, src in enumerate(reddit_targets)),
            return_exceptions=True,
        )

    async with httpx.AsyncClient(headers={"User-Agent": USER_AGENT}, follow_redirects=True) as client:
        rss_tasks = [
            asyncio.wait_for(
                _search_wordpress(client, src["name"], src["url"], src["category"], clean_q, limit=limit_per_source),
                timeout=3.0,
            )
            for src in rss_targets
        ]
        # WordPress.com (Jetpack): vía principal de Kits4Beats y respaldo
        # de AudioTools. Sin clave, sin Cloudflare, ~2-3 s verificados.
        wpcom_names = (
            ["Kits4Beats", "AudioTools"]
            if target_source == "all"
            else [target_source] if target_source in WORDPRESS_COM_SITES else []
        )
        wpcom_tasks = [
            asyncio.wait_for(
                _search_wordpress_com(
                    client,
                    name,
                    "pack" if name == "Kits4Beats" else "plugin",
                    clean_q,
                    limit=max(limit_per_source, 50),
                ),
                timeout=4.0 if not full else 12.0,
            )
            for name in wpcom_names
        ]
        reddit_bounded = asyncio.wait_for(_parallel_reddit_search(client), timeout=14.0 if full else 0.01)
        # Vía principal tipo Google: índice web con consultas site: por
        # fuente. Es la que encuentra hilos antiguos (2023) que Neon,
        # Arctic y PullPush no alcanzan. Las demás vías complementan.
        index_bounded = asyncio.wait_for(
            search_index_sources(client, clean_q, target_source=target_source),
            timeout=23.0 if full or os.getenv('BRAVE_SEARCH_API_KEY') else 0.01,
        )
        results = await asyncio.gather(
            reddit_bounded, index_bounded, *rss_tasks, *wpcom_tasks,
            return_exceptions=True,
        )

    all_items: list[dict[str, Any]] = list(collected_reddit)
    index_complete = False
    for res in results[1:]:
        if isinstance(res, tuple):  # vía índice: (items, completo)
            all_items.extend(res[0])
            index_complete = bool(res[1])
        elif isinstance(res, list):
            all_items.extend(res)

    result = dedupe_radar_items(filter_relevant(all_items, clean_q))
    if result:
        # Si el índice limitó, el total es parcial: caché corta para
        # que repetir la búsqueda pasado el enfriamiento traiga el
        # resto en vez de servir lo incompleto 10 minutos.
        ttl = _SEARCH_CACHE_TTL if (index_complete or not full) else 60.0
        _SEARCH_CACHE[cache_key] = (time.monotonic(), list(result), ttl)
        _SEARCH_EMPTY_CACHE.pop(cache_key, None)
        return result
    # Sin resultados en vivo (p. ej. Arctic/PullPush limitando): servir
    # la caché anterior aunque haya caducado antes que un 0, y no volver
    # a golpear las fuentes con la misma búsqueda durante un minuto.
    _SEARCH_EMPTY_CACHE[cache_key] = time.monotonic()
    return list(cached[1]) if cached else []
