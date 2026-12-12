"""ARTBETTER · fontes de reprodução obtidas exclusivamente dos addons do ambiente.

Variáveis (Render > Environment): PLAYER1_ADDON_URL, PLAYER2_ADDON_URL, PLAYER3_ADDON_URL
(URL do manifest.json ou da base do addon Stremio). Nenhum link de terceiros fica no código.

Uso na rota existente de backend/app.py:

    from player_sources import streams_para_episodio

    @app.get("/api/assistir/<tmdb_id>/<int:temporada>/<int:episodio>")
    def assistir(tmdb_id, temporada, episodio):
        streams = streams_para_episodio(
            tmdb_id, request.args.get("type", "tv"), temporada, episodio,
            request.args.get("imdb_id", ""),
        )
        return jsonify({"streams": streams})
"""
import os
import re
from concurrent.futures import ThreadPoolExecutor

import requests

TMDB = "https://api.themoviedb.org/3"
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/124.0 Safari/537.36")
HTTP_RE = re.compile(r"^https?://", re.I)
DUB_RE = re.compile(r"pt[- ]?br|dubl|dual|portugu[eê]s|\bpor\b|\bdub\b", re.I)
QUAL_RE = re.compile(r"2160p|4k|1080p|720p|480p|360p", re.I)

try:  # proxy HTTPS assinado (backend/playback.py), opcional
    from playback import url_proxy
except ImportError:  # pragma: no cover
    url_proxy = None


def _addons():
    """[(player, base_url)] lidos só de PLAYER1/2/3_ADDON_URL."""
    lista = []
    for player in (1, 2, 3):
        valor = os.getenv(f"PLAYER{player}_ADDON_URL", "").strip().rstrip("/")
        base = re.sub(r"/manifest\.json$", "", valor)
        if base:
            lista.append((player, base))
    return lista


def _imdb(media_id, tipo):
    token = os.getenv("TMDB_READ_TOKEN", "")
    chave = os.getenv("TMDB_KEY", "")
    if not token and not chave:
        return ""
    try:
        r = requests.get(
            f"{TMDB}/{'movie' if tipo == 'movie' else 'tv'}/{media_id}/external_ids",
            params={} if token else {"api_key": chave},
            headers={"Authorization": f"Bearer {token}"} if token else {},
            timeout=10,
        )
        r.raise_for_status()
        return r.json().get("imdb_id") or ""
    except (requests.RequestException, ValueError):
        return ""


def _normalizar(stream, player):
    url = stream.get("url")
    externo = False
    if not url:
        url = stream.get("externalUrl")
        externo = True
    if not isinstance(url, str):
        return None
    url = url.strip()
    if not HTTP_RE.match(url):  # só http:// ou https://
        return None
    texto = " ".join(str(stream.get(k) or "") for k in ("name", "title", "description"))
    qualidade = QUAL_RE.search(texto)
    if externo:
        tipo = "externo"
    else:
        tipo = "hls" if ".m3u8" in url.lower().split("?")[0] else "direto"
    nome = " ".join(str(stream.get("name") or "Servidor").split())
    item = {
        "nome": nome,
        "titulo": " · ".join(str(stream.get("title") or "").split("\n"))[:140],
        "descricao": " · ".join(str(stream.get("description") or stream.get("title") or "").split("\n"))[:140],
        "url": url,
        "tipo": tipo,
        "player": player,
        "grupo": player,
        "qualidade": qualidade.group(0).upper() if qualidade else "HD",
        "idioma": "PT-BR" if DUB_RE.search(texto) else "Original",
    }
    if tipo != "externo" and url_proxy is not None and url.lower().startswith("http://"):
        item["proxy_url"] = url_proxy(url)
    return item


def _consultar(player, base, caminho):
    try:
        r = requests.get(base + caminho, headers={"User-Agent": UA}, timeout=12)
        r.raise_for_status()
        itens = (_normalizar(s, player) for s in r.json().get("streams", []))
        return [i for i in itens if i]
    except (requests.RequestException, ValueError, AttributeError):
        return []


def streams_para_episodio(media_id, tipo, temporada, episodio, imdb_id=""):
    """Lista de streams (Player 1, 2 e 3) vinda só dos addons configurados."""
    tipo = "movie" if tipo == "movie" else "tv"
    addons = _addons()
    if not addons:
        return []
    imdb = imdb_id or _imdb(media_id, tipo)
    if not imdb:
        return []
    caminho = (f"/stream/movie/{imdb}.json" if tipo == "movie"
               else f"/stream/series/{imdb}:{int(temporada)}:{int(episodio)}.json")
    with ThreadPoolExecutor(max_workers=len(addons)) as pool:
        listas = list(pool.map(lambda pa: _consultar(pa[0], pa[1], caminho), addons))
    vistos, saida = set(), []
    for lista in listas:
        for item in lista:
            if item["url"] not in vistos:
                vistos.add(item["url"])
                saida.append(item)
    # Português/PT-BR/Dublado na frente; dentro de cada faixa, mantém a ordem Player 1, 2, 3.
    saida.sort(key=lambda s: (s["idioma"] != "PT-BR", s["player"]))
    return saida
