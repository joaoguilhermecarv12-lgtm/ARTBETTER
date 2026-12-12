"""ARTBETTER · 3 Players via addons Stremio configuráveis no Render.

Player 1: Legendado (PLAYER1_ADDON_URL)
Player 2: PT-BR Dublado (PLAYER2_ADDON_URL)
Player 3: PT-BR Dublado (PLAYER3_ADDON_URL)
"""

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
SUB_RE = re.compile(r"legend|subbed|\bsub\b|\beng\b|ingles|ingl[eê]s", re.I)
QUAL_RE = re.compile(r"2160p|4k|1080p|720p|480p|360p", re.I)

DEFAULT_PLAYER1_ADDON_URL = "https://froststream.cc/manifest.json"
DEFAULT_PLAYER2_ADDON_URL = "https://webstreamr.hayd.uk/manifest.json"
DEFAULT_PLAYER3_ADDON_URL = "https://froststream.cc/manifest.json"
DEFAULT_HEALTH_URL = "https://uptime.ibbylabs.dev/v1/health/stremio-service-cinemeta"

PLAYER_CONFIGS = (
    {
        "player": 1,
        "grupo": 1,
        "env_var": "PLAYER1_ADDON_URL",
        "default_url": DEFAULT_PLAYER1_ADDON_URL,
        "label_idioma": "Legendado",
        "slot_label": "Player 1 · Legendado",
    },
    {
        "player": 2,
        "grupo": 2,
        "env_var": "PLAYER2_ADDON_URL",
        "default_url": DEFAULT_PLAYER2_ADDON_URL,
        "label_idioma": "PT-BR",
        "slot_label": "Player 2 · PT-BR Dublado",
    },
    {
        "player": 3,
        "grupo": 3,
        "env_var": "PLAYER3_ADDON_URL",
        "default_url": DEFAULT_PLAYER3_ADDON_URL,
        "label_idioma": "PT-BR",
        "slot_label": "Player 3 · PT-BR Dublado",
    },
)

try:
    from playback import url_proxy
except ImportError:  # pragma: no cover
    url_proxy = None


def _clean_addon_url(raw_val: str | None, fallback: str) -> str:
    val = (raw_val or "").strip()
    # Guard against accidentally pasted markdown link syntax like [url](url
    if "](" in val:
        val = val.split("](", 1)[-1].rstrip(")").strip()
    if not val:
        val = fallback
    base = val.rstrip("/")
    return re.sub(r"/manifest\.json$", "", base, flags=re.I)


def player_addon_bases() -> dict[int, str]:
    bases: dict[int, str] = {}
    for cfg in PLAYER_CONFIGS:
        bases[cfg["player"]] = _clean_addon_url(os.getenv(cfg["env_var"]), cfg["default_url"])
    return bases


def addon_health_status() -> dict:
    health_url = (
        (os.getenv("PLAYER_HEALTH_URL") or os.getenv("PLAYER1_HEALTH_URL") or "").strip()
        or DEFAULT_HEALTH_URL
    )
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


def _classificar_idioma(texto: str, player_num: int, padrao_idioma: str) -> str:
    if player_num == 1:
        if SUB_RE.search(texto):
            return "Legendado"
        if DUB_RE.search(texto) and not SUB_RE.search(texto):
            return "Legendado"
        return padrao_idioma
    # Players 2 e 3: foco em PT-BR Dublado
    if DUB_RE.search(texto):
        return "PT-BR"
    return padrao_idioma


def _normalizar_para_player(stream: dict, addon_base: str, cfg: dict) -> dict | None:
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

    player_num = int(cfg["player"])
    texto = " ".join(str(stream.get(k) or "") for k in ("name", "title", "description"))
    qualidade = QUAL_RE.search(texto)
    if externo:
        tipo = "externo"
    else:
        tipo = "hls" if ".m3u8" in url.lower().split("?")[0] else "direto"

    raw_nome = " ".join(str(stream.get("name") or "").split())
    nome = raw_nome if raw_nome else cfg["slot_label"]
    idioma = _classificar_idioma(texto, player_num, cfg["label_idioma"])

    item = {
        "nome": nome,
        "titulo": " · ".join(str(stream.get("title") or "").split("\n"))[:140],
        "descricao": (
            " · ".join(str(stream.get("description") or stream.get("title") or "").split("\n"))[:140]
            or f"{cfg['slot_label']} · {addon_base}"
        ),
        "url": url,
        "tipo": tipo,
        "player": player_num,
        "grupo": cfg["grupo"],
        "qualidade": qualidade.group(0).upper() if qualidade else "HD",
        "idioma": idioma,
        "addon_url": addon_base,
    }
    if tipo != "externo" and url_proxy is not None:
        item["proxy_url"] = url_proxy(url)
    return item


def _buscar_streams_addon(addon_base: str, caminho: str) -> list[dict]:
    if not addon_base or not HTTP_RE.match(addon_base):
        return []
    try:
        r = requests.get(
            addon_base + caminho,
            headers={"User-Agent": UA, "Accept": "application/json"},
            timeout=12,
        )
        r.raise_for_status()
        raw_streams = (r.json() or {}).get("streams") or []
        return raw_streams if isinstance(raw_streams, list) else []
    except (requests.RequestException, ValueError, AttributeError):
        return []


def streams_para_episodio(media_id, tipo, temporada, episodio, imdb_id="") -> list[dict]:
    """Retorna streams organizados para os 3 players:
    - Player 1: Legendado
    - Player 2: PT-BR Dublado
    - Player 3: PT-BR Dublado
    """
    tipo = "movie" if tipo == "movie" else "tv"
    imdb = (imdb_id or "").strip() or _imdb(str(media_id), tipo)
    if not imdb:
        return []

    if tipo == "movie":
        caminho = f"/stream/movie/{quote(imdb, safe=':')}.json"
    else:
        video_id = f"{imdb}:{int(temporada)}:{int(episodio)}"
        caminho = f"/stream/series/{quote(video_id, safe=':')}.json"

    bases = player_addon_bases()
    cache_addon: dict[str, list[dict]] = {}
    saida: list[dict] = []

    for cfg in PLAYER_CONFIGS:
        p_num = int(cfg["player"])
        base = bases[p_num]
        if base not in cache_addon:
            cache_addon[base] = _buscar_streams_addon(base, caminho)

        raw_streams = cache_addon[base]
        vistos_no_player: set[str] = set()
        itens_player: list[dict] = []

        for st in raw_streams:
            item = _normalizar_para_player(st, base, cfg)
            if not item or item["url"] in vistos_no_player:
                continue
            vistos_no_player.add(item["url"])
            itens_player.append(item)

        if p_num == 1:
            # Prioriza itens legendados no Player 1, mas mantém streams do addon caso nenhum explicite "legendado"
            itens_player.sort(
                key=lambda s: (
                    0 if ("legend" in (s["titulo"] + " " + s["descricao"]).lower() or s["idioma"] == "Legendado") else 1,
                    s["qualidade"] != "1080P",
                )
            )
        else:
            # Players 2 e 3: prioriza PT-BR Dublado no topo
            itens_player.sort(
                key=lambda s: (
                    0 if (s["idioma"] == "PT-BR" or DUB_RE.search(s["titulo"] + " " + s["descricao"])) else 1,
                    s["qualidade"] != "1080P",
                )
            )

        saida.extend(itens_player)

    return saida
