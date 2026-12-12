# ARTBETTER · Somente Player 1 (FrostStream + Health Check)

## Raiz (Deploy na Vercel)
- `index.html`, `app.js`, `style.css`
- `login.html`, `login.js`, `login.css`
- `vercel.json`

## Pasta `backend/` (Deploy no Render)
- `app.py`: rota `/api/assistir` usando exclusivamente o Player 1 (`PLAYER1_ADDON_URL`) e proxy HTTPS assinado
- `player_sources.py`: consulta streams no addon configurado em `PLAYER1_ADDON_URL` (`https://froststream.cc/manifest.json`) e checa `PLAYER1_HEALTH_URL` (`https://uptime.ibbylabs.dev/v1/health/stremio-service-cinemeta`)
- `playback.py`: proxy HTTPS assinado (`/api/proxy-sign` e `/api/proxy-stream`) com proteção SSRF e reescrita `.m3u8`
- `email_verification.py`: verificação de e-mail e código OTP
- `requirements.txt`: dependências completas
- `Procfile`: `web: gunicorn app:app`
- `.env.example`: variáveis de ambiente
