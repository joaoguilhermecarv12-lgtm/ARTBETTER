# ARTBETTER · Backend Flask

## Estrutura da pasta `backend/`
- `app.py`: API principal (autenticação, catálogo TMDB, detalhes, streams, lista, progresso e avaliações)
- `email_verification.py`: validação de Gmail/e-mail e envio/verificação de código OTP de 6 dígitos
- `requirements.txt`: dependências Python para o Render
- `Procfile`: comando de inicialização (`web: gunicorn app:app`)
- `.env.example`: modelo das variáveis de ambiente

## Configuração no Render
- **Root Directory:** `backend`
- **Build Command:** `pip install -r requirements.txt`
- **Start Command:** `gunicorn app:app`
