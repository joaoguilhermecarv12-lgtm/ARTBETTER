"""
Backend Flask completo do ARTBETTER.
Deploy no Render:
  - Root Directory: backend
  - Build Command: pip install -r requirements.txt
  - Start Command: gunicorn app:app
"""

import base64
import hashlib
import hmac
import json
import os
import re
import sqlite3
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from datetime import datetime, timezone

from flask import Flask, Response, jsonify, request, stream_with_context
from flask_cors import CORS
from werkzeug.security import check_password_hash, generate_password_hash

from email_verification import auth_verificacao_bp, init_verificacao_db

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 768 * 1024
CORS(app, resources={r"/*": {"origins": "*"}})

SECRET_KEY = os.environ.get("SECRET_KEY", "artbetter-secret-key-troque-no-render")
TMDB_API_KEY = os.environ.get("TMDB_KEY", "").strip()
TMDB_READ_TOKEN = os.environ.get("TMDB_READ_TOKEN", "").strip()
TMDB_BASE_URL = "https://api.themoviedb.org/3"
TMDB_IMG_W500 = "https://image.tmdb.org/t/p/w500"
TMDB_IMG_ORIGINAL = "https://image.tmdb.org/t/p/original"


# ---------------------------------------------------------------------------
# Banco de dados (PostgreSQL Neon via DATABASE_URL ou SQLite local)
# ---------------------------------------------------------------------------
def get_db():
    db_url = os.environ.get("DATABASE_URL", "").strip()
    if db_url:
        try:
            import psycopg  # type: ignore
            return "postgres", psycopg.connect(db_url)
        except ImportError:
            import psycopg2  # type: ignore
            return "postgres", psycopg2.connect(db_url)
    sqlite_path = os.environ.get("SQLITE_PATH", "artbetter.db")
    conn = sqlite3.connect(sqlite_path)
    conn.row_factory = sqlite3.Row
    return "sqlite", conn


def init_db():
    init_verificacao_db()
    kind, conn = get_db()
    try:
        cur = conn.cursor()
        if kind == "postgres":
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS lista_favoritos (
                    user_key TEXT NOT NULL DEFAULT 'default',
                    tmdb_id TEXT NOT NULL,
                    media_type TEXT NOT NULL DEFAULT 'tv',
                    payload_json TEXT NOT NULL,
                    criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
                    PRIMARY KEY (user_key, tmdb_id, media_type)
                )
                """
            )
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS progresso_assistido (
                    user_key TEXT NOT NULL DEFAULT 'default',
                    tmdb_id TEXT NOT NULL,
                    media_type TEXT NOT NULL DEFAULT 'tv',
                    payload_json TEXT NOT NULL,
                    atualizado_em TEXT NOT NULL,
                    PRIMARY KEY (user_key, tmdb_id, media_type)
                )
                """
            )
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS avaliacoes (
                    id TEXT PRIMARY KEY,
                    tmdb_id TEXT NOT NULL,
                    autor TEXT NOT NULL,
                    nota INTEGER NOT NULL,
                    texto TEXT,
                    data TEXT NOT NULL
                )
                """
            )
        else:
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS lista_favoritos (
                    user_key TEXT NOT NULL DEFAULT 'default',
                    tmdb_id TEXT NOT NULL,
                    media_type TEXT NOT NULL DEFAULT 'tv',
                    payload_json TEXT NOT NULL,
                    criado_em TEXT DEFAULT CURRENT_TIMESTAMP,
                    PRIMARY KEY (user_key, tmdb_id, media_type)
                )
                """
            )
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS progresso_assistido (
                    user_key TEXT NOT NULL DEFAULT 'default',
                    tmdb_id TEXT NOT NULL,
                    media_type TEXT NOT NULL DEFAULT 'tv',
                    payload_json TEXT NOT NULL,
                    atualizado_em TEXT NOT NULL,
                    PRIMARY KEY (user_key, tmdb_id, media_type)
                )
                """
            )
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS avaliacoes (
                    id TEXT PRIMARY KEY,
                    tmdb_id TEXT NOT NULL,
                    autor TEXT NOT NULL,
                    nota INTEGER NOT NULL,
                    texto TEXT,
                    data TEXT NOT NULL
                )
                """
            )
        cur.execute(
            """
            CREATE TABLE IF NOT EXISTS auth_sessions (
                id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                token_hash TEXT NOT NULL UNIQUE,
                device_name TEXT NOT NULL,
                user_agent TEXT NOT NULL,
                created_at BIGINT NOT NULL,
                last_seen_at BIGINT NOT NULL,
                expires_at BIGINT NOT NULL,
                revoked_at BIGINT
            )
            """
        )
        cur.execute("CREATE INDEX IF NOT EXISTS idx_auth_sessions_user_id ON auth_sessions (user_id)")
        conn.commit()
    finally:
        conn.close()


try:
    init_db()
except Exception as exc:
    print("Aviso ao inicializar banco:", exc)

app.register_blueprint(auth_verificacao_bp)


# ---------------------------------------------------------------------------
# Tokens de sessão
# ---------------------------------------------------------------------------
def nome_aparelho_atual() -> str:
    requested_name = request.headers.get("X-Device-Name", "").strip()
    requested_name = re.sub(r"[^\w .+()\-·]", "", requested_name, flags=re.UNICODE)[:80]
    if requested_name:
        return requested_name

    user_agent = request.headers.get("User-Agent", "")
    if "Edg/" in user_agent:
        browser = "Edge"
    elif "OPR/" in user_agent:
        browser = "Opera"
    elif "Firefox/" in user_agent:
        browser = "Firefox"
    elif "Chrome/" in user_agent or "Chromium/" in user_agent:
        browser = "Chrome"
    elif "Safari/" in user_agent:
        browser = "Safari"
    else:
        browser = "Navegador"

    if "iPhone" in user_agent or "iPad" in user_agent:
        platform = "iOS"
    elif "Android" in user_agent:
        platform = "Android"
    elif "Windows" in user_agent:
        platform = "Windows"
    elif "Mac OS" in user_agent or "Macintosh" in user_agent:
        platform = "macOS"
    elif "Linux" in user_agent:
        platform = "Linux"
    else:
        platform = "dispositivo desconhecido"

    kind = "Celular" if re.search(r"Mobile|Android|iPhone|iPad", user_agent, re.I) else "Computador"
    return f"{browser} · {platform} ({kind})"


def gravar_sessao(token: str, user_id: object, expires_at: int, session_id: str | None = None) -> dict:
    now = int(time.time())
    sid = session_id or uuid.uuid4().hex
    token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
    kind, conn = get_db()
    try:
        cur = conn.cursor()
        cur.execute(
            """
            INSERT INTO auth_sessions
                (id, user_id, token_hash, device_name, user_agent, created_at, last_seen_at, expires_at, revoked_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)
            """ if kind == "sqlite" else """
            INSERT INTO auth_sessions
                (id, user_id, token_hash, device_name, user_agent, created_at, last_seen_at, expires_at, revoked_at)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, NULL)
            """,
            (sid, str(user_id), token_hash, nome_aparelho_atual(), request.headers.get("User-Agent", "")[:500], now, now, expires_at),
        )
        conn.commit()
    finally:
        conn.close()
    return {"id": sid, "token_hash": token_hash}


def gerar_token(usuario: dict) -> str:
    expires_at = int(time.time()) + 60 * 60 * 24 * 30
    payload = {
        "id": usuario.get("id"),
        "nome": usuario.get("nome"),
        "email": usuario.get("email"),
        "telefone": usuario.get("telefone"),
        "exp": expires_at,
    }
    raw = base64.urlsafe_b64encode(json.dumps(payload).encode("utf-8")).decode("ascii")
    sig = hmac.new(SECRET_KEY.encode("utf-8"), raw.encode("ascii"), hashlib.sha256).hexdigest()
    token = f"{raw}.{sig}"
    gravar_sessao(token, usuario.get("id"), expires_at)
    return token


def ler_token(token: str) -> dict | None:
    if not token or "." not in token:
        return None
    raw, sig = token.rsplit(".", 1)
    expected = hmac.new(SECRET_KEY.encode("utf-8"), raw.encode("ascii"), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(sig, expected):
        return None
    try:
        data = json.loads(base64.urlsafe_b64decode(raw.encode("ascii")).decode("utf-8"))
        expires_at = int(data.get("exp", 0))
        if expires_at < int(time.time()) or data.get("id") is None:
            return None
        token_hash = hashlib.sha256(token.encode("utf-8")).hexdigest()
        kind, conn = get_db()
        try:
            cur = conn.cursor()
            ph = "%s" if kind == "postgres" else "?"
            cur.execute(
                f"SELECT id, revoked_at FROM auth_sessions WHERE token_hash = {ph}",
                (token_hash,),
            )
            row = cur.fetchone()
            now = int(time.time())
            if row:
                session_id = row["id"] if isinstance(row, sqlite3.Row) else row[0]
                revoked_at = row["revoked_at"] if isinstance(row, sqlite3.Row) else row[1]
                if revoked_at is not None:
                    return None
                cur.execute(
                    f"UPDATE auth_sessions SET last_seen_at = {ph} WHERE id = {ph}",
                    (now, session_id),
                )
            else:
                session_id = uuid.uuid4().hex
                cur.execute(
                    """
                    INSERT INTO auth_sessions
                        (id, user_id, token_hash, device_name, user_agent, created_at, last_seen_at, expires_at, revoked_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)
                    """ if kind == "sqlite" else """
                    INSERT INTO auth_sessions
                        (id, user_id, token_hash, device_name, user_agent, created_at, last_seen_at, expires_at, revoked_at)
                    VALUES (%s, %s, %s, %s, %s, %s, %s, %s, NULL)
                    """,
                    (
                        session_id,
                        str(data["id"]),
                        token_hash,
                        nome_aparelho_atual(),
                        request.headers.get("User-Agent", "")[:500],
                        now,
                        now,
                        expires_at,
                    ),
                )
            conn.commit()
            data["session_id"] = session_id
            data["token_hash"] = token_hash
            return data
        finally:
            conn.close()
    except Exception:
        return None


def obter_user_key() -> str | None:
    auth = request.headers.get("Authorization", "")
    if auth.startswith("Bearer "):
        info = ler_token(auth[7:].strip())
        if info and info.get("id") is not None:
            return f"user:{info['id']}"
    return None


# ---------------------------------------------------------------------------
# Saúde & Configuração pública
# ---------------------------------------------------------------------------
@app.get("/")
@app.get("/ping")
def ping():
    # Responde direto sem tocar no banco Neon para manter o Render acordado
    return jsonify({"status": "ok", "service": "artbetter-backend"}), 200


@app.get("/api/config")
def api_config():
    return jsonify({
        "google_client_id": os.environ.get("GOOGLE_CLIENT_ID", "").strip(),
    }), 200


# ---------------------------------------------------------------------------
# Autenticação (E-mail/Gmail, Telefone e Google OAuth)
# ---------------------------------------------------------------------------
@app.post("/api/auth/registro")
def registro_legado():
    return jsonify({
        "erro": "Confirme o código de 6 dígitos enviado para o seu Gmail para concluir o cadastro."
    }), 400


@app.post("/api/auth/login")
def login_email():
    data = request.get_json(silent=True) or {}
    email = str(data.get("email") or "").strip().lower()
    senha = str(data.get("senha") or "")

    if not email or not senha:
        return jsonify({"erro": "Informe e-mail e senha."}), 400

    kind, conn = get_db()
    ph = "%s" if kind == "postgres" else "?"
    try:
        cur = conn.cursor()
        cur.execute(
            f"SELECT id, nome, email, senha_hash, avatar, email_verificado FROM usuarios WHERE LOWER(email) = {ph}",
            (email,),
        )
        row = cur.fetchone()
        if not row:
            return jsonify({"erro": "Conta não encontrada. Crie uma conta primeiro."}), 401

        if isinstance(row, sqlite3.Row):
            uid, nome, uemail, senha_hash, avatar, verificado = (
                row["id"], row["nome"], row["email"], row["senha_hash"], row["avatar"], row["email_verificado"]
            )
        else:
            uid, nome, uemail, senha_hash, avatar, verificado = row

        if not senha_hash or not check_password_hash(senha_hash, senha):
            return jsonify({"erro": "E-mail ou senha incorretos."}), 401

        if not bool(verificado):
            return jsonify({
                "erro": "Seu e-mail ainda não foi verificado. Confirme o código enviado.",
                "requer_verificacao": True,
            }), 403

        usuario = {"id": uid, "nome": nome, "email": uemail, "avatar": avatar}
        return jsonify({"token": gerar_token(usuario), "usuario": usuario}), 200
    finally:
        conn.close()


@app.post("/api/auth/telefone/registro")
def registro_telefone():
    data = request.get_json(silent=True) or {}
    nome = str(data.get("nome") or "").strip()
    telefone = re.sub(r"[\s().-]", "", str(data.get("telefone") or "").strip())
    senha = str(data.get("senha") or "")

    if len(nome) < 2:
        return jsonify({"erro": "Informe seu nome."}), 400
    if not re.fullmatch(r"\+[1-9][0-9]{7,18}", telefone):
        return jsonify({"erro": "Informe o telefone em formato internacional (ex.: +5511999999999)."}), 400
    if len(senha) < 8:
        return jsonify({"erro": "A senha precisa ter pelo menos 8 caracteres."}), 400

    kind, conn = get_db()
    ph = "%s" if kind == "postgres" else "?"
    try:
        cur = conn.cursor()
        cur.execute(f"SELECT id FROM usuarios WHERE telefone = {ph}", (telefone,))
        if cur.fetchone():
            return jsonify({"erro": "Este telefone já está cadastrado. Vá para a aba Entrar."}), 409

        senha_hash = generate_password_hash(senha)
        verificado_val = True if kind == "postgres" else 1
        cur.execute(
            f"INSERT INTO usuarios (nome, telefone, senha_hash, email_verificado) VALUES ({ph}, {ph}, {ph}, {ph})",
            (nome, telefone, senha_hash, verificado_val),
        )
        conn.commit()
        # Não retorna token: o usuário será levado para a tela de Entrar
        return jsonify({"ok": True, "mensagem": "Conta criada com sucesso! Faça login para entrar."}), 201
    finally:
        conn.close()


@app.post("/api/auth/telefone/login")
def login_telefone():
    data = request.get_json(silent=True) or {}
    telefone = re.sub(r"[\s().-]", "", str(data.get("telefone") or "").strip())
    senha = str(data.get("senha") or "")

    if not telefone or not senha:
        return jsonify({"erro": "Informe telefone e senha."}), 400

    kind, conn = get_db()
    ph = "%s" if kind == "postgres" else "?"
    try:
        cur = conn.cursor()
        cur.execute(
            f"SELECT id, nome, telefone, senha_hash, avatar FROM usuarios WHERE telefone = {ph}",
            (telefone,),
        )
        row = cur.fetchone()
        if not row:
            return jsonify({"erro": "Telefone não encontrado."}), 401

        if isinstance(row, sqlite3.Row):
            uid, nome, utelefone, senha_hash, avatar = (
                row["id"], row["nome"], row["telefone"], row["senha_hash"], row["avatar"]
            )
        else:
            uid, nome, utelefone, senha_hash, avatar = row

        if not senha_hash or not check_password_hash(senha_hash, senha):
            return jsonify({"erro": "Telefone ou senha incorretos."}), 401

        usuario = {"id": uid, "nome": nome, "telefone": utelefone, "avatar": avatar}
        return jsonify({"token": gerar_token(usuario), "usuario": usuario}), 200
    finally:
        conn.close()


@app.post("/api/auth/google")
def login_google():
    data = request.get_json(silent=True) or {}
    credential = str(data.get("credential") or "").strip()
    if not credential:
        return jsonify({"erro": "Credencial do Google ausente."}), 400

    google_client_id = os.environ.get("GOOGLE_CLIENT_ID", "").strip()
    tokeninfo_url = f"https://oauth2.googleapis.com/tokeninfo?id_token={urllib.parse.quote(credential)}"
    try:
        with urllib.request.urlopen(tokeninfo_url, timeout=12) as resp:
            info = json.loads(resp.read().decode("utf-8"))
    except Exception:
        return jsonify({"erro": "Não foi possível validar o token do Google."}), 401

    if google_client_id and info.get("aud") != google_client_id:
        return jsonify({"erro": "Token Google inválido para este aplicativo."}), 401

    email = str(info.get("email") or "").strip().lower()
    if not email or str(info.get("email_verified")).lower() != "true":
        return jsonify({"erro": "Conta Google sem e-mail verificado."}), 401

    nome = str(info.get("name") or email.split("@")[0]).strip()
    avatar = str(info.get("picture") or "").strip() or None

    kind, conn = get_db()
    ph = "%s" if kind == "postgres" else "?"
    try:
        cur = conn.cursor()
        cur.execute(f"SELECT id, nome, avatar FROM usuarios WHERE LOWER(email) = {ph}", (email,))
        row = cur.fetchone()
        verificado_val = True if kind == "postgres" else 1
        if row:
            uid = row["id"] if isinstance(row, sqlite3.Row) else row[0]
            cur.execute(
                f"UPDATE usuarios SET nome = {ph}, avatar = COALESCE({ph}, avatar), email_verificado = {ph} WHERE id = {ph}",
                (nome, avatar, verificado_val, uid),
            )
        else:
            cur.execute(
                f"INSERT INTO usuarios (nome, email, avatar, email_verificado) VALUES ({ph}, {ph}, {ph}, {ph})",
                (nome, email, avatar, verificado_val),
            )
            if kind == "postgres":
                cur.execute("SELECT id FROM usuarios WHERE LOWER(email) = %s", (email,))
                uid = cur.fetchone()[0]
            else:
                uid = cur.lastrowid
        conn.commit()

        usuario = {"id": uid, "nome": nome, "email": email, "avatar": avatar}
        return jsonify({"token": gerar_token(usuario), "usuario": usuario}), 200
    finally:
        conn.close()


# ---------------------------------------------------------------------------
@app.route("/api/auth/perfil", methods=["GET", "PATCH"])
def perfil_usuario():
    authorization = request.headers.get("Authorization", "")
    token = authorization[7:].strip() if authorization.startswith("Bearer ") else ""
    session = ler_token(token)
    if not session or session.get("id") is None:
        return jsonify({"erro": "Sua sessão expirou. Entre novamente."}), 401

    kind, conn = get_db()
    ph = "%s" if kind == "postgres" else "?"
    try:
        cur = conn.cursor()
        cur.execute(
            f"SELECT id, nome, email, telefone, avatar FROM usuarios WHERE id = {ph}",
            (session["id"],),
        )
        row = cur.fetchone()
        if not row:
            return jsonify({"erro": "Conta não encontrada."}), 404

        if isinstance(row, sqlite3.Row):
            usuario = {
                "id": row["id"],
                "nome": row["nome"],
                "email": row["email"],
                "telefone": row["telefone"],
                "avatar": row["avatar"],
            }
        else:
            usuario = dict(zip(("id", "nome", "email", "telefone", "avatar"), row))

        if request.method == "PATCH":
            data = request.get_json(silent=True) or {}
            submitted_email = str(data.get("email") or "").strip().lower()
            current_email = str(usuario.get("email") or "").strip().lower()
            if submitted_email and submitted_email != current_email:
                return jsonify({"erro": "O e-mail da conta não pode ser alterado nas configurações do perfil."}), 400
            nome = str(data.get("nome") or "").strip()
            if len(nome) < 2 or len(nome) > 60:
                return jsonify({"erro": "O nome precisa ter entre 2 e 60 caracteres."}), 400

            updates = ["nome = " + ph]
            values = [nome]
            if "avatar" in data:
                avatar = data.get("avatar")
                if avatar is not None:
                    match = re.fullmatch(
                        r"data:image/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})",
                        str(avatar),
                    )
                    if not match or len(str(avatar)) > 450000:
                        return jsonify({"erro": "A foto precisa ser PNG, JPG ou WebP com até 300 KB após a redução."}), 400
                    try:
                        image_data = base64.b64decode(match.group(2), validate=True)
                    except (ValueError, base64.binascii.Error):
                        return jsonify({"erro": "O arquivo de imagem está inválido."}), 400
                    mime = match.group(1)
                    valid_signature = (
                        (mime == "png" and image_data.startswith(b"\x89PNG\r\n\x1a\n"))
                        or (mime == "jpeg" and image_data.startswith(b"\xff\xd8\xff"))
                        or (mime == "webp" and image_data.startswith(b"RIFF") and image_data[8:12] == b"WEBP")
                    )
                    if len(image_data) > 300 * 1024 or not valid_signature:
                        return jsonify({"erro": "A imagem não passou na validação de formato ou tamanho."}), 400
                updates.append("avatar = " + ph)
                values.append(avatar)

            values.append(session["id"])
            cur.execute(
                f"UPDATE usuarios SET {', '.join(updates)} WHERE id = {ph}",
                tuple(values),
            )
            conn.commit()
            cur.execute(
                f"SELECT id, nome, email, telefone, avatar FROM usuarios WHERE id = {ph}",
                (session["id"],),
            )
            row = cur.fetchone()
            if isinstance(row, sqlite3.Row):
                usuario = dict(row)
            else:
                usuario = dict(zip(("id", "nome", "email", "telefone", "avatar"), row))
        return jsonify({"usuario": usuario}), 200
    finally:
        conn.close()


@app.get("/api/auth/sessoes")
def listar_sessoes_autenticadas():
    authorization = request.headers.get("Authorization", "")
    token = authorization[7:].strip() if authorization.startswith("Bearer ") else ""
    current = ler_token(token)
    if not current or current.get("id") is None:
        return jsonify({"erro": "Sua sessão expirou. Entre novamente."}), 401

    kind, conn = get_db()
    ph = "%s" if kind == "postgres" else "?"
    now = int(time.time())
    try:
        cur = conn.cursor()
        cur.execute(
            f"""
            SELECT id, device_name, created_at, last_seen_at
            FROM auth_sessions
            WHERE user_id = {ph} AND revoked_at IS NULL AND expires_at > {ph}
            ORDER BY last_seen_at DESC
            """,
            (str(current["id"]), now),
        )
        sessions = []
        for row in cur.fetchall():
            if isinstance(row, sqlite3.Row):
                sid, device_name, created_at, last_seen_at = (
                    row["id"], row["device_name"], row["created_at"], row["last_seen_at"]
                )
            else:
                sid, device_name, created_at, last_seen_at = row
            sessions.append({
                "id": sid,
                "aparelho": device_name,
                "criada_em": int(created_at),
                "ultimo_acesso": int(last_seen_at),
                "atual": sid == current.get("session_id"),
            })
        return jsonify({"sessoes": sessions, "total": len(sessions)}), 200
    finally:
        conn.close()


@app.delete("/api/auth/sessoes/<session_id>")
def encerrar_sessao_autenticada(session_id: str):
    authorization = request.headers.get("Authorization", "")
    token = authorization[7:].strip() if authorization.startswith("Bearer ") else ""
    current = ler_token(token)
    if not current or current.get("id") is None:
        return jsonify({"erro": "Sua sessão expirou. Entre novamente."}), 401
    if session_id == current.get("session_id"):
        return jsonify({"erro": "Use o botão Sair para encerrar este aparelho."}), 400

    kind, conn = get_db()
    ph = "%s" if kind == "postgres" else "?"
    try:
        cur = conn.cursor()
        cur.execute(
            f"""
            UPDATE auth_sessions SET revoked_at = {ph}
            WHERE id = {ph} AND user_id = {ph} AND revoked_at IS NULL
            """,
            (int(time.time()), session_id, str(current["id"])),
        )
        if cur.rowcount < 1:
            return jsonify({"erro": "Aparelho não encontrado ou sessão já encerrada."}), 404
        conn.commit()
        return jsonify({"ok": True}), 200
    finally:
        conn.close()


@app.post("/api/auth/logout")
def logout_usuario():
    authorization = request.headers.get("Authorization", "")
    token = authorization[7:].strip() if authorization.startswith("Bearer ") else ""
    current = ler_token(token)
    if not current or not current.get("session_id"):
        return jsonify({"erro": "Sua sessão já foi encerrada."}), 401

    kind, conn = get_db()
    ph = "%s" if kind == "postgres" else "?"
    try:
        cur = conn.cursor()
        cur.execute(
            f"UPDATE auth_sessions SET revoked_at = {ph} WHERE id = {ph} AND user_id = {ph} AND revoked_at IS NULL",
            (int(time.time()), current["session_id"], str(current["id"])),
        )
        conn.commit()
        return jsonify({"ok": True}), 200
    finally:
        conn.close()


# TMDB Helpers & Catálogo
# ---------------------------------------------------------------------------
def tmdb_get(path: str, params: dict | None = None) -> dict:
    if not TMDB_READ_TOKEN and not TMDB_API_KEY:
        raise RuntimeError("Configure TMDB_READ_TOKEN ou TMDB_KEY nas variáveis de ambiente do backend.")
    query = {"language": "pt-BR", **(params or {})}
    if not TMDB_READ_TOKEN and TMDB_API_KEY:
        query["api_key"] = TMDB_API_KEY
    url = f"{TMDB_BASE_URL}{path}?{urllib.parse.urlencode(query)}"
    headers = {"Accept": "application/json"}
    if TMDB_READ_TOKEN:
        headers["Authorization"] = f"Bearer {TMDB_READ_TOKEN}"
    req = urllib.request.Request(url, headers=headers)
    with urllib.request.urlopen(req, timeout=12) as resp:
        return json.loads(resp.read().decode("utf-8"))


def resposta_tmdb_nao_configurado(exc: RuntimeError):
    if "Configure TMDB_READ_TOKEN ou TMDB_KEY" not in str(exc):
        return None
    return jsonify({
        "erro": "TMDB não configurado no backend.",
        "detalhe": str(exc),
        "codigo": "TMDB_CREDENTIALS_MISSING",
    }), 503


def tmdb_mapear(item: dict, forced_cat: str | None = None) -> dict:
    media_type = item.get("media_type") or ("movie" if item.get("title") and not item.get("name") else "tv")
    titulo = item.get("title") or item.get("name") or item.get("original_title") or item.get("original_name") or ""
    date_str = item.get("release_date") or item.get("first_air_date") or ""
    poster_path = item.get("poster_path") or ""
    backdrop_path = item.get("backdrop_path") or ""
    categoria = forced_cat or ("Anime" if item.get("original_language") == "ja" else "Desenho")
    return {
        "tmdb_id": str(item.get("id")),
        "id": str(item.get("id")),
        "media_type": media_type,
        "titulo": titulo,
        "title": titulo,
        "sinopse": item.get("overview") or "Sinopse indisponível em português.",
        "nota": round(float(item.get("vote_average") or 0), 1),
        "ano": date_str[:4],
        "capa": f"{TMDB_IMG_W500}{poster_path}" if poster_path else "",
        "banner": f"{TMDB_IMG_ORIGINAL}{backdrop_path}" if backdrop_path else "",
        "categoria": categoria,
        "formato": "Filme" if media_type == "movie" else "Série",
    }


@app.get("/api/catalogo")
def api_catalogo():
    q = (request.args.get("q") or "").strip()
    cat = (request.args.get("categoria") or "").strip().lower()
    pagina = request.args.get("pagina", "1")
    curadoria = (request.args.get("curadoria") or "").strip().lower()

    try:
        if q:
            p1 = tmdb_get("/search/multi", {"query": q, "page": 1})
            results = [
                x for x in p1.get("results", [])
                if x.get("media_type") in ("tv", "movie") and 16 in (x.get("genre_ids") or [])
            ]
            seen = set()
            items = []
            for raw in results:
                mapped = tmdb_mapear(raw)
                key = f"{mapped['media_type']}:{mapped['tmdb_id']}"
                if key not in seen:
                    seen.add(key)
                    items.append(mapped)
            return jsonify(items), 200

        if curadoria == "semana":
            d = tmdb_get("/trending/all/week", {"page": pagina})
            raw_list = [
                x for x in d.get("results", [])
                if x.get("media_type") in ("movie", "tv") and 16 in (x.get("genre_ids") or [])
            ]
        elif curadoria:
            d = tmdb_get("/discover/movie", {
                "with_genres": "16,12,14" if curadoria == "franquias" else "16",
                "sort_by": "popularity.desc" if curadoria == "franquias" else "vote_count.desc",
                "page": pagina,
            })
            raw_list = [{**x, "media_type": "movie"} for x in d.get("results", [])]
        else:
            lang_filter = {}
            if cat == "anime":
                lang_filter["with_original_language"] = "ja"
            elif cat == "desenho":
                lang_filter["without_original_language"] = "ja"

            tv = tmdb_get("/discover/tv", {"with_genres": 16, "sort_by": "popularity.desc", "page": pagina, **lang_filter})
            mv = tmdb_get("/discover/movie", {"with_genres": 16, "sort_by": "popularity.desc", "page": pagina, **lang_filter})
            raw_list = (
                [{**x, "media_type": "tv"} for x in tv.get("results", [])]
                + [{**x, "media_type": "movie"} for x in mv.get("results", [])]
            )

        forced_cat = "Anime" if cat == "anime" else "Desenho" if cat == "desenho" else None
        seen = set()
        items = []
        for raw in raw_list:
            mapped = tmdb_mapear(raw, forced_cat)
            key = f"{mapped['media_type']}:{mapped['tmdb_id']}"
            if key not in seen:
                seen.add(key)
                items.append(mapped)
        return jsonify(items), 200
    except RuntimeError as exc:
        configured_error = resposta_tmdb_nao_configurado(exc)
        if configured_error:
            return configured_error
        return jsonify({"erro": "Falha ao consultar catálogo TMDB.", "detalhe": str(exc)}), 502
    except Exception as exc:
        return jsonify({"erro": "Falha ao consultar catálogo TMDB.", "detalhe": str(exc)}), 502


@app.get("/api/detalhes/<media_type>/<tmdb_id>")
@app.get("/api/detalhes/<tmdb_id>")
def api_detalhes(tmdb_id: str, media_type: str | None = None):
    mtype = media_type or request.args.get("type") or "tv"
    safe_type = "movie" if mtype == "movie" else "tv"
    try:
        detail = tmdb_get(f"/{safe_type}/{urllib.parse.quote(tmdb_id)}")
        ext = {}
        try:
            ext = tmdb_get(f"/{safe_type}/{urllib.parse.quote(tmdb_id)}/external_ids")
        except Exception:
            pass

        mapped = tmdb_mapear({**detail, "media_type": safe_type})
        seasons = [
            {
                "numero": int(s.get("season_number", 0)),
                "nome": s.get("name") or f"Temporada {s.get('season_number')}",
                "episodios": int(s.get("episode_count", 0)),
            }
            for s in (detail.get("seasons") or [])
            if int(s.get("season_number", 0)) > 0 and int(s.get("episode_count", 0)) > 0
        ]
        runtime_list = detail.get("episode_run_time") or []
        runtime = detail.get("runtime") or (runtime_list[0] if runtime_list else 0) or 0

        return jsonify({
            **mapped,
            "imdb_id": ext.get("imdb_id") or detail.get("imdb_id"),
            "belongs_to_collection": detail.get("belongs_to_collection"),
            "runtime": runtime,
            "temporadas": seasons,
        }), 200
    except RuntimeError as exc:
        configured_error = resposta_tmdb_nao_configurado(exc)
        if configured_error:
            return configured_error
        return jsonify({"erro": "Não foi possível carregar os detalhes.", "detalhe": str(exc)}), 502
    except Exception as exc:
        return jsonify({"erro": "Não foi possível carregar os detalhes.", "detalhe": str(exc)}), 502


# ---------------------------------------------------------------------------
# Fontes de Streaming (/api/assistir) & Proxy HTTPS (/api/proxy-stream)
# ---------------------------------------------------------------------------
def _fetch_stremio_streams(base_url: str, media_type: str, video_id: str, player_num: int) -> list[dict]:
    if not base_url:
        return []
    clean = base_url.strip().rstrip("/")
    if clean.endswith("/manifest.json"):
        clean = clean[: -len("/manifest.json")]
    stremio_type = "movie" if media_type == "movie" else "series"
    endpoint = f"{clean}/stream/{stremio_type}/{urllib.parse.quote(video_id, safe=':')}.json"
    try:
        req = urllib.request.Request(endpoint, headers={"Accept": "application/json", "User-Agent": "ARTBETTER/1.0"})
        with urllib.request.urlopen(req, timeout=8) as resp:
            data = json.loads(resp.read().decode("utf-8"))
    except Exception:
        return []

    out = []
    for st in data.get("streams") or []:
        direct_url = (st.get("url") or "").strip()
        external_url = (st.get("externalUrl") or "").strip()
        url = direct_url or external_url
        # Ignora streams puramente P2P (torrent/infoHash sem URL HTTP/HTTPS),
        # pois navegadores web nao reproduzem BitTorrent direto e marcam como FALHOU.
        if not url or not url.startswith(("http://", "https://")):
            continue
        title = st.get("title") or st.get("description") or st.get("name") or f"Player {player_num}"
        nome = st.get("name") or f"Player {player_num}"
        is_hls = ".m3u8" in url.lower()
        tipo = "externo" if external_url and not direct_url else "hls" if is_hls else "direto"
        out.append({
            "nome": nome,
            "titulo": title.replace("\n", " · "),
            "descricao": st.get("description") or nome,
            "url": url,
            "player": player_num,
            "tipo": tipo,
            "qualidade": "1080p" if "1080" in title else "720p" if "720" in title else "HD",
            "idioma": "Dublado" if re.search(r"dub|pt[- ]?br|dual|por", f"{nome} {title}", re.I) else "Legendado",
        })
    return out


@app.get("/api/assistir/<tmdb_id>/<int:temporada>/<int:episodio>")
def api_assistir(tmdb_id: str, temporada: int, episodio: int):
    media_type = "movie" if request.args.get("type") == "movie" else "tv"
    titulo = (request.args.get("titulo") or "").strip()
    imdb_id = (request.args.get("imdb_id") or "").strip()

    if not imdb_id:
        try:
            ext = tmdb_get(f"/{media_type}/{urllib.parse.quote(tmdb_id)}/external_ids")
            imdb_id = ext.get("imdb_id") or ""
        except Exception:
            pass

    video_id = imdb_id if media_type == "movie" else (f"{imdb_id}:{temporada}:{episodio}" if imdb_id else "")
    streams: list[dict] = []

    p1_url = os.environ.get("PLAYER1_ADDON_URL") or os.environ.get("PT_ADDON_URL") or "https://archive-addon.onrender.com/manifest.json"
    p2_url = os.environ.get("PLAYER2_ADDON_URL") or os.environ.get("ADDON_URL") or "https://watchhub.strem.io/manifest.json"
    p3_url = os.environ.get("PLAYER3_ADDON_URL") or ""

    tid_q = urllib.parse.quote(tmdb_id)
    imdb_q = urllib.parse.quote(imdb_id) if imdb_id else ""

    # --- PLAYER 1: Português / Dublado & Multi-Áudio PT-BR (HTTPS) ---
    if media_type == "movie":
        movie_ref = imdb_q or tid_q
        streams.extend([
            {
                "nome": "SuperFlix BR (.top)",
                "titulo": f"{titulo or 'Filme'} · Dublado / Legendado",
                "descricao": "Servidor Brasileiro Principal",
                "url": f"https://superflixapi.top/filme/{movie_ref}",
                "player": 1,
                "tipo": "embed",
                "qualidade": "HD",
                "idioma": "PT-BR",
            },
            {
                "nome": "SuperFlix Espelho (.run)",
                "titulo": f"{titulo or 'Filme'} · Dublado / Legendado",
                "descricao": "Servidor Brasileiro Espelho 1",
                "url": f"https://superflixapi.run/filme/{movie_ref}",
                "player": 1,
                "tipo": "embed",
                "qualidade": "HD",
                "idioma": "PT-BR",
            },
            {
                "nome": "SuperFlix Espelho (.asia)",
                "titulo": f"{titulo or 'Filme'} · Dublado / Legendado",
                "descricao": "Servidor Brasileiro Espelho 2",
                "url": f"https://superflixapi.asia/filme/{movie_ref}",
                "player": 1,
                "tipo": "embed",
                "qualidade": "HD",
                "idioma": "PT-BR",
            },
            {
                "nome": "Embedder PT-BR",
                "titulo": f"{titulo or 'Filme'} · Áudio/Legenda PT-BR",
                "descricao": "Player Multi-Idioma Brasileiro",
                "url": f"https://embedder.net/e/movie?tmdb={tid_q}",
                "player": 1,
                "tipo": "embed",
                "qualidade": "HD",
                "idioma": "PT-BR",
            },
            {
                "nome": "SmashyStream PT-BR",
                "titulo": f"{titulo or 'Filme'} · Áudio/Legenda PT-BR",
                "descricao": "Seletor de Áudio/Legenda PT-BR",
                "url": f"https://player.smashy.stream/movie/{tid_q}",
                "player": 1,
                "tipo": "embed",
                "qualidade": "HD",
                "idioma": "PT-BR",
            },
        ])
    else:
        streams.extend([
            {
                "nome": "SuperFlix BR (.top)",
                "titulo": f"{titulo or 'Episódio'} · T{temporada}:E{episodio:02d}",
                "descricao": "Servidor Brasileiro Principal",
                "url": f"https://superflixapi.top/serie/{tid_q}/{temporada}/{episodio}",
                "player": 1,
                "tipo": "embed",
                "qualidade": "HD",
                "idioma": "PT-BR",
            },
            {
                "nome": "SuperFlix Espelho (.run)",
                "titulo": f"{titulo or 'Episódio'} · T{temporada}:E{episodio:02d}",
                "descricao": "Servidor Brasileiro Espelho 1",
                "url": f"https://superflixapi.run/serie/{tid_q}/{temporada}/{episodio}",
                "player": 1,
                "tipo": "embed",
                "qualidade": "HD",
                "idioma": "PT-BR",
            },
            {
                "nome": "SuperFlix Espelho (.asia)",
                "titulo": f"{titulo or 'Episódio'} · T{temporada}:E{episodio:02d}",
                "descricao": "Servidor Brasileiro Espelho 2",
                "url": f"https://superflixapi.asia/serie/{tid_q}/{temporada}/{episodio}",
                "player": 1,
                "tipo": "embed",
                "qualidade": "HD",
                "idioma": "PT-BR",
            },
            {
                "nome": "Embedder PT-BR",
                "titulo": f"{titulo or 'Episódio'} · T{temporada}:E{episodio:02d}",
                "descricao": "Player Multi-Idioma Brasileiro",
                "url": f"https://embedder.net/e/series?tmdb={tid_q}&sea={temporada}&epi={episodio}",
                "player": 1,
                "tipo": "embed",
                "qualidade": "HD",
                "idioma": "PT-BR",
            },
            {
                "nome": "SmashyStream PT-BR",
                "titulo": f"{titulo or 'Episódio'} · T{temporada}:E{episodio:02d}",
                "descricao": "Seletor de Áudio/Legenda PT-BR",
                "url": f"https://player.smashy.stream/tv/{tid_q}?s={temporada}&e={episodio}",
                "player": 1,
                "tipo": "embed",
                "qualidade": "HD",
                "idioma": "PT-BR",
            },
        ])

    if video_id:
        streams.extend(_fetch_stremio_streams(p1_url, media_type, video_id, 1))

    # --- PLAYER 2: Legendado HD (VidSrc XYZ / IN / PM com GDrive) ---
    if media_type == "movie":
        streams.extend([
            {
                "nome": "VidSrc XYZ (GDrive)",
                "titulo": f"{titulo or 'Filme'} · Legendado HD",
                "descricao": "Clique em SERVERS → GDrive",
                "url": f"https://vidsrc.xyz/embed/movie/{tid_q}",
                "player": 2,
                "tipo": "embed",
                "qualidade": "HD",
                "idioma": "Legendado",
            },
            {
                "nome": "VidSrc IN (Espelho)",
                "titulo": f"{titulo or 'Filme'} · Legendado HD",
                "descricao": "Espelho VidSrc 1",
                "url": f"https://vidsrc.in/embed/movie/{tid_q}",
                "player": 2,
                "tipo": "embed",
                "qualidade": "HD",
                "idioma": "Legendado",
            },
            {
                "nome": "VidSrc PM (Espelho 2)",
                "titulo": f"{titulo or 'Filme'} · Legendado HD",
                "descricao": "Espelho VidSrc 2",
                "url": f"https://vidsrc.pm/embed/movie/{tid_q}",
                "player": 2,
                "tipo": "embed",
                "qualidade": "HD",
                "idioma": "Legendado",
            },
        ])
    else:
        streams.extend([
            {
                "nome": "VidSrc XYZ (GDrive)",
                "titulo": f"{titulo or 'Episódio'} · T{temporada}:E{episodio:02d}",
                "descricao": "Clique em SERVERS → GDrive",
                "url": f"https://vidsrc.xyz/embed/tv/{tid_q}/{temporada}/{episodio}",
                "player": 2,
                "tipo": "embed",
                "qualidade": "HD",
                "idioma": "Legendado",
            },
            {
                "nome": "VidSrc IN (Espelho)",
                "titulo": f"{titulo or 'Episódio'} · T{temporada}:E{episodio:02d}",
                "descricao": "Espelho VidSrc 1",
                "url": f"https://vidsrc.in/embed/tv/{tid_q}/{temporada}/{episodio}",
                "player": 2,
                "tipo": "embed",
                "qualidade": "HD",
                "idioma": "Legendado",
            },
            {
                "nome": "VidSrc PM (Espelho 2)",
                "titulo": f"{titulo or 'Episódio'} · T{temporada}:E{episodio:02d}",
                "descricao": "Espelho VidSrc 2",
                "url": f"https://vidsrc.pm/embed/tv/{tid_q}/{temporada}/{episodio}",
                "player": 2,
                "tipo": "embed",
                "qualidade": "HD",
                "idioma": "Legendado",
            },
        ])

    if video_id:
        streams.extend(_fetch_stremio_streams(p2_url, media_type, video_id, 2))

    # --- PLAYER 3: Alternativo HD (VidLink / VidJoy / AutoEmbed / MoviesAPI) ---
    if media_type == "movie":
        streams.extend([
            {
                "nome": "VidLink Pro HD",
                "titulo": f"{titulo or 'Filme'} · Alternativo Rápido",
                "descricao": "Servidor Rápido 1",
                "url": f"https://vidlink.pro/movie/{tid_q}?primaryColor=8b5cf6&autoplay=true",
                "player": 3,
                "tipo": "embed",
                "qualidade": "HD",
                "idioma": "Alternativo",
            },
            {
                "nome": "VidJoy Pro HD",
                "titulo": f"{titulo or 'Filme'} · Alternativo 2",
                "descricao": "Servidor Rápido 2",
                "url": f"https://vidjoy.pro/embed/movie/{tid_q}",
                "player": 3,
                "tipo": "embed",
                "qualidade": "HD",
                "idioma": "Alternativo",
            },
            {
                "nome": "AutoEmbed HD",
                "titulo": f"{titulo or 'Filme'} · Backup",
                "descricao": "Servidor Backup",
                "url": f"https://player.autoembed.cc/embed/movie/{tid_q}",
                "player": 3,
                "tipo": "embed",
                "qualidade": "HD",
                "idioma": "Alternativo",
            },
            {
                "nome": "MoviesAPI Club",
                "titulo": f"{titulo or 'Filme'} · Backup 2",
                "descricao": "Servidor Backup 2",
                "url": f"https://moviesapi.club/movie/{tid_q}",
                "player": 3,
                "tipo": "embed",
                "qualidade": "HD",
                "idioma": "Alternativo",
            },
        ])
    else:
        streams.extend([
            {
                "nome": "VidLink Pro HD",
                "titulo": f"{titulo or 'Episódio'} · T{temporada}:E{episodio:02d}",
                "descricao": "Servidor Rápido 1",
                "url": f"https://vidlink.pro/tv/{tid_q}/{temporada}/{episodio}?primaryColor=8b5cf6&autoplay=true",
                "player": 3,
                "tipo": "embed",
                "qualidade": "HD",
                "idioma": "Alternativo",
            },
            {
                "nome": "VidJoy Pro HD",
                "titulo": f"{titulo or 'Episódio'} · T{temporada}:E{episodio:02d}",
                "descricao": "Servidor Rápido 2",
                "url": f"https://vidjoy.pro/embed/tv/{tid_q}/{temporada}/{episodio}",
                "player": 3,
                "tipo": "embed",
                "qualidade": "HD",
                "idioma": "Alternativo",
            },
            {
                "nome": "AutoEmbed HD",
                "titulo": f"{titulo or 'Episódio'} · T{temporada}:E{episodio:02d}",
                "descricao": "Servidor Backup",
                "url": f"https://player.autoembed.cc/embed/tv/{tid_q}/{temporada}/{episodio}",
                "player": 3,
                "tipo": "embed",
                "qualidade": "HD",
                "idioma": "Alternativo",
            },
            {
                "nome": "MoviesAPI Club",
                "titulo": f"{titulo or 'Episódio'} · T{temporada}:E{episodio:02d}",
                "descricao": "Servidor Backup 2",
                "url": f"https://moviesapi.club/tv/{tid_q}-{temporada}-{episodio}",
                "player": 3,
                "tipo": "embed",
                "qualidade": "HD",
                "idioma": "Alternativo",
            },
        ])

    if video_id:
        streams.extend(_fetch_stremio_streams(p3_url, media_type, video_id, 3))

    return jsonify({"streams": streams}), 200


@app.route("/api/proxy-stream", methods=["GET", "OPTIONS"])
def proxy_stream():
    if request.method == "OPTIONS":
        resp = Response("", status=204)
        resp.headers["Access-Control-Allow-Origin"] = "*"
        resp.headers["Access-Control-Allow-Methods"] = "GET, OPTIONS"
        resp.headers["Access-Control-Allow-Headers"] = "Range, Content-Type"
        return resp

    target_url = (request.args.get("url") or "").strip()
    parsed = urllib.parse.urlparse(target_url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return jsonify({"erro": "URL de stream inválida."}), 400

    host_lower = (parsed.hostname or "").lower()
    if host_lower in ("localhost", "127.0.0.1", "0.0.0.0") or host_lower.startswith(("10.", "192.168.", "169.254.")):
        return jsonify({"erro": "Host não permitido."}), 403

    req_headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
        "Referer": f"{parsed.scheme}://{parsed.netloc}/",
        "Accept": "*/*",
    }
    range_header = request.headers.get("Range")
    if range_header:
        req_headers["Range"] = range_header

    req = urllib.request.Request(target_url, headers=req_headers)
    try:
        upstream = urllib.request.urlopen(req, timeout=20)
    except urllib.error.HTTPError as exc:
        return jsonify({"erro": f"Falha ao abrir stream ({exc.code})."}), exc.code
    except Exception as exc:
        return jsonify({"erro": "Não foi possível conectar à fonte do vídeo.", "detalhe": str(exc)}), 502

    content_type = upstream.headers.get("Content-Type") or "application/octet-stream"
    status_code = getattr(upstream, "status", 200) or 200

    def generate():
        try:
            while True:
                chunk = upstream.read(65536)
                if not chunk:
                    break
                yield chunk
        finally:
            try:
                upstream.close()
            except Exception:
                pass

    out_headers = {
        "Content-Type": content_type,
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Expose-Headers": "Content-Length, Content-Range, Accept-Ranges",
        "Cache-Control": "no-cache",
    }
    for h in ("Content-Length", "Content-Range", "Accept-Ranges"):
        val = upstream.headers.get(h)
        if val:
            out_headers[h] = val

    return Response(stream_with_context(generate()), status=status_code, headers=out_headers)


# ---------------------------------------------------------------------------
# Minha Lista (/api/lista)
# ---------------------------------------------------------------------------
@app.get("/api/lista")
def listar_favoritos():
    user_key = obter_user_key()
    if not user_key:
        return jsonify({"erro": "Entre na sua conta para acessar Minha Lista."}), 401
    kind, conn = get_db()
    ph = "%s" if kind == "postgres" else "?"
    try:
        cur = conn.cursor()
        cur.execute(
            f"SELECT payload_json FROM lista_favoritos WHERE user_key = {ph} ORDER BY criado_em DESC",
            (user_key,),
        )
        items = []
        for row in cur.fetchall():
            raw = row["payload_json"] if isinstance(row, sqlite3.Row) else row[0]
            try:
                items.append(json.loads(raw))
            except Exception:
                pass
        return jsonify(items), 200
    finally:
        conn.close()


@app.post("/api/lista")
def salvar_favorito():
    body = request.get_json(silent=True) or {}
    tmdb_id = str(body.get("tmdb_id") or "").strip()
    media_type = "movie" if body.get("media_type") == "movie" else "tv"
    if not tmdb_id:
        return jsonify({"erro": "tmdb_id obrigatório."}), 400

    user_key = obter_user_key()
    if not user_key:
        return jsonify({"erro": "Entre na sua conta para salvar em Minha Lista."}), 401
    payload_str = json.dumps({**body, "tmdb_id": tmdb_id, "media_type": media_type}, ensure_ascii=False)
    kind, conn = get_db()
    try:
        cur = conn.cursor()
        if kind == "postgres":
            cur.execute(
                """
                INSERT INTO lista_favoritos (user_key, tmdb_id, media_type, payload_json)
                VALUES (%s, %s, %s, %s)
                ON CONFLICT (user_key, tmdb_id, media_type) DO UPDATE SET payload_json = EXCLUDED.payload_json
                """,
                (user_key, tmdb_id, media_type, payload_str),
            )
        else:
            cur.execute(
                """
                INSERT OR REPLACE INTO lista_favoritos (user_key, tmdb_id, media_type, payload_json)
                VALUES (?, ?, ?, ?)
                """,
                (user_key, tmdb_id, media_type, payload_str),
            )
        conn.commit()
        return jsonify({"ok": True}), 200
    finally:
        conn.close()


@app.delete("/api/lista/<tmdb_id>")
@app.delete("/api/lista")
def remover_favorito(tmdb_id: str | None = None):
    tid = str(tmdb_id or request.args.get("tmdb_id") or "").strip()
    media_type = "movie" if request.args.get("media_type") == "movie" else "tv"
    if not tid:
        return jsonify({"erro": "tmdb_id obrigatório."}), 400

    user_key = obter_user_key()
    if not user_key:
        return jsonify({"erro": "Entre na sua conta para alterar Minha Lista."}), 401
    kind, conn = get_db()
    ph = "%s" if kind == "postgres" else "?"
    try:
        cur = conn.cursor()
        cur.execute(
            f"DELETE FROM lista_favoritos WHERE user_key = {ph} AND tmdb_id = {ph} AND media_type = {ph}",
            (user_key, tid, media_type),
        )
        conn.commit()
        return jsonify({"ok": True}), 200
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Progresso / Assistidos (/api/progresso)
# ---------------------------------------------------------------------------
@app.get("/api/progresso")
def listar_progresso():
    user_key = obter_user_key()
    if not user_key:
        return jsonify({"erro": "Entre na sua conta para acessar seu progresso."}), 401
    kind, conn = get_db()
    ph = "%s" if kind == "postgres" else "?"
    try:
        cur = conn.cursor()
        cur.execute(
            f"SELECT payload_json FROM progresso_assistido WHERE user_key = {ph} ORDER BY atualizado_em DESC",
            (user_key,),
        )
        items = []
        for row in cur.fetchall():
            raw = row["payload_json"] if isinstance(row, sqlite3.Row) else row[0]
            try:
                items.append(json.loads(raw))
            except Exception:
                pass
        return jsonify(items), 200
    finally:
        conn.close()


@app.post("/api/progresso")
def salvar_progresso():
    body = request.get_json(silent=True) or {}
    tmdb_id = str(body.get("tmdb_id") or "").strip()
    media_type = "movie" if body.get("media_type") == "movie" else "tv"
    if not tmdb_id:
        return jsonify({"erro": "tmdb_id obrigatório."}), 400

    atualizado_em = str(body.get("atualizado_em") or datetime.now(timezone.utc).isoformat())
    payload = {**body, "tmdb_id": tmdb_id, "media_type": media_type, "atualizado_em": atualizado_em}
    payload_str = json.dumps(payload, ensure_ascii=False)
    user_key = obter_user_key()
    if not user_key:
        return jsonify({"erro": "Entre na sua conta para salvar seu progresso."}), 401

    kind, conn = get_db()
    try:
        cur = conn.cursor()
        if kind == "postgres":
            cur.execute(
                """
                INSERT INTO progresso_assistido (user_key, tmdb_id, media_type, payload_json, atualizado_em)
                VALUES (%s, %s, %s, %s, %s)
                ON CONFLICT (user_key, tmdb_id, media_type) DO UPDATE SET
                    payload_json = EXCLUDED.payload_json,
                    atualizado_em = EXCLUDED.atualizado_em
                """,
                (user_key, tmdb_id, media_type, payload_str, atualizado_em),
            )
        else:
            cur.execute(
                """
                INSERT OR REPLACE INTO progresso_assistido (user_key, tmdb_id, media_type, payload_json, atualizado_em)
                VALUES (?, ?, ?, ?, ?)
                """,
                (user_key, tmdb_id, media_type, payload_str, atualizado_em),
            )
        conn.commit()
        return jsonify({"ok": True}), 200
    finally:
        conn.close()


@app.delete("/api/progresso/<tmdb_id>")
@app.delete("/api/progresso")
def remover_progresso(tmdb_id: str | None = None):
    tid = str(tmdb_id or request.args.get("tmdb_id") or "").strip()
    media_type = "movie" if request.args.get("media_type") == "movie" else "tv"
    if not tid:
        return jsonify({"erro": "tmdb_id obrigatório."}), 400

    user_key = obter_user_key()
    if not user_key:
        return jsonify({"erro": "Entre na sua conta para alterar seu progresso."}), 401
    kind, conn = get_db()
    ph = "%s" if kind == "postgres" else "?"
    try:
        cur = conn.cursor()
        cur.execute(
            f"DELETE FROM progresso_assistido WHERE user_key = {ph} AND tmdb_id = {ph} AND media_type = {ph}",
            (user_key, tid, media_type),
        )
        conn.commit()
        return jsonify({"ok": True}), 200
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Avaliações (/api/avaliacoes)
# ---------------------------------------------------------------------------
@app.get("/api/avaliacoes/<tmdb_id>")
def listar_avaliacoes(tmdb_id: str):
    kind, conn = get_db()
    ph = "%s" if kind == "postgres" else "?"
    try:
        cur = conn.cursor()
        cur.execute(
            f"SELECT id, tmdb_id, autor, nota, texto, data FROM avaliacoes WHERE tmdb_id = {ph} ORDER BY data DESC",
            (str(tmdb_id),),
        )
        out = []
        for row in cur.fetchall():
            if isinstance(row, sqlite3.Row):
                out.append(dict(row))
            else:
                out.append({
                    "id": row[0],
                    "tmdb_id": row[1],
                    "autor": row[2],
                    "nota": row[3],
                    "texto": row[4],
                    "data": row[5],
                })
        return jsonify(out), 200
    finally:
        conn.close()


@app.post("/api/avaliacoes")
def criar_avaliacao():
    body = request.get_json(silent=True) or {}
    av_id = str(body.get("id") or "").strip()
    tmdb_id = str(body.get("tmdb_id") or "").strip()
    autor = str(body.get("autor") or "Anônimo").strip()[:60]
    nota = int(body.get("nota") or 0)
    texto = str(body.get("texto") or "").strip()[:1000]
    data = str(body.get("data") or datetime.now(timezone.utc).isoformat())

    if not av_id or not tmdb_id or not (1 <= nota <= 5):
        return jsonify({"erro": "Dados de avaliação inválidos."}), 400

    kind, conn = get_db()
    try:
        cur = conn.cursor()
        if kind == "postgres":
            cur.execute(
                """
                INSERT INTO avaliacoes (id, tmdb_id, autor, nota, texto, data)
                VALUES (%s, %s, %s, %s, %s, %s)
                ON CONFLICT (id) DO NOTHING
                """,
                (av_id, tmdb_id, autor, nota, texto, data),
            )
        else:
            cur.execute(
                """
                INSERT OR IGNORE INTO avaliacoes (id, tmdb_id, autor, nota, texto, data)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (av_id, tmdb_id, autor, nota, texto, data),
            )
        conn.commit()
        return jsonify({"ok": True}), 201
    finally:
        conn.close()


@app.delete("/api/avaliacoes/<av_id>")
def deletar_avaliacao(av_id: str):
    kind, conn = get_db()
    ph = "%s" if kind == "postgres" else "?"
    try:
        cur = conn.cursor()
        cur.execute(f"DELETE FROM avaliacoes WHERE id = {ph}", (str(av_id),))
        conn.commit()
        return jsonify({"ok": True}), 200
    finally:
        conn.close()


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "5000"))
    app.run(host="0.0.0.0", port=port, debug=True)
