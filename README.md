# ARTBETTER · 3 Players com Diagnóstico e Fallback de IMDb (v4)

## Raiz (Deploy na Vercel)
- `app.js`: timeout alargado com retry automático e mensagem diagnóstica quando não há streams ou quando falta IMDb ID no TMDB
- `index.html`, `login.html`, `login.js`, `style.css`, `login.css`, `vercel.json`

## Pasta `backend/` (Deploy no Render)
- `player_sources.py`: resolve `imdb_id` via `/external_ids` e fallback para detalhes TMDB, consulta addons configurados (`PLAYER1_ADDON_URL`, `PLAYER2_ADDON_URL`, `PLAYER3_ADDON_URL`) com suporte a temporadas/episódios (`S:E` e `0S:0E`) e retorna diagnóstico
- `app.py`, `playback.py`, `email_verification.py`, `requirements.txt`, `Procfile`, `.env.example`
