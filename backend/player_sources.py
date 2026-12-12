"""ARTBETTER · Player 1 via addon Stremio configurável no Render."""

import os
import re
from urllib.parse import quote

import requests

TMDB = "https://api.themoviedb.org/3"
UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"
)
HTTP_RE = re.compile(r"^https?://", re.I)
DUB_RE = re.compile(r"pt[- ]?br|dubl|dual|portugu[eê]s|\bpor\b|\bdub\b", re.I)
QUAL_RE = re.compile(r"2160p|4k|1080p|720p|480p|360p", re.I)

DEFAULT_PLAYER1_ADDON_URL = "https://froststream.cc/manifest.json"
DEFAULT_HEALTH_URL = "https://uptime.ibbylabs.dev/v1/health/stremio-service-cinemeta"

try:
    from playback import url_proxy
except ImportError:  # pragma: no cover
    url_proxy = None


def player1_addon_base() -> str:
    raw = (os.getenv("PLAYER1_ADDON_URL") or "").strip() or DEFAULT_PLAYER1_ADDON_URL
    base = raw.rstrip("/")
    return re.sub(r"/manifest\.json$", "", base, flags=re.I)


def addon_health_status() -> dict:
    health_url = (os.getenv("PLAYER1_HEALTH_URL") or "").strip() or DEFAULT_HEALTH_URL
    try:
        resp = requests.get(health_url, headers={"User-Agent": UA}, timeout=6)
        ok = 200 <= resp.status_code < 300
        payload = None
        try:
            payload = resp.json()
        except ValueError:
            payload = resp.text[:200]
        return {
            "url": health_url,
            "ok": ok,
            "status_code": resp.status_code,
            "detail": payload,
        }
    except requests.RequestException as exc:
        return {
            "url": health_url,
            "ok": False,
            "status_code": None,
            "detail": str(exc),
        }


def _imdb(media_id: str, tipo: str) -> str:
    if isinstance(media_id, str) and media_id.startswith("tt"):
        return media_id
    token = os.getenv("TMDB_READ_TOKEN", "").strip()
    chave = os.getenv("TMDB_KEY", "").strip()
    if not token and not chave:
        return ""
    try:
        endpoint = "movie" if tipo == "movie" else "tv"
        r = requests.get(
            f"{TMDB}/{endpoint}/{quote(str(media_id), safe='')}/external_ids",
            params={} if token else {"api_key": chave},
            headers={"Authorization": f"Bearer {token}"} if token else {},
            timeout=10,
        )
        r.raise_for_status()
        return (r.json() or {}).get("imdb_id") or ""
    except (requests.RequestException, ValueError):
        return ""


def _normalizar(stream: dict, addon_base: str) -> dict | None:
    if not isinstance(stream, dict):
        return None
    url = stream.get("url")
    externo = False
    if not url:
        url = stream.get("externalUrl")
        externo = True
    if not isinstance(url, str):
        return None
    url = url.strip()
    if not HTTP_RE.match(url):
        return None

    texto = " ".join(str(stream.get(k) or "") for k in ("name", "title", "description"))
    qualidade = QUAL_RE.search(texto)
    if externo:
        tipo = "externo"
    else:
        tipo = "hls" if ".m3u8" in url.lower().split("?")[0] else "direto"

    nome = " ".join(str(stream.get("name") or "Player 1").split())
    item = {
        "nome": nome,
        "titulo": " · ".join(str(stream.get("title") or "").split("\n"))[:140],
        "descricao": (
            " · ".join(str(stream.get("description") or stream.get("title") or "").split("\n"))[:140]
            or f"Addon: {addon_base}"
        ),
        "url": url,
        "tipo": tipo,
        "player": 1,
        "grupo": 1,
        "qualidade": qualidade.group(0).upper() if qualidade else "HD",
        "idioma": "PT-BR" if DUB_RE.search(texto) else "Original",
        "addon_url": addon_base,
    }
    if tipo != "externo" and url_proxy is not None:
        item["proxy_url"] = url_proxy(url)
    return item


def streams_para_episodio(media_id, tipo, temporada, episodio, imdb_id="") -> list[dict]:
    """Retorna exclusivamente streams do Player 1 via PLAYER1_ADDON_URL."""
    tipo = "movie" if tipo == "movie" else "tv"
    base = player1_addon_base()
    if not base:
        return []

    imdb = (imdb_id or "").strip() or _imdb(str(media_id), tipo)
    if not imdb:
        return []

    if tipo == "movie":
        caminho = f"/stream/movie/{quote(imdb, safe=':')}.json"
    else:
        video_id = f"{imdb}:{int(temporada)}:{int(episodio)}"
        caminho = f"/stream/series/{quote(video_id, safe=':')}.json"

    try:
        r = requests.get(base + caminho, headers={"User-Agent": UA, "Accept": "application/json"}, timeout=12)
        r.raise_for_status()
        raw_streams = (r.json() or {}).get("streams") or []
    except (requests.RequestException, ValueError, AttributeError):
        return []

    vistos, saida = set(), []
    for st in raw_streams:
        item = _normalizar(st, base)
        if item and item["url"] not in vistos:
            vistos.add(item["url"])
            saida.append(item)

    saida.sort(key=lambda s: (s["idioma"] != "PT-BR", s["qualidade"] != "1080P"))
    return saida
