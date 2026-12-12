(() => {
  const CANDIDATE_APIS = [
    localStorage.getItem("artbetter_api_url"),
    "https://artbetter-backend.onrender.com",
    "https://artbetter.onrender.com",
    window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1"
      ? "http://localhost:5000"
      : null,
  ].filter(Boolean);

  const TMDB_READ_TOKEN =
    "eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiIwNmE0MWI4ZWRmY2NiNmU4MjVjOWYxZTUxZTI2ZjU5YSIsIm5iZiI6MTc5NjY5NzM0My44LCJzdWIiOiI2YjE3NmNmZjUwODcxNTY5NWMzYmYwODYiLCJzY29wZXMiOlsiYXBpX3JlYWQiXSwidmVyc2lvbiI6MX0.FdEoLMxRu8tnAt_0iBv3Leh1H6aqdngsXVB-p1DKR6o";
  const TMDB_IMG_W500 = "https://image.tmdb.org/t/p/w500";
  const TMDB_IMG_ORIG = "https://image.tmdb.org/t/p/original";

  let activeApiBase = CANDIDATE_APIS[0];
  let hlsInstance = null;

  function getAuthHeaders() {
    const token = localStorage.getItem("artbetter_token");
    const headers = { "Content-Type": "application/json" };
    if (token) headers["Authorization"] = `Bearer ${token}`;
    return headers;
  }

  async function resolveApiBase() {
    for (const base of CANDIDATE_APIS) {
      try {
        const clean = base.replace(/\/$/, "");
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 5000);
        const res = await fetch(`${clean}/ping`, { signal: ctrl.signal });
        clearTimeout(t);
        if (res.ok) {
          activeApiBase = clean;
          localStorage.setItem("artbetter_api_url", clean);
          return clean;
        }
      } catch (_) {}
    }
    return activeApiBase;
  }

  async function apiFetch(path, options = {}) {
    const clean = activeApiBase.replace(/\/$/, "");
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 9000);
    try {
      const res = await fetch(`${clean}${path}`, { ...options, signal: ctrl.signal });
      clearTimeout(timer);
      return res;
    } catch (err) {
      clearTimeout(timer);
      throw err;
    }
  }

  async function tmdbDirect(path, params = {}) {
    const url = new URL(`https://api.themoviedb.org/3${path}`);
    url.searchParams.set("language", "pt-BR");
    Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, String(v)));
    const res = await fetch(url.toString(), {
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${TMDB_READ_TOKEN}`,
      },
    });
    return res.json();
  }

  function mapTmdbItem(item, forcedCat = null) {
    const mediaType = item.media_type || (item.title && !item.name ? "movie" : "tv");
    const titulo = item.title || item.name || item.original_title || item.original_name || "Sem título";
    const dateStr = item.release_date || item.first_air_date || "";
    return {
      tmdb_id: String(item.id),
      id: String(item.id),
      media_type: mediaType,
      titulo,
      sinopse: item.overview || "Sinopse indisponível em português.",
      nota: Math.round((Number(item.vote_average) || 0) * 10) / 10,
      ano: dateStr.slice(0, 4),
      capa: item.poster_path ? `${TMDB_IMG_W500}${item.poster_path}` : "",
      banner: item.backdrop_path ? `${TMDB_IMG_ORIG}${item.backdrop_path}` : "",
      categoria: forcedCat || (item.original_language === "ja" ? "Anime" : "Desenho"),
      formato: mediaType === "movie" ? "Filme" : "Série",
    };
  }

  // Tema claro / escuro
  const savedTheme = localStorage.getItem("artbetter_theme") || "dark";
  document.documentElement.setAttribute("data-theme", savedTheme);
  document.getElementById("themeToggleBtn")?.addEventListener("click", () => {
    const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem("artbetter_theme", next);
  });

  // Usuário logado
  function renderUserHeader() {
    const userArea = document.getElementById("userArea");
    try {
      const raw = localStorage.getItem("artbetter_usuario");
      if (!raw) return;
      const u = JSON.parse(raw);
      const initial = (u.nome || u.email || "U").charAt(0).toUpperCase();
      userArea.innerHTML = `
        <div class="user-chip">
          <span class="user-avatar-dot">${initial}</span>
          <span>${u.nome || "Conta"}</span>
          <button type="button" id="logoutBtn" class="logout-mini-btn" title="Sair">Sair</button>
        </div>
      `;
      document.getElementById("logoutBtn")?.addEventListener("click", () => {
        localStorage.removeItem("artbetter_token");
        localStorage.removeItem("artbetter_usuario");
        window.location.reload();
      });
    } catch (_) {}
  }

  // Estado global
  let currentFeatured = null;
  let currentDetail = null;
  let currentSeason = 1;
  let currentEpisode = 1;
  let playerStreamsByGroup = { 1: [], 2: [], 3: [] };
  let activePlayerGroup = 1;
  let activeServerIdx = 0;

  function getLocalList() {
    try {
      return JSON.parse(localStorage.getItem("artbetter_lista") || "[]");
    } catch (_) {
      return [];
    }
  }

  function setLocalList(items) {
    localStorage.setItem("artbetter_lista", JSON.stringify(items));
  }

  function getLocalProgress() {
    try {
      return JSON.parse(localStorage.getItem("artbetter_progresso") || "[]");
    } catch (_) {
      return [];
    }
  }

  function setLocalProgress(items) {
    localStorage.setItem("artbetter_progresso", JSON.stringify(items));
  }

  function createMediaCard(item, extraBadge = "") {
    const card = document.createElement("article");
    card.className = "media-card";
    const poster =
      item.capa ||
      "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='300' height='450'><rect width='100%' height='100%' fill='%23161a26'/><text x='50%' y='50%' fill='%239ca3af' font-family='sans-serif' font-size='16' text-anchor='middle'>ARTBETTER</text></svg>";
    card.innerHTML = `
      ${extraBadge ? `<span class="card-badge-ep">${extraBadge}</span>` : ""}
      <img class="media-card-poster" src="${poster}" alt="${item.titulo}" loading="lazy" />
      <div class="media-card-body">
        <div class="media-card-title">${item.titulo}</div>
        <div class="media-card-sub">
          <span>${item.ano || item.formato || ""}</span>
          <span>&#9733; ${item.nota || "8.0"}</span>
        </div>
      </div>
    `;
    card.addEventListener("click", () => openDetails(item));
    return card;
  }

  function renderCards(container, items, isProgress = false) {
    container.innerHTML = "";
    if (!items || !items.length) {
      container.innerHTML = `<p style="color:var(--text-muted);font-size:0.9rem;">Nenhum título encontrado.</p>`;
      return;
    }
    items.forEach((item) => {
      const badge =
        isProgress && item.media_type !== "movie"
          ? `T${item.temporada || 1}:E${String(item.episodio || 1).padStart(2, "0")}`
          : "";
      container.appendChild(createMediaCard(item, badge));
    });
  }

  function setHero(item) {
    if (!item) return;
    currentFeatured = item;
    document.getElementById("heroTitle").textContent = item.titulo;
    document.getElementById("heroOverview").textContent = item.sinopse;
    document.getElementById("heroBadge").textContent = `${item.categoria || "DESTAQUE"} · ${item.formato || "Série"}`;
    document.getElementById("heroMeta").textContent = `${item.ano || ""} · ★ ${item.nota || "8.5"}`;
    if (item.banner || item.capa) {
      document.getElementById("heroBackdrop").style.backgroundImage = `url('${item.banner || item.capa}')`;
    }
  }

  document.getElementById("heroWatchBtn").addEventListener("click", () => {
    if (currentFeatured) openPlayer(currentFeatured, 1, 1);
  });

  document.getElementById("heroListBtn").addEventListener("click", () => {
    if (currentFeatured) toggleFavorite(currentFeatured);
  });

  async function fetchCatalog(params = {}) {
    const qs = new URLSearchParams(params).toString();
    try {
      const res = await apiFetch(`/api/catalogo${qs ? `?${qs}` : ""}`);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data) && data.length) return data;
      }
    } catch (_) {}

    // Fallback rápido direto do TMDB enquanto o Render acorda
    if (params.q) {
      const d = await tmdbDirect("/search/multi", { query: params.q, page: 1 });
      return (d.results || [])
        .filter((x) => (x.media_type === "tv" || x.media_type === "movie") && (x.genre_ids || []).includes(16))
        .map((x) => mapTmdbItem(x));
    }
    if (params.curadoria === "semana") {
      const d = await tmdbDirect("/trending/all/week", { page: 1 });
      return (d.results || [])
        .filter((x) => (x.media_type === "tv" || x.media_type === "movie") && (x.genre_ids || []).includes(16))
        .map((x) => mapTmdbItem(x));
    }
    const langParams =
      params.categoria === "anime"
        ? { with_original_language: "ja" }
        : params.categoria === "desenho"
        ? { without_original_language: "ja" }
        : {};
    const tv = await tmdbDirect("/discover/tv", { with_genres: 16, sort_by: "popularity.desc", ...langParams });
    return (tv.results || []).map((x) =>
      mapTmdbItem({ ...x, media_type: "tv" }, params.categoria === "anime" ? "Anime" : "Desenho")
    );
  }

  async function loadContinueWatching() {
    let items = getLocalProgress();
    try {
      const res = await apiFetch("/api/progresso", { headers: getAuthHeaders() });
      if (res.ok) {
        const remote = await res.json();
        if (Array.isArray(remote) && remote.length) {
          items = remote;
          setLocalProgress(remote);
        }
      }
    } catch (_) {}

    const section = document.getElementById("continueSection");
    if (items.length) {
      section.classList.remove("hidden");
      renderCards(document.getElementById("continueRow"), items, true);
    } else {
      section.classList.add("hidden");
    }
  }

  async function toggleFavorite(item) {
    const list = getLocalList();
    const existsIdx = list.findIndex((x) => x.tmdb_id === item.tmdb_id && x.media_type === item.media_type);
    const btn = document.getElementById("modalFavBtn");

    if (existsIdx >= 0) {
      list.splice(existsIdx, 1);
      setLocalList(list);
      if (btn) btn.textContent = "+ Minha Lista";
      apiFetch(`/api/lista/${item.tmdb_id}?media_type=${item.media_type}`, {
        method: "DELETE",
        headers: getAuthHeaders(),
      }).catch(() => {});
    } else {
      list.unshift(item);
      setLocalList(list);
      if (btn) btn.textContent = "✓ Na Minha Lista";
      apiFetch("/api/lista", {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify(item),
      }).catch(() => {});
    }
  }

  // DETALHES & EPISÓDIOS
  async function openDetails(item) {
    const modal = document.getElementById("detailsModal");
    modal.classList.remove("hidden");

    currentDetail = { ...item };
    currentSeason = item.temporada || 1;
    currentEpisode = item.episodio || 1;

    document.getElementById("modalTitle").textContent = item.titulo;
    document.getElementById("modalSynopsis").textContent = item.sinopse || "";
    document.getElementById("modalBackdrop").src = item.banner || item.capa || "";
    document.getElementById("modalPoster").src = item.capa || item.banner || "";
    document.getElementById("modalTags").textContent = `${item.categoria || "Animação"} · ${item.ano || ""} · ★ ${item.nota || "8.0"}`;

    const inList = getLocalList().some((x) => x.tmdb_id === item.tmdb_id);
    document.getElementById("modalFavBtn").textContent = inList ? "✓ Na Minha Lista" : "+ Minha Lista";

    const epBox = document.getElementById("episodesContainer");
    epBox.classList.add("hidden");

    try {
      let detailData = null;
      try {
        const res = await apiFetch(`/api/detalhes/${item.media_type}/${item.tmdb_id}`);
        if (res.ok) detailData = await res.json();
      } catch (_) {}

      if (!detailData) {
        const raw = await tmdbDirect(`/${item.media_type}/${item.tmdb_id}`);
        const ext = await tmdbDirect(`/${item.media_type}/${item.tmdb_id}/external_ids`).catch(() => ({}));
        detailData = {
          ...mapTmdbItem({ ...raw, media_type: item.media_type }),
          imdb_id: ext.imdb_id || raw.imdb_id || "",
          temporadas: (raw.seasons || [])
            .filter((s) => s.season_number > 0 && s.episode_count > 0)
            .map((s) => ({
              numero: s.season_number,
              nome: s.name || `Temporada ${s.season_number}`,
              episodios: s.episode_count,
            })),
        };
      }

      currentDetail = { ...currentDetail, ...detailData };
      document.getElementById("modalSynopsis").textContent = currentDetail.sinopse;

      if (currentDetail.media_type !== "movie" && currentDetail.temporadas?.length) {
        epBox.classList.remove("hidden");
        const sel = document.getElementById("seasonSelect");
        sel.innerHTML = "";
        currentDetail.temporadas.forEach((s) => {
          const opt = document.createElement("option");
          opt.value = String(s.numero);
          opt.textContent = `${s.nome} (${s.episodios} eps)`;
          sel.appendChild(opt);
        });
        sel.value = String(currentSeason);
        renderEpisodesGrid(currentDetail.temporadas[0]);
        sel.onchange = () => {
          currentSeason = Number(sel.value) || 1;
          const found = currentDetail.temporadas.find((x) => x.numero === currentSeason);
          renderEpisodesGrid(found);
        };
      }
    } catch (_) {}

    loadReviews(item.tmdb_id);
  }

  function renderEpisodesGrid(seasonObj) {
    const grid = document.getElementById("episodesGrid");
    grid.innerHTML = "";
    const total = Math.min(seasonObj?.episodios || 24, 150);
    for (let ep = 1; ep <= total; ep++) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `ep-pill-btn${ep === currentEpisode ? " active" : ""}`;
      btn.textContent = `Ep. ${String(ep).padStart(2, "0")}`;
      btn.addEventListener("click", () => {
        currentEpisode = ep;
        openPlayer(currentDetail, currentSeason, ep);
      });
      grid.appendChild(btn);
    }
  }

  document.getElementById("modalPlayBtn").addEventListener("click", () => {
    if (currentDetail) openPlayer(currentDetail, currentSeason, currentEpisode);
  });

  document.getElementById("modalFavBtn").addEventListener("click", () => {
    if (currentDetail) toggleFavorite(currentDetail);
  });

  document.getElementById("closeDetailsBtn").addEventListener("click", () => {
    document.getElementById("detailsModal").classList.add("hidden");
  });

  // AVALIAÇÕES
  async function loadReviews(tmdbId) {
    const box = document.getElementById("reviewsList");
    box.innerHTML = "";
    try {
      const res = await apiFetch(`/api/avaliacoes/${tmdbId}`);
      if (!res.ok) return;
      const list = await res.json();
      if (!list.length) {
        box.innerHTML = `<p style="color:var(--text-muted);font-size:0.84rem;">Nenhuma avaliação ainda. Seja o primeiro!</p>`;
        return;
      }
      list.forEach((av) => {
        const div = document.createElement("div");
        div.className = "review-item";
        div.innerHTML = `
          <div class="review-item-head">
            <span>${av.autor} · ${"★".repeat(av.nota)}</span>
            <span style="color:var(--text-muted);font-weight:400;">${(av.data || "").slice(0, 10)}</span>
          </div>
          <p style="font-size:0.86rem;color:var(--text-muted);">${av.texto || ""}</p>
        `;
        box.appendChild(div);
      });
    } catch (_) {}
  }

  document.getElementById("reviewForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!currentDetail) return;
    const nota = Number(document.getElementById("reviewRating").value);
    const texto = document.getElementById("reviewText").value.trim();
    let autor = "Visitante";
    try {
      const u = JSON.parse(localStorage.getItem("artbetter_usuario") || "null");
      if (u?.nome) autor = u.nome;
    } catch (_) {}

    await apiFetch("/api/avaliacoes", {
      method: "POST",
      headers: getAuthHeaders(),
      body: JSON.stringify({
        id: `av_${Date.now()}`,
        tmdb_id: currentDetail.tmdb_id,
        autor,
        nota,
        texto,
      }),
    }).catch(() => {});
    document.getElementById("reviewText").value = "";
    loadReviews(currentDetail.tmdb_id);
  });

  // -------------------------------------------------------------------------
  // PLAYER DE VÍDEO (3 PLAYERS EM HTTPS · SEM SANDBOX · SEM EMBED.SU · SEM P2P)
  // -------------------------------------------------------------------------
  function buildDefaultThreePlayers(item, temporada, episodio) {
    const tid = encodeURIComponent(item.tmdb_id);
    const imdb = encodeURIComponent(item.imdb_id || "");
    const isMovie = item.media_type === "movie";

    const p1 = [];
    const p2 = [];
    const p3 = [];

    if (isMovie) {
      if (imdb) {
        p1.push({
          nome: "SuperFlix (PT-BR)",
          titulo: `${item.titulo} · Dublado / Legendado`,
          descricao: "Servidor Brasileiro HTTPS",
          url: `https://superflixapi.dev/filme/${imdb}`,
          player: 1,
          tipo: "embed",
          idioma: "PT-BR",
        });
        p1.push({
          nome: "WarezCDN (PT-BR)",
          titulo: `${item.titulo} · Dublado / Legendado`,
          descricao: "Servidor Brasileiro Alternativo",
          url: `https://embed.warezcdn.link/filme/${imdb}`,
          player: 1,
          tipo: "embed",
          idioma: "PT-BR",
        });
      }
      p2.push(
        {
          nome: "VidSrc HD",
          titulo: `${item.titulo} · Legendado HD`,
          descricao: "Servidor Principal HD",
          url: `https://vidsrc.cc/v2/embed/movie/${tid}`,
          player: 2,
          tipo: "embed",
          idioma: "Legendado",
        },
        {
          nome: "VidSrc XYZ",
          titulo: `${item.titulo} · Legendado 2`,
          descricao: "Servidor Secundário HD",
          url: `https://vidsrc.xyz/embed/movie/${tid}`,
          player: 2,
          tipo: "embed",
          idioma: "Legendado",
        }
      );
      p3.push(
        {
          nome: "VidLink HD",
          titulo: `${item.titulo} · Multi-Servidor`,
          descricao: "Servidor Alternativo HTTPS",
          url: `https://vidlink.pro/movie/${tid}?primaryColor=8b5cf6&autoplay=true`,
          player: 3,
          tipo: "embed",
          idioma: "Alternativo",
        },
        {
          nome: "AutoEmbed",
          titulo: `${item.titulo} · Backup`,
          descricao: "Servidor Backup",
          url: `https://player.autoembed.cc/embed/movie/${tid}`,
          player: 3,
          tipo: "embed",
          idioma: "Alternativo",
        }
      );
    } else {
      p1.push({
        nome: "SuperFlix (PT-BR)",
        titulo: `${item.titulo} · T${temporada}:E${String(episodio).padStart(2, "0")}`,
        descricao: "Servidor Brasileiro HTTPS (Dub/Leg)",
        url: `https://superflixapi.dev/serie/${tid}/${temporada}/${episodio}`,
        player: 1,
        tipo: "embed",
        idioma: "PT-BR",
      });
      if (imdb) {
        p1.push({
          nome: "WarezCDN (PT-BR)",
          titulo: `${item.titulo} · T${temporada}:E${String(episodio).padStart(2, "0")}`,
          descricao: "Servidor Brasileiro Alternativo",
          url: `https://embed.warezcdn.link/serie/${imdb}/${temporada}/${episodio}`,
          player: 1,
          tipo: "embed",
          idioma: "PT-BR",
        });
      }
      p2.push(
        {
          nome: "VidSrc HD",
          titulo: `${item.titulo} · T${temporada}:E${String(episodio).padStart(2, "0")}`,
          descricao: "Servidor Principal HD",
          url: `https://vidsrc.cc/v2/embed/tv/${tid}/${temporada}/${episodio}`,
          player: 2,
          tipo: "embed",
          idioma: "Legendado",
        },
        {
          nome: "VidSrc XYZ",
          titulo: `${item.titulo} · T${temporada}:E${String(episodio).padStart(2, "0")}`,
          descricao: "Servidor Secundário HD",
          url: `https://vidsrc.xyz/embed/tv/${tid}/${temporada}/${episodio}`,
          player: 2,
          tipo: "embed",
          idioma: "Legendado",
        }
      );
      p3.push(
        {
          nome: "VidLink HD",
          titulo: `${item.titulo} · T${temporada}:E${String(episodio).padStart(2, "0")}`,
          descricao: "Servidor Alternativo HTTPS",
          url: `https://vidlink.pro/tv/${tid}/${temporada}/${episodio}?primaryColor=8b5cf6&autoplay=true`,
          player: 3,
          tipo: "embed",
          idioma: "Alternativo",
        },
        {
          nome: "AutoEmbed",
          titulo: `${item.titulo} · T${temporada}:E${String(episodio).padStart(2, "0")}`,
          descricao: "Servidor Backup",
          url: `https://player.autoembed.cc/embed/tv/${tid}/${temporada}/${episodio}`,
          player: 3,
          tipo: "embed",
          idioma: "Alternativo",
        }
      );
    }

    return { 1: p1, 2: p2, 3: p3 };
  }

  function playStreamSource(stream) {
    if (!stream || !stream.url) return;
    const iframe = document.getElementById("playerIframe");
    const video = document.getElementById("playerVideo");

    if (hlsInstance) {
      hlsInstance.destroy();
      hlsInstance = null;
    }

    const isDirectVideo =
      stream.tipo === "hls" ||
      stream.tipo === "direto" ||
      /\.(m3u8|mp4)(\?|$)/i.test(stream.url);

    if (isDirectVideo) {
      iframe.src = "about:blank";
      iframe.classList.add("hidden");
      video.classList.remove("hidden");

      const finalUrl = stream.url.startsWith("http://")
        ? `${activeApiBase}/api/proxy-stream?url=${encodeURIComponent(stream.url)}`
        : stream.url;

      if (finalUrl.includes(".m3u8") && window.Hls && window.Hls.isSupported()) {
        hlsInstance = new window.Hls();
        hlsInstance.loadSource(finalUrl);
        hlsInstance.attachMedia(video);
        hlsInstance.on(window.Hls.Events.MANIFEST_PARSED, () => video.play().catch(() => {}));
      } else {
        video.src = finalUrl;
        video.play().catch(() => {});
      }
    } else {
      video.pause();
      video.removeAttribute("src");
      video.classList.add("hidden");
      iframe.classList.remove("hidden");
      // Garante ausência total de sandbox para não bloquear VidSrc, VidLink e SuperFlix
      iframe.removeAttribute("sandbox");
      iframe.src = stream.url;
    }
  }

  function renderPlayerServersUI() {
    document.getElementById("countP1").textContent = String(playerStreamsByGroup[1].length);
    document.getElementById("countP2").textContent = String(playerStreamsByGroup[2].length);
    document.getElementById("countP3").textContent = String(playerStreamsByGroup[3].length);

    document.querySelectorAll(".player-tab-btn").forEach((btn) => {
      btn.classList.toggle("active", Number(btn.dataset.player) === activePlayerGroup);
    });

    const listEl = document.getElementById("serversList");
    listEl.innerHTML = "";
    const servers = playerStreamsByGroup[activePlayerGroup] || [];

    servers.forEach((srv, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `server-item-btn${idx === activeServerIdx ? " active" : ""}`;
      btn.innerHTML = `
        <div>
          <div class="server-item-title">${srv.nome}</div>
          <div class="server-item-sub">${srv.descricao || srv.titulo}</div>
        </div>
        <span class="server-tag">${srv.idioma || "HD"}</span>
      `;
      btn.addEventListener("click", () => {
        activeServerIdx = idx;
        renderPlayerServersUI();
        playStreamSource(srv);
      });
      listEl.appendChild(btn);
    });
  }

  async function openPlayer(item, temporada = 1, episodio = 1) {
    currentDetail = item;
    currentSeason = temporada;
    currentEpisode = episodio;

    document.getElementById("detailsModal").classList.add("hidden");
    document.getElementById("playerModal").classList.remove("hidden");

    document.getElementById("playerNowTitle").textContent = item.titulo;
    document.getElementById("playerEpisodeBadge").textContent =
      item.media_type === "movie" ? "FILME · HD" : `T${temporada} : E${String(episodio).padStart(2, "0")}`;

    const nextEpBtn = document.getElementById("nextEpisodeBtn");
    if (item.media_type !== "movie") {
      nextEpBtn.classList.remove("hidden");
      nextEpBtn.onclick = () => openPlayer(item, temporada, episodio + 1);
    } else {
      nextEpBtn.classList.add("hidden");
    }

    // Salva progresso local e no backend
    const progItem = {
      ...item,
      temporada,
      episodio,
      atualizado_em: new Date().toISOString(),
    };
    const progList = getLocalProgress().filter((x) => x.tmdb_id !== item.tmdb_id);
    progList.unshift(progItem);
    setLocalProgress(progList.slice(0, 20));
    apiFetch("/api/progresso", {
      method: "POST",
      headers: getAuthHeaders(),
      body: JSON.stringify(progItem),
    }).catch(() => {});

    // Busca imdb_id se ainda não tiver (necessário para WarezCDN / filmes)
    if (!item.imdb_id) {
      try {
        const ext = await tmdbDirect(`/${item.media_type}/${item.tmdb_id}/external_ids`);
        if (ext?.imdb_id) item.imdb_id = ext.imdb_id;
      } catch (_) {}
    }

    // Inicializa imediatamente os 3 players locais sem esperar cold start
    playerStreamsByGroup = buildDefaultThreePlayers(item, temporada, episodio);
    activePlayerGroup = 1;
    activeServerIdx = 0;
    renderPlayerServersUI();
    playStreamSource(playerStreamsByGroup[1][0]);

    // Complementa com streams da API do Render (filtrando embed.su e qualquer P2P)
    try {
      const qs = new URLSearchParams({
        type: item.media_type,
        titulo: item.titulo,
        imdb_id: item.imdb_id || "",
      }).toString();
      const res = await apiFetch(`/api/assistir/${item.tmdb_id}/${temporada}/${episodio}?${qs}`);
      if (res.ok) {
        const data = await res.json();
        const valid = (data.streams || []).filter(
          (s) =>
            s.url &&
            s.url.startsWith("http") &&
            s.tipo !== "p2p" &&
            !s.url.includes("embed.su")
        );
        if (valid.length) {
          const grouped = { 1: [], 2: [], 3: [] };
          valid.forEach((s) => {
            const p = [1, 2, 3].includes(Number(s.player)) ? Number(s.player) : 3;
            grouped[p].push(s);
          });
          if (!grouped[1].length) grouped[1] = playerStreamsByGroup[1];
          if (!grouped[2].length) grouped[2] = playerStreamsByGroup[2];
          if (!grouped[3].length) grouped[3] = playerStreamsByGroup[3];
          playerStreamsByGroup = grouped;
          renderPlayerServersUI();
        }
      }
    } catch (_) {}
  }

  document.querySelectorAll(".player-tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      activePlayerGroup = Number(btn.dataset.player) || 1;
      activeServerIdx = 0;
      renderPlayerServersUI();
      const first = playerStreamsByGroup[activePlayerGroup]?.[0];
      if (first) playStreamSource(first);
    });
  });

  document.getElementById("nextServerBtn").addEventListener("click", () => {
    const currentList = playerStreamsByGroup[activePlayerGroup] || [];
    if (activeServerIdx + 1 < currentList.length) {
      activeServerIdx += 1;
    } else {
      activePlayerGroup = activePlayerGroup >= 3 ? 1 : activePlayerGroup + 1;
      activeServerIdx = 0;
    }
    renderPlayerServersUI();
    const srv = playerStreamsByGroup[activePlayerGroup]?.[activeServerIdx];
    if (srv) playStreamSource(srv);
  });

  document.getElementById("closePlayerBtn").addEventListener("click", () => {
    if (hlsInstance) {
      hlsInstance.destroy();
      hlsInstance = null;
    }
    document.getElementById("playerIframe").src = "about:blank";
    const video = document.getElementById("playerVideo");
    video.pause();
    video.removeAttribute("src");
    document.getElementById("playerModal").classList.add("hidden");
    loadContinueWatching();
  });

  // NAVEGAÇÃO & BUSCA
  const homeSections = document.getElementById("homeSections");
  const filteredSection = document.getElementById("filteredSection");
  const filteredGrid = document.getElementById("filteredGrid");
  const filteredTitle = document.getElementById("filteredTitle");

  function showHome() {
    filteredSection.classList.add("hidden");
    homeSections.classList.remove("hidden");
    document.querySelectorAll(".nav-link").forEach((b) => b.classList.toggle("active", b.dataset.filter === "inicio"));
  }

  document.querySelectorAll(".nav-link").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const f = btn.dataset.filter;
      document.querySelectorAll(".nav-link").forEach((b) => b.classList.toggle("active", b === btn));
      if (f === "inicio") {
        showHome();
        return;
      }
      homeSections.classList.add("hidden");
      filteredSection.classList.remove("hidden");

      if (f === "lista") {
        filteredTitle.textContent = "Minha Lista";
        let list = getLocalList();
        try {
          const res = await apiFetch("/api/lista", { headers: getAuthHeaders() });
          if (res.ok) {
            const remote = await res.json();
            if (Array.isArray(remote) && remote.length) list = remote;
          }
        } catch (_) {}
        renderCards(filteredGrid, list);
      } else {
        filteredTitle.textContent = f === "anime" ? "Catálogo de Animes" : "Desenhos e Animações";
        const items = await fetchCatalog({ categoria: f });
        renderCards(filteredGrid, items);
      }
    });
  });

  document.getElementById("clearFilterBtn").addEventListener("click", () => {
    document.getElementById("searchInput").value = "";
    showHome();
  });

  let searchTimer = null;
  document.getElementById("searchInput").addEventListener("input", (e) => {
    clearTimeout(searchTimer);
    const q = e.target.value.trim();
    if (!q) {
      showHome();
      return;
    }
    searchTimer = setTimeout(async () => {
      homeSections.classList.add("hidden");
      filteredSection.classList.remove("hidden");
      filteredTitle.textContent = `Resultados para "${q}"`;
      const results = await fetchCatalog({ q });
      renderCards(filteredGrid, results);
    }, 350);
  });

  // BOOT
  (async () => {
    renderUserHeader();
    resolveApiBase().catch(() => {});

    const [trending, animes, desenhos] = await Promise.all([
      fetchCatalog({ curadoria: "semana" }),
      fetchCatalog({ categoria: "anime" }),
      fetchCatalog({ categoria: "desenho" }),
    ]);

    setHero(trending[0] || animes[0]);
    renderCards(document.getElementById("trendingRow"), trending);
    renderCards(document.getElementById("animesRow"), animes);
    renderCards(document.getElementById("desenhosRow"), desenhos);
    loadContinueWatching();
  })();
})();
