# ARTBETTER

Streaming pessoal de animes e desenhos em PT-BR.

- Frontend (raiz): HTML, CSS e JS puro. Deploy na Vercel, sem build.
- `backend/`: Flask. Deploy no Render com Root Directory `backend` e start `gunicorn app:app`.

Variáveis do backend:
- `TMDB_READ_TOKEN` (obrigatória para catálogo, busca e detalhes; configure em Environment no serviço do Render, nunca no frontend) ou `TMDB_KEY`
- `ADDON_URL`, `PLAYER1_ADDON_URL`, `PLAYER2_ADDON_URL`, `CONSUMET_API_URL`
- `DATABASE_URL` (PostgreSQL Neon)
- `GOOGLE_CLIENT_ID`
- `SECRET_KEY` (obrigatória para assinar sessões e códigos OTP)
- `PLAYER1_ADDON_URL=https://archive-addon.onrender.com/manifest.json` (conteúdo livre/domínio público do Internet Archive)
- `PLAYER2_ADDON_URL=https://watchhub.strem.io/manifest.json` (localiza provedores oficiais; pode exigir assinatura)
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

- `backend/playback.py` (novo) adiciona `/api/fontes/...`, `/api/proxy-sign` e `/api/proxy-stream`. Para ativar, em `backend/app.py`:
  ```python
  from playback import playback_bp
  app.register_blueprint(playback_bp)
  ```
- Fontes: `PLAYER1_ADDON_URL` usa o addon do Internet Archive para títulos livres/domínio público; `PLAYER2_ADDON_URL` usa o WatchHub para localizar serviços oficiais. O idioma varia por título e provedor; essas fontes não garantem áudio PT-BR.
- O proxy só aceita URLs assinadas pelo backend (HMAC com `SECRET_KEY`) e bloqueia IPs privados. `/api/proxy-sign` exige o token de login; `PROXY_SIGN_REQUIRE_AUTH=0` desativa essa exigência (não recomendado).
- Os embeds rodam em `<iframe sandbox>` sem pop-ups. Se um servidor falhar ou não responder em 15 s, o app passa sozinho ao próximo.

## Cadastro sem provedor de e-mail

Defina `ALLOW_DEV_OTP=true` no Render para o backend devolver `codigo_dev`, que a tela de login exibe. Sem provedor configurado (Brevo, Resend ou SMTP), isso deve ficar ativo por padrão no `backend/email_verification.py`.

## Perfil

A edição de nome e foto usa a sessão autenticada em `/api/auth/perfil`. O e-mail fica somente para leitura. As fotos são validadas e reduzidas no navegador para até 300 KB antes de serem armazenadas na coluna `avatar` já existente. Não é necessário adicionar um serviço de arquivos ao projeto.

As sessões autenticadas são registradas em `auth_sessions` com hash do token, tipo de navegador/aparelho e horários de criação/último acesso. O perfil lista as sessões e permite encerrar as outras. Minha Lista e progresso exigem autenticação e são separados pelo ID da conta; requisições sem sessão recebem HTTP 401, em vez de usar uma chave global compartilhada.
