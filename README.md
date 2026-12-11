# ARTBETTER

Streaming pessoal de animes e desenhos em PT-BR.

- Frontend (raiz): HTML, CSS e JS puro. Deploy na Vercel, sem build.
- `backend/`: Flask. Deploy no Render com Root Directory `backend` e start `gunicorn app:app`.

Variáveis do backend:
- `TMDB_KEY` ou `TMDB_READ_TOKEN`
- `ADDON_URL`, `PLAYER1_ADDON_URL`, `PLAYER2_ADDON_URL`, `CONSUMET_API_URL`
- `DATABASE_URL` (PostgreSQL Neon)
- `SECRET_KEY`
- `GOOGLE_CLIENT_ID`
- Validação real de Gmail/e-mail por código de 6 dígitos (OTP):
  - `BREVO_API_KEY` + `EMAIL_FROM` (recomendado no plano gratuito do Render, pois envia via HTTPS porta 443)
  - ou `RESEND_API_KEY` + `EMAIL_FROM`
  - ou `SMTP_USER` + `SMTP_PASS` (Senha de App do Gmail)

Como ativar a verificação de Gmail no `backend/app.py`:
```python
from email_verification import auth_verificacao_bp, init_verificacao_db

init_verificacao_db()
app.register_blueprint(auth_verificacao_bp)
```
