# ARTBETTER

Streaming pessoal de animes e desenhos em PT-BR.

- Frontend (raiz): HTML, CSS e JS puro. Deploy na Vercel, sem build.
- `backend/`: Flask. Deploy no Render com Root Directory `backend` e start `gunicorn app:app`.

Variáveis do backend:
- `TMDB_READ_TOKEN` (obrigatória para catálogo, busca e detalhes; configure em Environment no serviço do Render, nunca no frontend) ou `TMDB_KEY`
- `CONSUMET_API_URL` (opcional)
- `DATABASE_URL` (PostgreSQL Neon)
- `GOOGLE_CLIENT_ID`
- `SECRET_KEY` (obrigatória para assinar sessões e códigos OTP)
- `PLAYER1_ADDON_URL`, `PLAYER2_ADDON_URL`, `PLAYER3_ADDON_URL`: manifests de addons Stremio, cada um alimenta o Player de mesmo número. Nenhum link de terceiros fica no código.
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

## Player: servidores, proxy HTTPS e idioma

- `backend/player_sources.py` lê só `PLAYER1/2/3_ADDON_URL`, descarta o que não começa com `http://` ou `https://` (e P2P) e agrupa em Player 1, 2 e 3. Na rota `/api/assistir` do `backend/app.py`, chame `streams_para_episodio(...)` (exemplo no topo do módulo).
- `backend/playback.py` (opcional) adiciona `/api/proxy-sign` e `/api/proxy-stream` com URLs assinadas (HMAC com `SECRET_KEY`) para tocar `http://` em HTTPS. Registre com `app.register_blueprint(playback_bp)`.
- Os addons vêm primeiro (PT-BR/Dublado na frente). Quando o addon de um player não retorna links para o título, o `app.js` usa embeds de fallback nesse player. O loader do player some ao carregar a fonte ou, no máximo, em 4,5 s.

## Cadastro sem provedor de e-mail

Defina `ALLOW_DEV_OTP=true` no Render para o backend devolver `codigo_dev`, que a tela de login exibe. Sem provedor configurado (Brevo, Resend ou SMTP), isso deve ficar ativo por padrão no `backend/email_verification.py`.

## Perfil

A edição de nome e foto usa a sessão autenticada em `/api/auth/perfil`. O e-mail fica somente para leitura. As fotos são validadas e reduzidas no navegador para até 300 KB antes de serem armazenadas na coluna `avatar` já existente. Não é necessário adicionar um serviço de arquivos ao projeto.

As sessões autenticadas são registradas em `auth_sessions` com hash do token, tipo de navegador/aparelho e horários de criação/último acesso. O perfil lista as sessões e permite encerrar as outras. Minha Lista e progresso exigem autenticação e são separados pelo ID da conta; requisições sem sessão recebem HTTP 401, em vez de usar uma chave global compartilhada.
