"""
Módulo de validação rigorosa de Gmail/e-mail e verificação por código OTP (6 dígitos)
para o backend Flask do ARTBETTER.

Como integrar no seu backend/app.py:
    from email_verification import auth_verificacao_bp, init_verificacao_db
    init_verificacao_db()
    app.register_blueprint(auth_verificacao_bp)
"""

import hashlib
import json
import os
import re
import secrets
import smtplib
import socket
import sqlite3
import subprocess
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage

from flask import Blueprint, jsonify, request
from werkzeug.security import generate_password_hash

auth_verificacao_bp = Blueprint("auth_verificacao", __name__)

DOMINIOS_DESCARTAVEIS = {
    "tempmail.com", "temp-mail.org", "10minutemail.com", "guerrillamail.com",
    "mailinator.com", "yopmail.com", "sharklasers.com", "throwawaymail.com",
    "getnada.com", "trashmail.com", "fakeinbox.com", "dispostable.com",
    "maildrop.cc", "mintemail.com", "emailondeck.com", "mohmal.com",
}

TYPOS_DOMINIO = {
    "gmal.com": "gmail.com",
    "gmial.com": "gmail.com",
    "gamil.com": "gmail.com",
    "gnail.com": "gmail.com",
    "gmail.con": "gmail.com",
    "gmail.co": "gmail.com",
    "gmail.com.br": "gmail.com",
    "hotmal.com": "hotmail.com",
    "outlok.com": "outlook.com",
}


def _now_utc() -> datetime:
    return datetime.now(timezone.utc)


def _hash_codigo(email: str, codigo: str) -> str:
    secret = os.environ.get("SECRET_KEY", "artbetter-otp-secret")
    raw = f"{secret}:{email.lower().strip()}:{codigo.strip()}".encode("utf-8")
    return hashlib.sha256(raw).hexdigest()


def dominio_tem_mx(dominio: str) -> bool:
    """Verifica se o domínio possui registros MX ou A válidos para receber e-mails."""
    dominio = dominio.strip().lower()
    if dominio in {"gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "yahoo.com", "icloud.com"}:
        return True
    try:
        import dns.resolver  # type: ignore
        answers = dns.resolver.resolve(dominio, "MX", lifetime=5.0)
        if len(answers) > 0:
            return True
    except Exception:
        pass

    try:
        out = subprocess.check_output(
            ["nslookup", "-type=mx", dominio],
            stderr=subprocess.DEVNULL,
            timeout=4,
            text=True,
        )
        if "mail exchanger" in out.lower() or "mx preference" in out.lower():
            return True
    except Exception:
        pass

    try:
        socket.getaddrinfo(dominio, 25, proto=socket.IPPROTO_TCP)
        return True
    except Exception:
        return False


def validar_email_servidor(email_raw: str) -> tuple[bool, str]:
    email = (email_raw or "").strip().lower()
    if not email or "@" not in email or email.count("@") != 1:
        return False, "Informe um endereço de e-mail válido."

    usuario, dominio = email.split("@", 1)
    if not usuario or not dominio or "." not in dominio:
        return False, "Informe um domínio de e-mail válido."

    if dominio in TYPOS_DOMINIO:
        return False, f"Domínio inválido. Você quis dizer @{TYPOS_DOMINIO[dominio]}?"

    if dominio in DOMINIOS_DESCARTAVEIS:
        return False, "E-mails temporários não são aceitos. Use uma conta Gmail ou e-mail pessoal real."

    if dominio in {"gmail.com", "googlemail.com"}:
        base_usuario = usuario.split("+", 1)[0]
        if len(base_usuario) < 6 or len(base_usuario) > 30:
            return False, "Contas Gmail precisam ter entre 6 e 30 caracteres antes de @gmail.com."
        if not re.fullmatch(r"[a-z0-9.]+", base_usuario):
            return False, "Contas Gmail aceitam apenas letras (a-z), números (0-9) e pontos (.)."
        if base_usuario.startswith(".") or base_usuario.endswith(".") or ".." in base_usuario:
            return False, "Usuário do Gmail inválido."
    else:
        if not re.fullmatch(r"[a-z0-9._%+-]{2,64}@[a-z0-9.-]+\.[a-z]{2,}", email):
            return False, "Formato de e-mail inválido."

    if not dominio_tem_mx(dominio):
        return False, f"O domínio @{dominio} não existe ou não recebe e-mails."

    return True, email


def _get_db_connection():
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


def init_verificacao_db() -> None:
    kind, conn = _get_db_connection()
    try:
        cur = conn.cursor()
        if kind == "postgres":
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS pending_registrations (
                    email TEXT PRIMARY KEY,
                    nome TEXT NOT NULL,
                    senha_hash TEXT NOT NULL,
                    codigo_hash TEXT NOT NULL,
                    tentativas INTEGER NOT NULL DEFAULT 0,
                    expira_em TIMESTAMPTZ NOT NULL,
                    criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
                )
                """
            )
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS usuarios (
                    id SERIAL PRIMARY KEY,
                    nome TEXT NOT NULL,
                    email TEXT UNIQUE,
                    telefone TEXT UNIQUE,
                    senha_hash TEXT,
                    avatar TEXT,
                    email_verificado BOOLEAN NOT NULL DEFAULT TRUE,
                    criado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
                )
                """
            )
            cur.execute("ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS email_verificado BOOLEAN NOT NULL DEFAULT TRUE")
        else:
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS pending_registrations (
                    email TEXT PRIMARY KEY,
                    nome TEXT NOT NULL,
                    senha_hash TEXT NOT NULL,
                    codigo_hash TEXT NOT NULL,
                    tentativas INTEGER NOT NULL DEFAULT 0,
                    expira_em TEXT NOT NULL,
                    criado_em TEXT NOT NULL
                )
                """
            )
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS usuarios (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    nome TEXT NOT NULL,
                    email TEXT UNIQUE,
                    telefone TEXT UNIQUE,
                    senha_hash TEXT,
                    avatar TEXT,
                    email_verificado INTEGER NOT NULL DEFAULT 1,
                    criado_em TEXT DEFAULT CURRENT_TIMESTAMP
                )
                """
            )
            try:
                cur.execute("ALTER TABLE usuarios ADD COLUMN email_verificado INTEGER NOT NULL DEFAULT 1")
            except Exception:
                pass
        conn.commit()
    finally:
        conn.close()


def enviar_email_otp(destinatario: str, nome: str, codigo: str) -> tuple[bool, str | None]:
    """
    Envia o código de 6 dígitos usando:
      1) Brevo API HTTPS (BREVO_API_KEY + EMAIL_FROM) — funciona no Render Free Tier
      2) Resend API HTTPS (RESEND_API_KEY + EMAIL_FROM) — funciona no Render Free Tier
      3) SMTP (SMTP_USER + SMTP_PASS)
    """
    assunto = f"{codigo} é o seu código de verificação · ARTBETTER"
    html_corpo = f"""
    <div style="font-family:Arial,sans-serif;background:#0b0d12;color:#f1f3f9;padding:28px;border-radius:14px;max-width:460px;margin:auto">
      <h2 style="margin:0 0 12px;color:#8b5cf6">ARTBETTER</h2>
      <p style="margin:0 0 16px;font-size:15px">Olá, <b>{nome}</b>! Use o código abaixo para confirmar seu Gmail e concluir a criação da sua conta:</p>
      <div style="font-size:32px;font-weight:800;letter-spacing:8px;text-align:center;padding:16px;background:#161924;border:1px solid #2d3348;border-radius:10px;color:#ffffff">
        {codigo}
      </div>
      <p style="margin:16px 0 0;font-size:12px;color:#8b93a7">Este código expira em 10 minutos. Se você não solicitou este cadastro, ignore este e-mail.</p>
    </div>
    """

    brevo_key = os.environ.get("BREVO_API_KEY", "").strip()
    sender_email = os.environ.get("EMAIL_FROM", os.environ.get("SMTP_USER", "")).strip()
    if brevo_key and sender_email:
        payload = json.dumps({
            "sender": {"name": "ARTBETTER", "email": sender_email},
            "to": [{"email": destinatario, "name": nome}],
            "subject": assunto,
            "htmlContent": html_corpo,
        }).encode("utf-8")
        req = urllib.request.Request(
            "https://api.brevo.com/v3/smtp/email",
            data=payload,
            headers={
                "accept": "application/json",
                "api-key": brevo_key,
                "content-type": "application/json",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=15) as resp:
                if 200 <= resp.status < 300:
                    return True, None
        except urllib.error.HTTPError as exc:
            return False, f"Falha ao enviar e-mail via Brevo (HTTP {exc.code})."
        except Exception:
            return False, "Erro de rede ao enviar e-mail de verificação."

    resend_key = os.environ.get("RESEND_API_KEY", "").strip()
    if resend_key:
        from_addr = sender_email or "ARTBETTER <onboarding@resend.dev>"
        payload = json.dumps({
            "from": from_addr,
            "to": [destinatario],
            "subject": assunto,
            "html": html_corpo,
        }).encode("utf-8")
        req = urllib.request.Request(
            "https://api.resend.com/emails",
            data=payload,
            headers={
                "Authorization": f"Bearer {resend_key}",
                "Content-Type": "application/json",
            },
            method="POST",
        )
        try:
            with urllib.request.urlopen(req, timeout=15) as resp:
                if 200 <= resp.status < 300:
                    return True, None
        except urllib.error.HTTPError as exc:
            return False, f"Falha ao enviar e-mail via Resend (HTTP {exc.code})."
        except Exception:
            return False, "Erro de rede ao enviar e-mail de verificação."

    smtp_user = os.environ.get("SMTP_USER", "").strip()
    smtp_pass = os.environ.get("SMTP_PASS", "").strip()
    smtp_host = os.environ.get("SMTP_HOST", "smtp.gmail.com").strip()
    smtp_port = int(os.environ.get("SMTP_PORT", "465"))
    if smtp_user and smtp_pass:
        msg = EmailMessage()
        msg["Subject"] = assunto
        msg["From"] = f"ARTBETTER <{smtp_user}>"
        msg["To"] = destinatario
        msg.set_content(f"Olá {nome}, seu código de verificação ARTBETTER é: {codigo} (válido por 10 minutos).")
        msg.add_alternative(html_corpo, subtype="html")
        try:
            with smtplib.SMTP_SSL(smtp_host, smtp_port, timeout=15) as server:
                server.login(smtp_user, smtp_pass)
                server.send_message(msg)
            return True, None
        except Exception:
            return False, "Não foi possível enviar o e-mail pelo servidor SMTP."

    # Fallback automático: se nenhum provedor de e-mail (Brevo/Resend/SMTP) foi configurado
    # no Render, exibe o código de 6 dígitos na tela para não bloquear o cadastro.
    if os.environ.get("ALLOW_DEV_OTP", "1").strip() != "0":
        return True, codigo

    return False, (
        "Serviço de envio de e-mail não configurado no servidor. "
        "Configure BREVO_API_KEY + EMAIL_FROM (ou RESEND_API_KEY) no Render para validar contas Gmail."
    )


@auth_verificacao_bp.post("/api/auth/registro/solicitar-codigo")
def solicitar_codigo():
    data = request.get_json(silent=True) or {}
    nome = str(data.get("nome") or "").strip()
    senha = str(data.get("senha") or "")
    ok_email, email_ou_erro = validar_email_servidor(str(data.get("email") or ""))

    if len(nome) < 2:
        return jsonify({"erro": "Informe seu nome (mínimo 2 caracteres)."}), 400
    if not ok_email:
        return jsonify({"erro": email_ou_erro}), 400
    if len(senha) < 8:
        return jsonify({"erro": "A senha precisa ter pelo menos 8 caracteres."}), 400

    email = email_ou_erro
    init_verificacao_db()
    kind, conn = _get_db_connection()
    ph = "%s" if kind == "postgres" else "?"
    try:
        cur = conn.cursor()
        cur.execute(f"SELECT id FROM usuarios WHERE LOWER(email) = {ph}", (email,))
        if cur.fetchone():
            return jsonify({"erro": "Este e-mail já está cadastrado. Vá para a aba Entrar."}), 409

        codigo = f"{secrets.randbelow(900000) + 100000}"
        codigo_hash = _hash_codigo(email, codigo)
        senha_hash = generate_password_hash(senha)
        expira_em = _now_utc() + timedelta(minutes=10)

        enviado, erro_ou_dev = enviar_email_otp(email, nome, codigo)
        if not enviado:
            return jsonify({"erro": erro_ou_dev}), 503

        if kind == "postgres":
            cur.execute(
                """
                INSERT INTO pending_registrations (email, nome, senha_hash, codigo_hash, tentativas, expira_em)
                VALUES (%s, %s, %s, %s, 0, %s)
                ON CONFLICT (email) DO UPDATE SET
                    nome = EXCLUDED.nome,
                    senha_hash = EXCLUDED.senha_hash,
                    codigo_hash = EXCLUDED.codigo_hash,
                    tentativas = 0,
                    expira_em = EXCLUDED.expira_em
                """,
                (email, nome, senha_hash, codigo_hash, expira_em),
            )
        else:
            cur.execute(
                """
                INSERT OR REPLACE INTO pending_registrations
                (email, nome, senha_hash, codigo_hash, tentativas, expira_em, criado_em)
                VALUES (?, ?, ?, ?, 0, ?, ?)
                """,
                (email, nome, senha_hash, codigo_hash, expira_em.isoformat(), _now_utc().isoformat()),
            )
        conn.commit()

        resp = {"ok": True, "mensagem": "Código de verificação enviado para o seu e-mail."}
        if erro_ou_dev:
            resp["codigo_dev"] = erro_ou_dev
        return jsonify(resp), 200
    finally:
        conn.close()


@auth_verificacao_bp.post("/api/auth/registro/reenviar-codigo")
def reenviar_codigo():
    data = request.get_json(silent=True) or {}
    ok_email, email_ou_erro = validar_email_servidor(str(data.get("email") or ""))
    if not ok_email:
        return jsonify({"erro": email_ou_erro}), 400

    email = email_ou_erro
    kind, conn = _get_db_connection()
    ph = "%s" if kind == "postgres" else "?"
    try:
        cur = conn.cursor()
        cur.execute(f"SELECT nome FROM pending_registrations WHERE email = {ph}", (email,))
        row = cur.fetchone()
        if not row:
            return jsonify({"erro": "Nenhum cadastro pendente encontrado para este e-mail."}), 404

        nome = row["nome"] if isinstance(row, sqlite3.Row) else row[0]
        codigo = f"{secrets.randbelow(900000) + 100000}"
        codigo_hash = _hash_codigo(email, codigo)
        expira_em = _now_utc() + timedelta(minutes=10)

        enviado, erro_ou_dev = enviar_email_otp(email, nome, codigo)
        if not enviado:
            return jsonify({"erro": erro_ou_dev}), 503

        exp_val = expira_em if kind == "postgres" else expira_em.isoformat()
        cur.execute(
            f"UPDATE pending_registrations SET codigo_hash = {ph}, tentativas = 0, expira_em = {ph} WHERE email = {ph}",
            (codigo_hash, exp_val, email),
        )
        conn.commit()
        resp = {"ok": True}
        if erro_ou_dev:
            resp["codigo_dev"] = erro_ou_dev
        return jsonify(resp), 200
    finally:
        conn.close()


@auth_verificacao_bp.post("/api/auth/registro/confirmar-codigo")
def confirmar_codigo():
    data = request.get_json(silent=True) or {}
    ok_email, email_ou_erro = validar_email_servidor(str(data.get("email") or ""))
    codigo = re.sub(r"\D", "", str(data.get("codigo") or ""))

    if not ok_email:
        return jsonify({"erro": email_ou_erro}), 400
    if len(codigo) != 6:
        return jsonify({"erro": "Informe o código de 6 dígitos."}), 400

    email = email_ou_erro
    kind, conn = _get_db_connection()
    ph = "%s" if kind == "postgres" else "?"
    try:
        cur = conn.cursor()
        cur.execute(
            f"SELECT nome, senha_hash, codigo_hash, tentativas, expira_em FROM pending_registrations WHERE email = {ph}",
            (email,),
        )
        row = cur.fetchone()
        if not row:
            return jsonify({"erro": "Código expirado ou cadastro não encontrado. Solicite um novo código."}), 404

        if isinstance(row, sqlite3.Row):
            nome, senha_hash, codigo_hash, tentativas, expira_em = (
                row["nome"], row["senha_hash"], row["codigo_hash"], row["tentativas"], row["expira_em"]
            )
        else:
            nome, senha_hash, codigo_hash, tentativas, expira_em = row

        if isinstance(expira_em, str):
            expira_dt = datetime.fromisoformat(expira_em)
        else:
            expira_dt = expira_em
        if expira_dt.tzinfo is None:
            expira_dt = expira_dt.replace(tzinfo=timezone.utc)

        if _now_utc() > expira_dt:
            cur.execute(f"DELETE FROM pending_registrations WHERE email = {ph}", (email,))
            conn.commit()
            return jsonify({"erro": "Este código expirou. Clique em Reenviar código."}), 410

        if int(tentativas or 0) >= 5:
            return jsonify({"erro": "Muitas tentativas incorretas. Clique em Reenviar código."}), 429

        if not secrets.compare_digest(_hash_codigo(email, codigo), codigo_hash):
            cur.execute(
                f"UPDATE pending_registrations SET tentativas = tentativas + 1 WHERE email = {ph}",
                (email,),
            )
            conn.commit()
            return jsonify({"erro": "Código incorreto. Confira o número enviado no seu e-mail."}), 400

        verificado_val = True if kind == "postgres" else 1
        cur.execute(
            f"INSERT INTO usuarios (nome, email, senha_hash, email_verificado) VALUES ({ph}, {ph}, {ph}, {ph})",
            (nome, email, senha_hash, verificado_val),
        )
        cur.execute(f"DELETE FROM pending_registrations WHERE email = {ph}", (email,))
        conn.commit()

        # Retorna apenas confirmação (sem token), obrigando o usuário a fazer login manualmente
        return jsonify({
            "ok": True,
            "mensagem": "Conta criada e e-mail verificado com sucesso! Faça login para entrar.",
        }), 201
    finally:
        conn.close()
