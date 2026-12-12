# ARTBETTER · 3 Players (1 Legendado, 2 e 3 PT-BR Dublado)

## Raiz (Deploy na Vercel)
- `index.html`, `app.js`, `style.css`
- `login.html`, `login.js`, `login.css`
- `vercel.json`

## Pasta `backend/` (Deploy no Render)
- `app.py`: rota `/api/assistir` retornando os 3 players (Player 1 Legendado, Player 2 PT-BR Dublado e Player 3 PT-BR Dublado) com proxy HTTPS assinado
- `player_sources.py`: busca streams em `PLAYER1_ADDON_URL`, `PLAYER2_ADDON_URL` e `PLAYER3_ADDON_URL`, sanitiza URLs e verifica `PLAYER_HEALTH_URL`
- `playback.py`: proxy HTTPS assinado (`/api/proxy-sign` e `/api/proxy-stream`) com proteção SSRF e reescrita `.m3u8`
- `email_verification.py`: verificação de e-mail e código OTP
- `requirements.txt`: dependências completas
- `Procfile`: `web: gunicorn app:app`
- `.env.example`: variáveis de ambiente
