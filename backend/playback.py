"""ARTBETTER · fontes extras (embeds + addons PT-BR) e proxy HTTPS de streams.

Uso em backend/app.py (depois de criar o `app`):

    from playback import playback_bp
    app.register_blueprint(playback_bp)

Rotas:
  GET /api/fontes/<media_id>/<temporada>/<episodio>?type=tv|movie&imdb_id=tt...
  GET /api/proxy-sign?url=...        (exige o token de login no header Authorization)
  GET /api/proxy-stream?url=&ref=&sig=   (só aceita URLs assinadas pelo backend)
"""
import hashlib
import hmac
import ipaddress
import os
import re
import socket
from urllib.parse import quote, urljoin, urlparse

import requests
from flask import Blueprint, Response, jsonify, request, stream_with_context
from itsdangerous import BadSignature, URLSafeTimedSerializer

playback_bp = Blueprint("playback", __name__)

SECRET_KEY = os.getenv("SECRET_KEY", "troque-esta-chave-em-producao")
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/124.0 Safari/537.36")
TMDB = "https://api.themoviedb.org/3"
MAX_REDIRECTS = 5
MAX_PLAYLIST_BYTES = 2_000_000


# ---------------------------------------------------------------- proxy ----
def _assinar(url, ref=""):
    msg = f"{url}|{ref}".encode()
    return hmac.new(SECRET_KEY.encode(), msg, hashlib.sha256).hexdigest()[:40]


def url_proxy(url, ref=""):
    """Caminho relativo assinado (o frontend prefixa o API_URL)."""
    q = f"/api/proxy-stream?url={quote(url, safe='')}&sig={_assinar(url, ref)}"
    return q + (f"&ref={quote(ref, safe='')}" if ref else "")


def _publico(host):
    try:
        infos = socket.getaddrinfo(host, None)
    except socket.gaierror:
        return False
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if (ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved
                or ip.is_multicast or ip.is_unspecified):
            return False
    return bool(infos)


def _url_permitida(url):
    p = urlparse(url)
    return p.scheme in ("http", "https") and bool(p.hostname) and _publico(p.hostname)


def _cors(resp):
    resp.headers["Access-Control-Allow-Origin"] = "*"
    resp.headers["Access-Control-Allow-Methods"] = "GET, HEAD, OPTIONS"
    resp.headers["Access-Control-Allow-Headers"] = "Range, Content-Type, Authorization"
    resp.headers["Access-Control-Expose-Headers"] = "Content-Length, Content-Range, Accept-Ranges"
    return resp


def _erro(msg, status):
    return _cors(jsonify({"erro": msg})), status


def _abrir(url, ref):
    """GET com redirecionamentos manuais (cada salto é revalidado contra SSRF)."""
    for _ in range(MAX_REDIRECTS + 1):
        if not _url_permitida(url):
            return None, url
        p = urlparse(url)
        origem = ref or f"{p.scheme}://{p.netloc}/"
        headers = {
            "User-Agent": UA,
            "Accept": "*/*",
            "Accept-Encoding": "identity",
            "Accept-Language": "pt-BR,pt;q=0.9,en;q=0.7",
            "Referer": origem,
        }
        po = urlparse(origem)
        if po.scheme and po.netloc:
            headers["Origin"] = f"{po.scheme}://{po.netloc}"
        if request.headers.get("Range"):
            headers["Range"] = request.headers["Range"]
        r = requests.get(url, headers=headers, stream=True, timeout=(8, 30), allow_redirects=False)
        if r.status_code in (301, 302, 303, 307, 308) and r.headers.get("Location"):
            url = urljoin(url, r.headers["Location"])
            r.close()
            continue
        return r, url
    return None, url


def _reescrever_m3u8(texto, base, ref):
    def prox(u):
        return url_proxy(urljoin(base, u.strip()), ref)

    saida = []
    for linha in texto.splitlines():
        s = linha.strip()
        if not s:
            saida.append(linha)
        elif s.startswith("#"):
            saida.append(re.sub(r'URI="([^"]+)"', lambda m: f'URI="{prox(m.group(1))}"', linha))
        else:
            saida.append(prox(s))
    return "\n".join(saida) + "\n"


@playback_bp.route("/api/proxy-stream", methods=["GET", "HEAD", "OPTIONS"])
def proxy_stream():
    if request.method == "OPTIONS":
        return _cors(Response(status=204))
    url = request.args.get("url", "")
    ref = request.args.get("ref", "")
    if not hmac.compare_digest(request.args.get("sig", ""), _assinar(url, ref)):
        return _erro("Assinatura inválida.", 403)
    try:
        r, final = _abrir(url, ref)
    except requests.RequestException:
        return _erro("Não foi possível abrir o stream de origem.", 502)
    if r is None:
        return _erro("URL não permitida ou redirecionamentos demais.", 400)
    if r.status_code >= 400:
        status = r.status_code
        r.close()
        return _erro(f"A origem respondeu HTTP {status}.", 502)

    tipo = r.headers.get("Content-Type", "").lower()
    if ".m3u8" in final.lower().split("?")[0] or "mpegurl" in tipo:
        bruto = r.raw.read(MAX_PLAYLIST_BYTES, decode_content=True)
        r.close()
        texto = _reescrever_m3u8(bruto.decode("utf-8", "replace"), final, ref)
        resp = Response(texto, mimetype="application/vnd.apple.mpegurl")
        resp.headers["Cache-Control"] = "no-store"
        return _cors(resp)

    headers = {k: r.headers[k] for k in ("Content-Type", "Content-Length", "Content-Range", "Accept-Ranges") if k in r.headers}
    headers.setdefault("Accept-Ranges", "bytes")
    if request.method == "HEAD":
        r.close()
        return _cors(Response(status=r.status_code, headers=headers))

    def gerar():
        try:
            for pedaco in r.iter_content(chunk_size=64 * 1024):
                if pedaco:
                    yield pedaco
        finally:
            r.close()

    return _cors(Response(stream_with_context(gerar()), status=r.status_code, headers=headers))


@playback_bp.get("/api/proxy-sign")
def proxy_sign():
    if os.getenv("PROXY_SIGN_REQUIRE_AUTH", "1") != "0":
        token = request.headers.get("Authorization", "").replace("Bearer ", "")
        try:
            URLSafeTimedSerializer(SECRET_KEY).loads(token, max_age=60 * 60 * 24 * 30)
        except BadSignature:
            return _erro("Sessão inválida. Entre novamente.", 401)
    url = request.args.get("url", "")
    if not _url_permitida(url):
        return _erro("URL não permitida.", 400)
    return _cors(jsonify({"proxy_url": url_proxy(url)}))


# --------------------------------------------------------------- fontes ----
EMBEDS = [
    ("Servidor 1 · VidSrc", "https://vidsrc.cc/v2/embed/tv/{id}/{s}/{e}", "https://vidsrc.cc/v2/embed/movie/{id}"),
    ("Servidor 2 · VidSrc (legenda PT)", "https://vidsrc.xyz/embed/tv?tmdb={id}&season={s}&episode={e}&ds_lang=pt", "https://vidsrc.xyz/embed/movie?tmdb={id}&ds_lang=pt"),
    ("Servidor 3 · Embed.su", "https://embed.su/embed/tv/{id}/{s}/{e}", "https://embed.su/embed/movie/{id}"),
    ("Servidor 4 · AutoEmbed", "https://autoembed.co/tv/tmdb/{id}-{s}-{e}", "https://autoembed.co/movie/tmdb/{id}"),
]
DUB_RE = re.compile(r"pt[- ]?br|dubl|dual|portugu[eê]s|\bpor\b|\bdub\b", re.I)
QUAL_RE = re.compile(r"2160p|4k|1080p|720p|480p|360p", re.I)


def _addons():
    vistos, lista = set(), []
    for nome in ("PT_ADDON_URL", "PLAYER1_ADDON_URL", "PLAYER2_ADDON_URL"):
        base = os.getenv(nome, "").strip().rstrip("/")
        if base and base not in vistos:
            vistos.add(base)
            lista.append(base)
    return lista


def _tmdb_get(path):
    token = os.getenv("TMDB_READ_TOKEN", "")
    params = {} if token else {"api_key": os.getenv("TMDB_KEY", "")}
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    r = requests.get(f"{TMDB}{path}", params=params, headers=headers, timeout=10)
    r.raise_for_status()
    return r.json()


def _imdb(media_id, tipo):
    try:
        return _tmdb_get(f"/{'movie' if tipo == 'movie' else 'tv'}/{media_id}/external_ids").get("imdb_id")
    except requests.RequestException:
        return None


def _classificar(s):
    texto = " ".join(str(s.get(k) or "") for k in ("name", "title", "description"))
    url = s.get("url") or s.get("externalUrl")
    if url:
        low = url.lower().split("?")[0]
        tipo = "hls" if ".m3u8" in low else ("mp4" if low.endswith((".mp4", ".mkv", ".webm")) else "embed")
    elif s.get("infoHash"):
        tipo = "p2p"
    else:
        return None
    q = QUAL_RE.search(texto)
    item = {
        "nome": (s.get("name") or "Addon").replace("\n", " "),
        "titulo": (s.get("title") or s.get("description") or "").replace("\n", " · ")[:140],
        "url": url,
        "infoHash": s.get("infoHash"),
        "fileIdx": s.get("fileIdx"),
        "tipo": tipo,
        "player": 2 if tipo == "embed" else 1,
        "qualidade": q.group(0).upper() if q else "HD",
        "idioma": "Dublado" if DUB_RE.search(texto) else "Legendado",
    }
    if tipo in ("hls", "mp4"):
        item["proxy_url"] = url_proxy(url)
    return item


@playback_bp.get("/api/fontes/<media_id>/<int:temporada>/<int:episodio>")
def fontes(media_id, temporada, episodio):
    tipo = "movie" if request.args.get("type") == "movie" else "tv"
    streams = []
    addons = _addons()
    if addons:
        imdb = request.args.get("imdb_id") or _imdb(media_id, tipo)
        if imdb:
            caminho = f"/stream/movie/{imdb}.json" if tipo == "movie" else f"/stream/series/{imdb}:{temporada}:{episodio}.json"
            for base in addons:
                try:
                    r = requests.get(base + caminho, headers={"User-Agent": UA}, timeout=12)
                    r.raise_for_status()
                    for s in r.json().get("streams", []):
                        item = _classificar(s)
                        if item:
                            streams.append(item)
                except (requests.RequestException, ValueError):
                    continue
    for nome, tv, filme in EMBEDS:
        url = (filme if tipo == "movie" else tv).format(id=media_id, s=temporada, e=episodio)
        streams.append({"nome": nome, "titulo": f"Embed HTTPS · {nome}", "url": url, "tipo": "embed",
                        "player": 2, "qualidade": "HD", "idioma": "Legendado"})
    return jsonify({"streams": streams})
