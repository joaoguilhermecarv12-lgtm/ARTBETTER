# ARTBETTER · 3 Players Limpos (Frontend Vercel + Backend Render)

## Raiz (Deploy na Vercel)
- `index.html`: abas atualizadas para `Player 1 · Legendado`, `Player 2 · PT-BR Dublado` e `Player 3 · PT-BR Dublado`
- `app.js`: removido `buildFallbackEmbeds` (`SuperFlix BR`, `Embedder PT-BR`, `SmashyStream PT-BR`, `VidSrc`, `VidLink`, `VidJoy`, `AutoEmbed`, `MoviesAPI`); carrega exclusivamente os streams retornados por `/api/assistir`
- `login.html`, `login.js`, `style.css`, `login.css`, `vercel.json`

## Pasta `backend/` (Deploy no Render)
- `app.py`: rota `/api/assistir` retornando os 3 players com proxy HTTPS assinado
- `player_sources.py`: busca streams em `PLAYER1_ADDON_URL` (Legendado), `PLAYER2_ADDON_URL` (PT-BR Dublado) e `PLAYER3_ADDON_URL` (PT-BR Dublado)
- `playback.py`, `email_verification.py`, `requirements.txt`, `Procfile`, `.env.example`
