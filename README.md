# ARTBETTER

Streaming pessoal de animes e desenhos em PT-BR.

- Frontend (raiz): HTML, CSS e JS puro. Deploy na Vercel, sem build.
- `backend/`: Flask. Deploy no Render com Root Directory `backend` e start `gunicorn app:app`.

Variáveis do backend: `TMDB_KEY`, `ADDON_URL`, `DATABASE_URL` (opcional), `SECRET_KEY`, `GOOGLE_CLIENT_ID`.
Antes do deploy, troque `API_URL` em `app.js` e `login.js` pela URL do Render e `GOOGLE_CLIENT_ID` em `login.js`.
