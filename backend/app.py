import os
import re
import sqlite3
from concurrent.futures import ThreadPoolExecutor

import requests
from itsdangerous import BadSignature, URLSafeTimedSerializer
from werkzeug.security import check_password_hash, generate_password_hash
from dotenv import load_dotenv
from flask import Flask, jsonify, request
from flask_cors import CORS

load_dotenv()

app = Flask(__name__)
CORS(app)

TMDB_KEY = os.getenv("TMDB_KEY", "")
ADDON_URL = os.getenv("ADDON_URL", "").rstrip("/")
DATABASE_URL = os.getenv("DATABASE_URL")
TMDB = "https://api.themoviedb.org/3"
IMG = "https://image.tmdb.org/t/p/"
USE_PG = bool(DATABASE_URL)

if USE_PG:
    import psycopg2
    from psycopg2.extras import RealDictCursor


def get_conn():
    if USE_PG:
        return psycopg2.connect(DATABASE_URL, cursor_factory=RealDictCursor)
    conn = sqlite3.connect("artbetter.db")
    conn.row_factory = sqlite3.Row
    return conn


def run(sql, params=(), fetch=False):
    if USE_PG:
        sql = sql.replace("?", "%s")
    conn = get_conn()
    try:
        cur = conn.cursor()
        cur.execute(sql, params)
        rows = [dict(r) for r in cur.fetchall()] if fetch else None
        conn.commit()
        return rows
    finally:
        conn.close()


def init_db():
    run("""CREATE TABLE IF NOT EXISTS minha_lista (
        tmdb_id INTEGER PRIMARY KEY,
        titulo TEXT, sinopse TEXT, nota REAL, ano TEXT,
        capa TEXT, banner TEXT, categoria TEXT)""")
    run("""CREATE TABLE IF NOT EXISTS progresso_assistido (
        tmdb_id INTEGER PRIMARY KEY,
        titulo TEXT, capa TEXT, banner TEXT, categoria TEXT,
        temporada INTEGER, episodio INTEGER, progresso_percent REAL,
        atualizado TIMESTAMP DEFAULT CURRENT_TIMESTAMP)""")
    run("""CREATE TABLE IF NOT EXISTS minha_lista_midias (
        tmdb_id TEXT NOT NULL, media_type TEXT NOT NULL DEFAULT 'tv',
        titulo TEXT, sinopse TEXT, nota REAL, ano TEXT, capa TEXT, banner TEXT, categoria TEXT,
        PRIMARY KEY (tmdb_id, media_type))""")
    run("""CREATE TABLE IF NOT EXISTS progresso_assistido_midias (
        tmdb_id TEXT NOT NULL, media_type TEXT NOT NULL DEFAULT 'tv',
        titulo TEXT, capa TEXT, banner TEXT, categoria TEXT,
        temporada INTEGER, episodio INTEGER, tempo_segundos INTEGER DEFAULT 0,
        duracao_segundos INTEGER DEFAULT 1440, progresso_percent REAL,
        atualizado TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (tmdb_id, media_type))""")
    for item in run("SELECT * FROM minha_lista", fetch=True):
        run("""INSERT INTO minha_lista_midias
            (tmdb_id,media_type,titulo,sinopse,nota,ano,capa,banner,categoria)
            VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT(tmdb_id,media_type) DO NOTHING""",
            (str(item["tmdb_id"]), "tv", item.get("titulo"), item.get("sinopse"), item.get("nota"),
             item.get("ano"), item.get("capa"), item.get("banner"), item.get("categoria")))
    for item in run("SELECT * FROM progresso_assistido", fetch=True):
        run("""INSERT INTO progresso_assistido_midias
            (tmdb_id,media_type,titulo,capa,banner,categoria,temporada,episodio,tempo_segundos,duracao_segundos,progresso_percent,atualizado)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(tmdb_id,media_type) DO NOTHING""",
            (str(item["tmdb_id"]), "tv", item.get("titulo"), item.get("capa"), item.get("banner"), item.get("categoria"),
             item.get("temporada", 1), item.get("episodio", 1), 0, 1440, item.get("progresso_percent", 0), item.get("atualizado")))


init_db()


def tmdb(path, **params):
    params.update({"api_key": TMDB_KEY, "language": "pt-BR"})
    r = requests.get(f"{TMDB}{path}", params=params, timeout=10)
    r.raise_for_status()
    return r.json()


def mapear(item, forced_cat=None, forced_type=None):
    media_type = forced_type or item.get("media_type") or ("movie" if item.get("title") and not item.get("name") else "tv")
    data = item.get("release_date") or item.get("first_air_date") or ""
    return {
        "tmdb_id": str(item.get("id", item.get("tmdb_id", ""))),
        "media_type": media_type,
        "titulo": item.get("title") or item.get("name") or item.get("original_title") or item.get("original_name") or item.get("titulo") or "",
        "sinopse": item.get("overview") or item.get("sinopse") or "Sinopse indisponível em português.",
        "nota": f"{float(item.get('vote_average') or item.get('nota') or 0):.1f}",
        "ano": data[:4] or item.get("ano", ""),
        "capa": f"{IMG}w500{item['poster_path']}" if item.get("poster_path") else (item.get("capa") or ""),
        "banner": f"{IMG}original{item['backdrop_path']}" if item.get("backdrop_path") else (item.get("banner") or ""),
        "categoria": forced_cat or item.get("categoria") or ("Anime" if item.get("original_language") == "ja" else "Desenho"),
        "formato": "Filme" if media_type == "movie" else "Série",
    }


@app.get("/ping")
def ping():
    return jsonify({"status": "ARTBETTER online"})


def buscar_catalogo(query):
    with ThreadPoolExecutor(max_workers=3) as pool:
        page1 = pool.submit(tmdb, "/search/multi", query=query, page=1)
        page2 = pool.submit(tmdb, "/search/multi", query=query, page=2)
        collection_search = pool.submit(tmdb, "/search/collection", query=query, page=1)
        pages = [page1.result().get("results", []), page2.result().get("results", [])]
        collections = collection_search.result().get("results", [])
    items = [item for page in pages for item in page
             if item.get("media_type") in ("movie", "tv") and 16 in item.get("genre_ids", [])]
    if collections:
        collection = tmdb(f"/collection/{collections[0]['id']}")
        items = [dict(part, media_type="movie") for part in collection.get("parts", [])] + items
    unique, seen = [], set()
    for item in items:
        media_type = item.get("media_type") or "tv"
        key = (media_type, str(item.get("id", "")))
        if key not in seen:
            seen.add(key)
            unique.append(mapear(item, forced_type=media_type))
    return unique


@app.get("/api/catalogo")
def catalogo():
    query = request.args.get("q", "").strip()
    categoria = request.args.get("categoria", "").strip().lower()
    pagina = int(request.args.get("pagina", "1") or 1)
    curadoria = request.args.get("curadoria", "")
    try:
        if query:
            return jsonify(buscar_catalogo(query))
        if curadoria == "aclamados":
            data = tmdb("/discover/movie", with_genres=16, sort_by="vote_count.desc", page=pagina)
            results = [dict(item, media_type="movie") for item in data.get("results", [])]
        elif curadoria == "franquias":
            data = tmdb("/discover/movie", with_genres="16,12,14", sort_by="popularity.desc", page=pagina)
            results = [dict(item, media_type="movie") for item in data.get("results", [])]
        elif curadoria == "semana":
            data = tmdb("/trending/all/week", page=pagina)
            results = [item for item in data.get("results", [])
                       if item.get("media_type") in ("movie", "tv") and 16 in item.get("genre_ids", [])]
        else:
            language = {"with_original_language": "ja"} if categoria == "anime" else (
                {"without_original_language": "ja"} if categoria == "desenho" else {})
            with ThreadPoolExecutor(max_workers=2) as pool:
                tv = pool.submit(tmdb, "/discover/tv", with_genres=16, sort_by="popularity.desc", page=pagina, **language)
                movies = pool.submit(tmdb, "/discover/movie", with_genres=16, sort_by="popularity.desc", page=pagina, **language)
                results = [dict(item, media_type="tv") for item in tv.result().get("results", [])]
                results += [dict(item, media_type="movie") for item in movies.result().get("results", [])]
        forced = "Anime" if categoria == "anime" else ("Desenho" if categoria == "desenho" else None)
        return jsonify([mapear(item, forced_cat=forced, forced_type=item.get("media_type")) for item in results])
    except (requests.RequestException, ValueError) as e:
        return jsonify({"erro": f"Falha ao consultar o TMDB: {e}"}), 502


def obter_imdb(tmdb_id, media_type="tv"):
    return tmdb(f"/{media_type}/{tmdb_id}/external_ids").get("imdb_id")


def detalhes_media(media_type, tmdb_id):
    if media_type not in ("movie", "tv"):
        raise ValueError("Tipo de mídia inválido")
    with ThreadPoolExecutor(max_workers=2) as pool:
        detail = pool.submit(tmdb, f"/{media_type}/{tmdb_id}")
        external = pool.submit(tmdb, f"/{media_type}/{tmdb_id}/external_ids")
        item, ext = detail.result(), external.result()
    out = mapear(item, forced_type=media_type)
    out["imdb_id"] = ext.get("imdb_id")
    out["belongs_to_collection"] = item.get("belongs_to_collection")
    out["runtime"] = item.get("runtime") or 0
    out["temporadas"] = [
        {"numero": season["season_number"], "nome": season.get("name"), "episodios": season.get("episode_count") or 0}
        for season in item.get("seasons", [])
        if season.get("season_number", 0) > 0 and season.get("episode_count", 0) > 0
    ] if media_type == "tv" else []
    return out


@app.get("/api/detalhes/<media_type>/<int:tmdb_id>")
def detalhes_por_tipo(media_type, tmdb_id):
    try:
        return jsonify(detalhes_media(media_type, tmdb_id))
    except (requests.RequestException, ValueError) as e:
        return jsonify({"erro": f"Falha ao consultar o TMDB: {e}"}), 502


@app.get("/api/detalhes/<int:tmdb_id>")
def detalhes(tmdb_id):
    try:
        return jsonify(detalhes_media("tv", tmdb_id))
    except requests.RequestException as e:
        return jsonify({"erro": f"Falha ao consultar o TMDB: {e}"}), 502


DUB_RE = re.compile(r"dublad|dual|pt-?br|portugu[eê]s|\bdub\b|\bpor\b", re.I)
QUAL_RE = re.compile(r"2160p|4k|1080p|720p|480p|360p", re.I)


def classificar(s):
    nome = s.get("name") or ""
    titulo = s.get("title") or s.get("description") or ""
    texto = f"{nome} {titulo}"
    url = s.get("url")
    if url:
        tipo = "hls" if ".m3u8" in url.lower() else ("mp4" if ".mp4" in url.lower() else "outro")
    elif s.get("infoHash"):
        tipo = "p2p"
    else:
        tipo = "outro"
    q = QUAL_RE.search(texto)
    return {
        "tipo": tipo,
        "url": url,
        "infoHash": s.get("infoHash"),
        "fileIdx": s.get("fileIdx"),
        "titulo": (titulo or nome).replace("\n", " · ")[:140],
        "qualidade": q.group(0).upper() if q else "SD",
        "idioma": "Dublado" if DUB_RE.search(texto) else "Legendado",
    }


@app.get("/api/assistir/<int:tmdb_id>/<int:temporada>/<int:episodio>")
def assistir(tmdb_id, temporada, episodio):
    media_type = request.args.get("type", "tv").lower()
    if media_type not in ("movie", "tv"):
        return jsonify({"erro": "Tipo de mídia inválido.", "streams": []}), 400
    if not ADDON_URL:
        return jsonify({"erro": "ADDON_URL não configurada no servidor.", "streams": []}), 503
    try:
        imdb_id = obter_imdb(tmdb_id, media_type)
    except requests.RequestException as e:
        return jsonify({"erro": f"Falha ao consultar o TMDB: {e}", "streams": []}), 502
    if not imdb_id:
        return jsonify({"erro": "Esta obra não tem IMDb ID.", "streams": []}), 404
    stream_type = "movie" if media_type == "movie" else "series"
    stream_id = imdb_id if media_type == "movie" else f"{imdb_id}:{temporada}:{episodio}"
    try:
        r = requests.get(f"{ADDON_URL}/stream/{stream_type}/{stream_id}.json", timeout=15)
        r.raise_for_status()
        streams = r.json().get("streams", [])
    except (requests.RequestException, ValueError) as e:
        return jsonify({"erro": f"O addon não respondeu: {e}", "streams": []}), 504
    streams = [classificar(stream) for stream in streams]
    return jsonify({"imdb_id": imdb_id, "streams": [stream for stream in streams if stream["tipo"] != "outro"]})

CAMPOS_LISTA = ("tmdb_id", "media_type", "titulo", "sinopse", "nota", "ano", "capa", "banner", "categoria")


@app.route("/api/lista", methods=["GET", "POST", "DELETE"])
def lista():
    body = request.get_json(silent=True) or {}
    media_type = body.get("media_type") or request.args.get("media_type") or "tv"
    tid = str(request.args.get("tmdb_id") or body.get("tmdb_id") or "")
    if media_type not in ("movie", "tv"):
        return jsonify({"erro": "Tipo de mídia inválido."}), 400
    if request.method == "GET":
        return jsonify(run("SELECT * FROM minha_lista_midias ORDER BY tmdb_id DESC, media_type", fetch=True))
    if not tid:
        return jsonify({"erro": "tmdb_id é obrigatório"}), 400
    if request.method == "DELETE":
        run("DELETE FROM minha_lista_midias WHERE tmdb_id = ? AND media_type = ?", (tid, media_type))
        return jsonify({"ok": True})
    values = [tid, media_type] + [body.get(field) for field in CAMPOS_LISTA[2:]]
    run("""INSERT INTO minha_lista_midias
           (tmdb_id,media_type,titulo,sinopse,nota,ano,capa,banner,categoria)
           VALUES (?,?,?,?,?,?,?,?,?)
           ON CONFLICT(tmdb_id,media_type) DO UPDATE SET titulo=excluded.titulo,
           sinopse=excluded.sinopse,nota=excluded.nota,ano=excluded.ano,capa=excluded.capa,
           banner=excluded.banner,categoria=excluded.categoria""", values)
    return jsonify({"ok": True}), 201


@app.route("/api/progresso", methods=["GET", "POST"])
def progresso():
    if request.method == "GET":
        return jsonify(run("SELECT * FROM progresso_assistido_midias ORDER BY atualizado DESC LIMIT 100", fetch=True))
    body = request.get_json(silent=True) or {}
    if not body.get("tmdb_id"):
        return jsonify({"erro": "tmdb_id é obrigatório"}), 400
    media_type = body.get("media_type") or "tv"
    if media_type not in ("movie", "tv"):
        return jsonify({"erro": "Tipo de mídia inválido."}), 400
    values = (str(body["tmdb_id"]), media_type, body.get("titulo"), body.get("capa"), body.get("banner"),
              body.get("categoria"), body.get("temporada", 1), body.get("episodio", 1),
              body.get("tempo_segundos", 0), body.get("duracao_segundos", 1440), body.get("progresso_percent", 0))
    run("""INSERT INTO progresso_assistido_midias
           (tmdb_id,media_type,titulo,capa,banner,categoria,temporada,episodio,tempo_segundos,duracao_segundos,progresso_percent)
           VALUES (?,?,?,?,?,?,?,?,?,?,?)
           ON CONFLICT(tmdb_id,media_type) DO UPDATE SET titulo=excluded.titulo,capa=excluded.capa,
           banner=excluded.banner,categoria=excluded.categoria,temporada=excluded.temporada,
           episodio=excluded.episodio,tempo_segundos=excluded.tempo_segundos,
           duracao_segundos=excluded.duracao_segundos,progresso_percent=excluded.progresso_percent,
           atualizado=CURRENT_TIMESTAMP""", values)
    return jsonify({"ok": True})


@app.delete("/api/progresso/<int:tmdb_id>")
def progresso_remover(tmdb_id):
    media_type = request.args.get("media_type", "tv")
    if media_type not in ("movie", "tv"):
        return jsonify({"erro": "Tipo de mídia inválido."}), 400
    run("DELETE FROM progresso_assistido_midias WHERE tmdb_id = ? AND media_type = ?", (str(tmdb_id), media_type))
    return jsonify({"ok": True})

SECRET_KEY = os.getenv("SECRET_KEY", "troque-esta-chave-em-producao")
GOOGLE_CLIENT_ID = os.getenv("GOOGLE_CLIENT_ID", "")
TWILIO_ACCOUNT_SID = os.getenv("TWILIO_ACCOUNT_SID", "")
TWILIO_AUTH_TOKEN = os.getenv("TWILIO_AUTH_TOKEN", "")
TWILIO_VERIFY_SERVICE_SID = os.getenv("TWILIO_VERIFY_SERVICE_SID", "")


@app.get("/api/config")
def app_config():
    return jsonify({"google_client_id": GOOGLE_CLIENT_ID})


signer = URLSafeTimedSerializer(SECRET_KEY)
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
PHONE_RE = re.compile(r"^\+[1-9][0-9]{7,14}$")


def init_auth():
    pk = "SERIAL PRIMARY KEY" if USE_PG else "INTEGER PRIMARY KEY AUTOINCREMENT"
    run(f"""CREATE TABLE IF NOT EXISTS usuarios (
        id {pk}, nome TEXT, email TEXT UNIQUE NOT NULL,
        senha_hash TEXT, google_id TEXT, avatar TEXT)""")
    run("""CREATE TABLE IF NOT EXISTS telefone_usuarios (
        telefone TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL)""")
    run("""CREATE TABLE IF NOT EXISTS telefone_cadastros_pendentes (
        telefone TEXT PRIMARY KEY, nome TEXT NOT NULL, email TEXT NOT NULL,
        senha_hash TEXT NOT NULL, criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP)""")


init_auth()


def achar_email(email):
    rows = run("SELECT * FROM usuarios WHERE email = ?", (email,), fetch=True)
    return rows[0] if rows else None


def normalizar_telefone(valor):
    telefone = re.sub(r"[\s().-]", "", str(valor or ""))
    if not PHONE_RE.fullmatch(telefone):
        return None
    return telefone


def emitir(u):
    phone_rows = run("SELECT telefone FROM telefone_usuarios WHERE email = ?", (u["email"],), fetch=True)
    telefone = phone_rows[0]["telefone"] if phone_rows else None
    return {"token": signer.dumps({"uid": u["id"]}),
            "usuario": {"id": u["id"], "nome": u["nome"],
                        "email": None if telefone else u["email"],
                        "telefone": telefone, "avatar": u.get("avatar")}}


def twilio_verify_request(resource, data):
    if not (TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN and TWILIO_VERIFY_SERVICE_SID):
        return None
    url = ("https://verify.twilio.com/v2/Services/"
           f"{TWILIO_VERIFY_SERVICE_SID}/{resource}")
    return requests.post(url, data=data,
                         auth=(TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN), timeout=15)


@app.post("/api/auth/registro")
def auth_registro():
    b = request.get_json(silent=True) or {}
    nome = (b.get("nome") or "").strip()
    email = (b.get("email") or "").strip().lower()
    senha = b.get("senha") or ""
    if len(nome) < 2:
        return jsonify({"erro": "Informe seu nome."}), 400
    if not EMAIL_RE.match(email):
        return jsonify({"erro": "Informe um e-mail válido."}), 400
    if len(senha) < 8:
        return jsonify({"erro": "A senha precisa ter pelo menos 8 caracteres."}), 400
    if achar_email(email):
        return jsonify({"erro": "Já existe uma conta com este e-mail. Entre ou use outro e-mail."}), 409
    run("INSERT INTO usuarios (nome, email, senha_hash) VALUES (?,?,?)",
        (nome, email, generate_password_hash(senha)))
    return jsonify(emitir(achar_email(email))), 201


@app.post("/api/auth/login")
def auth_login():
    b = request.get_json(silent=True) or {}
    email = (b.get("email") or "").strip().lower()
    u = achar_email(email)
    if u and not u["senha_hash"]:
        return jsonify({"erro": "Esta conta foi criada com o Google. Use o botão do Google para entrar."}), 401
    if not u or not check_password_hash(u["senha_hash"], b.get("senha") or ""):
        return jsonify({"erro": "E-mail ou senha incorretos."}), 401
    return jsonify(emitir(u))


@app.post("/api/auth/telefone/solicitar")
def auth_telefone_solicitar():
    b = request.get_json(silent=True) or {}
    nome = (b.get("nome") or "").strip()
    telefone = normalizar_telefone(b.get("telefone"))
    senha = b.get("senha") or ""
    if len(nome) < 2:
        return jsonify({"erro": "Informe seu nome."}), 400
    if not telefone:
        return jsonify({"erro": "Informe o telefone com código do país, por exemplo +5511999999999."}), 400
    if len(senha) < 8:
        return jsonify({"erro": "A senha precisa ter pelo menos 8 caracteres."}), 400
    if not (TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN and TWILIO_VERIFY_SERVICE_SID):
        return jsonify({"erro": "O envio de SMS ainda não está configurado no servidor."}), 503
    if run("SELECT telefone FROM telefone_usuarios WHERE telefone = ?", (telefone,), fetch=True):
        return jsonify({"erro": "Já existe uma conta com este telefone. Entre com telefone e senha."}), 409
    try:
        response = twilio_verify_request("Verifications", {"To": telefone, "Channel": "sms"})
    except requests.RequestException:
        return jsonify({"erro": "Não foi possível solicitar o SMS agora. Tente novamente."}), 502
    if response is None:
        return jsonify({"erro": "O envio de SMS ainda não está configurado no servidor."}), 503
    if not response.ok:
        return jsonify({"erro": "O Twilio não conseguiu enviar o código. Confira o telefone e tente novamente."}), 502
    email_interno = f"{telefone[1:]}@telefone.artbetter.invalid"
    hash_senha = generate_password_hash(senha)
    run("""INSERT INTO telefone_cadastros_pendentes (telefone,nome,email,senha_hash,criado_em)
           VALUES (?,?,?,?,CURRENT_TIMESTAMP)
           ON CONFLICT(telefone) DO UPDATE SET nome=excluded.nome,email=excluded.email,
           senha_hash=excluded.senha_hash,criado_em=CURRENT_TIMESTAMP""",
        (telefone, nome, email_interno, hash_senha))
    return jsonify({"ok": True, "mensagem": "Código enviado por SMS."}), 200


@app.post("/api/auth/telefone/verificar")
def auth_telefone_verificar():
    b = request.get_json(silent=True) or {}
    telefone = normalizar_telefone(b.get("telefone"))
    codigo = re.sub(r"\s", "", str(b.get("codigo") or ""))
    if not telefone or not re.fullmatch(r"[0-9]{4,10}", codigo):
        return jsonify({"erro": "Informe o telefone e o código recebido por SMS."}), 400
    pendentes = run("SELECT * FROM telefone_cadastros_pendentes WHERE telefone = ?", (telefone,), fetch=True)
    if not pendentes:
        return jsonify({"erro": "Solicite um novo código para continuar o cadastro."}), 400
    if not (TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN and TWILIO_VERIFY_SERVICE_SID):
        return jsonify({"erro": "O envio de SMS ainda não está configurado no servidor."}), 503
    try:
        response = twilio_verify_request("VerificationCheck", {"To": telefone, "Code": codigo})
    except requests.RequestException:
        return jsonify({"erro": "Não foi possível validar o código agora. Tente novamente."}), 502
    if response is None:
        return jsonify({"erro": "O envio de SMS ainda não está configurado no servidor."}), 503
    if not response.ok:
        return jsonify({"erro": "Código inválido ou expirado. Confira o SMS ou solicite outro código."}), 401
    try:
        resultado = response.json()
    except ValueError:
        resultado = {}
    if resultado.get("status") != "approved":
        return jsonify({"erro": "Código inválido ou expirado. Confira o SMS ou solicite outro código."}), 401
    pendente = pendentes[0]
    existente = achar_email(pendente["email"])
    if existente:
        run("DELETE FROM telefone_cadastros_pendentes WHERE telefone = ?", (telefone,))
        return jsonify({"erro": "Não foi possível concluir o cadastro. Solicite um novo código."}), 409
    run("INSERT INTO usuarios (nome,email,senha_hash) VALUES (?,?,?)",
        (pendente["nome"], pendente["email"], pendente["senha_hash"]))
    usuario = achar_email(pendente["email"])
    run("INSERT INTO telefone_usuarios (telefone,email) VALUES (?,?)", (telefone, pendente["email"]))
    run("DELETE FROM telefone_cadastros_pendentes WHERE telefone = ?", (telefone,))
    return jsonify(emitir(usuario)), 201


@app.post("/api/auth/telefone/login")
def auth_telefone_login():
    b = request.get_json(silent=True) or {}
    telefone = normalizar_telefone(b.get("telefone"))
    if not telefone:
        return jsonify({"erro": "Informe o telefone com código do país, por exemplo +5511999999999."}), 400
    rows = run("SELECT email FROM telefone_usuarios WHERE telefone = ?", (telefone,), fetch=True)
    u = achar_email(rows[0]["email"]) if rows else None
    if not u or not u["senha_hash"] or not check_password_hash(u["senha_hash"], b.get("senha") or ""):
        return jsonify({"erro": "Telefone ou senha incorretos."}), 401
    return jsonify(emitir(u))


@app.post("/api/auth/google")
def auth_google():
    if not GOOGLE_CLIENT_ID:
        return jsonify({"erro": "Login com Google não está configurado no servidor."}), 503
    cred = (request.get_json(silent=True) or {}).get("credential")
    if not cred:
        return jsonify({"erro": "Credencial do Google ausente."}), 400
    try:
        r = requests.get("https://oauth2.googleapis.com/tokeninfo", params={"id_token": cred}, timeout=10)
    except requests.RequestException:
        return jsonify({"erro": "Não foi possível validar o login com o Google."}), 502
    info = r.json() if r.ok else {}
    if not r.ok or info.get("aud") != GOOGLE_CLIENT_ID or str(info.get("email_verified")) != "true":
        return jsonify({"erro": "Login com Google inválido. Tente de novo."}), 401
    email = info["email"].lower()
    u = achar_email(email)
    if not u:
        run("INSERT INTO usuarios (nome, email, google_id, avatar) VALUES (?,?,?,?)",
            (info.get("name") or email.split("@")[0], email, info["sub"], info.get("picture")))
    elif not u["google_id"]:
        run("UPDATE usuarios SET google_id = ?, avatar = ? WHERE id = ?", (info["sub"], info.get("picture"), u["id"]))
    return jsonify(emitir(achar_email(email)))


@app.get("/api/auth/me")
def auth_me():
    token = request.headers.get("Authorization", "").replace("Bearer ", "")
    try:
        uid = signer.loads(token, max_age=60 * 60 * 24 * 30)["uid"]
    except BadSignature:
        return jsonify({"erro": "Sessão expirada. Entre novamente."}), 401
    rows = run("SELECT * FROM usuarios WHERE id = ?", (uid,), fetch=True)
    if not rows:
        return jsonify({"erro": "Conta não encontrada."}), 401
    return jsonify(emitir(rows[0])["usuario"])


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.getenv("PORT", 5000)), debug=True)
