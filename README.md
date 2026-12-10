# ARTBETTER

Streaming pessoal de animes e desenhos em PT-BR.

- Frontend (raiz): HTML, CSS e JS puro. Deploy na Vercel, sem build.
- `backend/`: Flask. Deploy no Render com Root Directory `backend` e start `gunicorn app:app`.

Variáveis do backend: `TMDB_KEY`, `ADDON_URL`, `DATABASE_URL` (opcional), `SECRET_KEY`, `GOOGLE_CLIENT_ID`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_VERIFY_SERVICE_SID`.
Antes do deploy, troque `API_URL` em `app.js` e `login.js` pela URL do Render e `GOOGLE_CLIENT_ID` em `login.js`.


Cadastro por telefone: configure TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN e TWILIO_VERIFY_SERVICE_SID nas variáveis de ambiente do backend no Render. Crie um Verify Service no console do Twilio. O número deve incluir o código do país, por exemplo +5511999999999.
