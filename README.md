# ARTBETTER · Estrutura Completa (Frontend + Backend)

## Raiz (Deploy na Vercel)
- `index.html`, `app.js`, `style.css`: catálogo, busca instantânea, perfil/sessões e player com 3 abas
- `login.html`, `login.js`, `login.css`: autenticação por e-mail/OTP, telefone e Google OAuth
- `vercel.json`: rotas limpas (`/login` e `/`)

## Pasta `backend/` (Deploy no Render)
- `app.py`: API principal (autenticação, sessões, perfil, catálogo TMDB, detalhes, streams, lista, progresso e avaliações)
- `email_verification.py`: validação de Gmail/e-mail e envio/verificação de código OTP de 6 dígitos
- `playback.py`: proxy HTTPS assinado (`/api/proxy-sign` e `/api/proxy-stream`) com proteção SSRF e reescrita `.m3u8`
- `player_sources.py`: agregador paralelo dos addons Stremio (`PLAYER1_ADDON_URL`, `PLAYER2_ADDON_URL`, `PLAYER3_ADDON_URL`)
- `requirements.txt`: dependências Python (`Flask`, `flask-cors`, `gunicorn`, `psycopg`, `dnspython`, `Werkzeug`, `requests`, `itsdangerous`)
- `Procfile`: comando de inicialização (`web: gunicorn app:app`)
- `.env.example`: modelo das variáveis de ambiente

### Configuração no Render
- **Root Directory:** `backend`
- **Build Command:** `pip install -r requirements.txt`
- **Start Command:** `gunicorn app:app`
