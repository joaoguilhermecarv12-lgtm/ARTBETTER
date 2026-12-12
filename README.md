# ARTBETTER · 3 Players com Tolerância ao Spin-Up do Render

## Raiz (Deploy na Vercel)
- `app.js`: timeout alargado (`55000ms` + segunda tentativa de `45000ms`) na consulta a `/api/assistir` para suportar o arranque da instância gratuita do Render sem cortar prematuramente, mantendo os 3 players (`Player 1 · Legendado`, `Player 2 · PT-BR Dublado` e `Player 3 · PT-BR Dublado`) e sem fallbacks antigos
- `index.html`, `login.html`, `login.js`, `style.css`, `login.css`, `vercel.json`

## Pasta `backend/` (Deploy no Render)
- `app.py`, `player_sources.py`, `playback.py`, `email_verification.py`, `requirements.txt`, `Procfile`, `.env.example`
