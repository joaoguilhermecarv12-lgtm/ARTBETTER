# ARTBETTER

Streaming pessoal de animes e desenhos em PT-BR.

- Frontend (raiz): HTML, CSS e JS puro. Deploy na Vercel, sem build.
- `backend/`: Flask. Deploy no Render com Root Directory `backend` e start `gunicorn app:app`.

Variáveis do backend: `TMDB_KEY`, `ADDON_URL`, `DATABASE_URL` (opcional), `SECRET_KEY`, `GOOGLE_CLIENT_ID`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_VERIFY_SERVICE_SID`.
Antes do deploy, troque `API_URL` em `app.js` e `login.js` pela URL do Render e `GOOGLE_CLIENT_ID` em `login.js`.


Cadastro por telefone: configure TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN e TWILIO_VERIFY_SERVICE_SID nas variáveis de ambiente do backend no Render. Crie um Verify Service no console do Twilio. O número deve incluir o código do país, por exemplo +5511999999999.


Fontes do player no Render: configure PLAYER1_ADDON_URL, PLAYER2_ADDON_URL e CONSUMET_API_URL conforme os serviços usados. ADDON_URL continua aceito como alias legado do Player 1. Para TMDB, configure TMDB_READ_TOKEN ou TMDB_KEY; nenhum token deve ser colocado no código. As avaliações são sincronizadas pelo backend; lista e progresso mantêm o suporte local e PostgreSQL.
