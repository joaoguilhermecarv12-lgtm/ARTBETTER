import os
import re
import sqlite3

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


init_db()


def tmdb(path, **params):
    params.update({"api_key": TMDB_KEY, "language": "pt-BR"})
    r = requests.get(f"{TMDB}{path}", params=params, timeout=10)
    r.raise_for_status()
    return r.json()


def mapear(item):
    data = item.get("first_air_date") or ""
    return {
        "tmdb_id": item["id"],
        "titulo": item.get("name") or item.get("original_name") or "",
        "sinopse": item.get("overview") or "",
        "nota": round(item.get("vote_average") or 0, 1),
        "ano": data[:4],
        "capa": f"{IMG}w500{item['poster_path']}" if item.get("poster_path") else None,
        "banner": f"{IMG}original{item['backdrop_path']}" if item.get("backdrop_path") else None,
        "categoria": "Anime" if item.get("original_language") == "ja" else "Desenho",
    }


@app.get("/ping")
def ping():
    return jsonify({"status": "ARTBETTER online"})


@app.get("/api/catalogo")
def catalogo():
    q = request.args.get("q", "").strip()
    categoria = request.args.get("categoria", "").strip().lower()
    pagina = request.args.get("pagina", "1")
    try:
        if q:
            data = tmdb("/search/tv", query=q, page=pagina)
            results = [r for r in data.get("results", []) if 16 in r.get("genre_ids", [])]
        else:
            extra = {"with_original_language": "ja"} if categoria == "anime" else {}
            data = tmdb("/discover/tv", with_genres=16, sort_by="popularity.desc", page=pagina, **extra)
            results = data.get("results", [])
    except requests.RequestException as e:
        return jsonify({"erro": f"Falha ao consultar o TMDB: {e}"}), 502
    itens = [mapear(r) for r in results]
    if categoria == "anime":
        itens = [i for i in itens if i["categoria"] == "Anime"]
    elif categoria == "desenho":
        itens = [i for i in itens if i["categoria"] == "Desenho"]
    return jsonify(itens)


def obter_imdb(tmdb_id):
    return tmdb(f"/tv/{tmdb_id}/external_ids").get("imdb_id")


@app.get("/api/detalhes/<int:tmdb_id>")
def detalhes(tmdb_id):
    try:
        serie = tmdb(f"/tv/{tmdb_id}")
        imdb_id = obter_imdb(tmdb_id)
    except requests.RequestException as e:
        return jsonify({"erro": f"Falha ao consultar o TMDB: {e}"}), 502
    out = mapear(serie)
    out["imdb_id"] = imdb_id
    out["temporadas"] = [
        {"numero": s["season_number"], "nome": s.get("name"), "episodios": s.get("episode_count") or 0}
        for s in serie.get("seasons", []) if s.get("season_number", 0) > 0 and s.get("episode_count", 0) > 0
    ]
    return jsonify(out)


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
    if not ADDON_URL:
        return jsonify({"erro": "ADDON_URL não configurada no servidor.", "streams": []}), 503
    try:
        imdb_id = obter_imdb(tmdb_id)
    except requests.RequestException as e:
        return jsonify({"erro": f"Falha ao consultar o TMDB: {e}", "streams": []}), 502
    if not imdb_id:
        return jsonify({"erro": "Esta obra não tem IMDb ID.", "streams": []}), 404
    try:
        r = requests.get(f"{ADDON_URL}/stream/series/{imdb_id}:{temporada}:{episodio}.json", timeout=15)
        r.raise_for_status()
        streams = r.json().get("streams", [])
    except (requests.RequestException, ValueError) as e:
        return jsonify({"erro": f"O addon não respondeu: {e}", "streams": []}), 504
    lista = [classificar(s) for s in streams]
    lista = [s for s in lista if s["tipo"] != "outro"]
    return jsonify({"imdb_id": imdb_id, "streams": lista})


CAMPOS_LISTA = ("tmdb_id", "titulo", "sinopse", "nota", "ano", "capa", "banner", "categoria")


@app.route("/api/lista", methods=["GET", "POST", "DELETE"])
def lista():
    if request.method == "GET":
        return jsonify(run("SELECT * FROM minha_lista ORDER BY rowid DESC" if not USE_PG
                           else "SELECT * FROM minha_lista ORDER BY tmdb_id DESC", fetch=True))
    body = request.get_json(silent=True) or {}
    if request.method == "POST":
        if not body.get("tmdb_id"):
            return jsonify({"erro": "tmdb_id é obrigatório"}), 400
        vals = [body.get(c) for c in CAMPOS_LISTA]
        run("""INSERT INTO minha_lista (tmdb_id, titulo, sinopse, nota, ano, capa, banner, categoria)
               VALUES (?,?,?,?,?,?,?,?)
               ON CONFLICT(tmdb_id) DO UPDATE SET titulo=excluded.titulo, sinopse=excluded.sinopse,
               nota=excluded.nota, ano=excluded.ano, capa=excluded.capa,
               banner=excluded.banner, categoria=excluded.categoria""", vals)
        return jsonify({"ok": True}), 201
    tid = request.args.get("tmdb_id") or body.get("tmdb_id")
    if not tid:
        return jsonify({"erro": "tmdb_id é obrigatório"}), 400
    run("DELETE FROM minha_lista WHERE tmdb_id = ?", (int(tid),))
    return jsonify({"ok": True})


@app.route("/api/progresso", methods=["GET", "POST"])
def progresso():
    if request.method == "GET":
        return jsonify(run("SELECT * FROM progresso_assistido ORDER BY atualizado DESC LIMIT 20", fetch=True))
    b = request.get_json(silent=True) or {}
    if not b.get("tmdb_id"):
        return jsonify({"erro": "tmdb_id é obrigatório"}), 400
    run("""INSERT INTO progresso_assistido
           (tmdb_id, titulo, capa, banner, categoria, temporada, episodio, progresso_percent)
           VALUES (?,?,?,?,?,?,?,?)
           ON CONFLICT(tmdb_id) DO UPDATE SET titulo=excluded.titulo, capa=excluded.capa,
           banner=excluded.banner, categoria=excluded.categoria, temporada=excluded.temporada,
           episodio=excluded.episodio, progresso_percent=excluded.progresso_percent,
           atualizado=CURRENT_TIMESTAMP""",
        (b["tmdb_id"], b.get("titulo"), b.get("capa"), b.get("banner"), b.get("categoria"),
         b.get("temporada", 1), b.get("episodio", 1), b.get("progresso_percent", 0)))
    return jsonify({"ok": True})


# ---------- Autenticação ----------
SECRET_KEY = os.getenv("SECRET_KEY", "troque-esta-chave-em-producao")
GOOGLE_CLIENT_ID = os.getenv("GOOGLE_CLIENT_ID", "")
signer = URLSafeTimedSerializer(SECRET_KEY)
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def init_auth():
    pk = "SERIAL PRIMARY KEY" if USE_PG else "INTEGER PRIMARY KEY AUTOINCREMENT"
    run(f"""CREATE TABLE IF NOT EXISTS usuarios (
        id {pk}, nome TEXT, email TEXT UNIQUE NOT NULL,
        senha_hash TEXT, google_id TEXT, avatar TEXT)""")


init_auth()


def achar_email(email):
    rows = run("SELECT * FROM usuarios WHERE email = ?", (email,), fetch=True)
    return rows[0] if rows else None


def emitir(u):
    return {"token": signer.dumps({"uid": u["id"]}),
            "usuario": {"id": u["id"], "nome": u["nome"], "email": u["email"], "avatar": u.get("avatar")}}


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
