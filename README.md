# ARTBETTER

Streaming pessoal de animes e desenhos em PT-BR.

- Frontend (raiz): HTML, CSS e JS puro. Deploy na Vercel, sem build.
- `backend/`: Flask. Deploy no Render com Root Directory `backend` e start `gunicorn app:app`.

Variáveis do backend: `TMDB_KEY`, `ADDON_URL`, `DATABASE_URL` (opcional), `SECRET_KEY`, `GOOGLE_CLIENT_ID`.
Antes do deploy, troque `API_URL` em `app.js` e `login.js` pela URL do Render e `GOOGLE_CLIENT_ID` em `login.js`.



Fontes do player no Render: configure PLAYER1_ADDON_URL, PLAYER2_ADDON_URL e CONSUMET_API_URL conforme os serviços usados. ADDON_URL continua aceito como alias legado do Player 1. Para TMDB, configure TMDB_READ_TOKEN ou TMDB_KEY; nenhum token deve ser colocado no código. As avaliações são sincronizadas pelo backend; lista e progresso mantêm o suporte local e PostgreSQL.


Cadastro por telefone: informe nome, telefone em formato internacional e senha. O acesso não solicita nem envia código SMS.
