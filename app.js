(() => {
  const API_URL = "https://artbetter.onrender.com";
  const CANDIDATE_APIS = [
    API_URL,
    window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1"
      ? "http://localhost:5000"
      : null,
  ].filter(Boolean);

  let activeApiBase = CANDIDATE_APIS[0];
  let hlsInstance = null;
  let catalogConfigurationError = "";

  function setApiStatus(online, label = online ? "API Online" : "Modo Local") {
    const badge = document.getElementById("apiStatusBadge");
    const text = document.getElementById("apiStatusText");
    if (!badge || !text) return;
    badge.dataset.state = online ? "online" : "offline";
    text.textContent = label;
    badge.title = online ? "Backend acessível" : "Backend indisponível; confira a conexão";
  }

  // ---------------------------------------------------------------------------
  // REFLEXO ESPECULAR LIQUID GLASS SEGUINDO O PONTEIRO (LEVE & 60FPS)
  // ---------------------------------------------------------------------------
  document.addEventListener("pointermove", (e) => {
    const target = e.target.closest(".lg-surface");
    if (!target) return;
    const rect = target.getBoundingClientRect();
    target.style.setProperty("--mx", `${e.clientX - rect.left}px`);
    target.style.setProperty("--my", `${e.clientY - rect.top}px`);
  }, { passive: true });

  // Fecha menus de contexto ao clicar fora
  document.addEventListener("click", (e) => {
    if (!e.target.closest(".options-dropdown-wrap")) {
      document.getElementById("heroOptionsMenu")?.classList.add("hidden");
      document.getElementById("modalOptionsMenu")?.classList.add("hidden");
    }
    if (!e.target.closest(".card-quick-actions") && !e.target.closest(".card-popover-menu")) {
      document.querySelectorAll(".card-popover-menu").forEach((m) => m.classList.add("hidden"));
    }
  });

  function showToast(msg) {
    const container = document.getElementById("lgToastContainer");
    if (!container) return;
    const toast = document.createElement("div");
    toast.className = "lg-toast";
    toast.textContent = msg;
    container.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = "0";
      toast.style.transform = "translateY(8px)";
      toast.style.transition = "all 0.25s ease";
      setTimeout(() => toast.remove(), 260);
    }, 2600);
  }

  // ---------------------------------------------------------------------------
  // BLOQUEIO DE SCROLL DA PÁGINA DE TRÁS NOS MODAIS & ABA DE EPISÓDIOS (PC)
  // ---------------------------------------------------------------------------
  function syncModalBodyLock() {
    const detailsOpen = !document.getElementById("detailsModal").classList.contains("hidden");
    const playerOpen = !document.getElementById("playerModal").classList.contains("hidden");
    const anyOpen = detailsOpen || playerOpen;
    document.documentElement.classList.toggle("modal-open", anyOpen);
    document.body.classList.toggle("modal-open", anyOpen);
  }

  function isolateWheelScroll(el) {
    if (!el) return;
    el.addEventListener("wheel", (e) => {
      const { scrollTop, scrollHeight, clientHeight } = el;
      const atTop = scrollTop <= 0 && e.deltaY < 0;
      const atBottom = scrollTop + clientHeight >= scrollHeight - 1 && e.deltaY > 0;
      if (atTop || atBottom || scrollHeight <= clientHeight) {
        e.preventDefault();
      }
      e.stopPropagation();
    }, { passive: false });
  }

  isolateWheelScroll(document.getElementById("episodesGrid"));

  // ---------------------------------------------------------------------------
  // HELPERS DE API & TMDB
  // ---------------------------------------------------------------------------
  function getAuthHeaders() {
    const token = localStorage.getItem("artbetter_token");
    const headers = { "Content-Type": "application/json" };
    if (token) headers["Authorization"] = `Bearer ${token}`;
    return headers;
  }

  async function resolveApiBase() {
    for (const base of CANDIDATE_APIS) {
      const clean = base.replace(/\/$/, "");
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 30000);
      try {
        const res = await fetch(`${clean}/ping`, { signal: ctrl.signal });
        if (res.ok) {
          activeApiBase = clean;
          localStorage.setItem("artbetter_api_url", clean);
          setApiStatus(true);
          return clean;
        }
      } catch (_) {
      } finally {
        clearTimeout(timer);
      }
    }
    setApiStatus(false);
    return activeApiBase;
  }

  async function apiFetch(path, options = {}) {
    const clean = activeApiBase.replace(/\/$/, "");
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 30000);
    try {
      const res = await fetch(`${clean}${path}`, { ...options, signal: ctrl.signal });
      clearTimeout(timer);
      return res;
    } catch (err) {
      clearTimeout(timer);
      if (err instanceof TypeError || err?.name === "AbortError") setApiStatus(false);
      throw err;
    }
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
  function setAvatarContent(target, usuario) {
    if (!target) return;
    const nome = String(usuario?.nome || usuario?.email || usuario?.telefone || "AB");
    const initials = nome.split(/[\s@]+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "AB";
    target.replaceChildren();
    if (usuario?.avatar) {
      const image = document.createElement("img");
      image.src = usuario.avatar;
      image.alt = "";
      image.addEventListener("error", () => {
        target.replaceChildren(document.createTextNode(initials));
      }, { once: true });
      target.appendChild(image);
      return;
    }
    target.textContent = initials;
  }

  function renderUserHeader() {
    const userArea = document.getElementById("userArea");
    try {
      const raw = localStorage.getItem("artbetter_usuario");
      if (!raw) return;
      const u = JSON.parse(raw);
      const chip = document.createElement("div");
      chip.className = "user-chip";
      const profileButton = document.createElement("button");
      profileButton.type = "button";
      profileButton.id = "profileOpenBtn";
      profileButton.className = "profile-open-btn";
      profileButton.setAttribute("aria-label", "Abrir configurações do perfil");
      const avatar = document.createElement("span");
      avatar.className = "user-avatar-dot";
      setAvatarContent(avatar, u);
      const name = document.createElement("span");
      name.className = "profile-open-name";
      name.textContent = u.nome || "Conta";
      profileButton.append(avatar, name);
      profileButton.addEventListener("click", openProfileSettings);
      const logoutButton = document.createElement("button");
      logoutButton.type = "button";
      logoutButton.id = "logoutBtn";
      logoutButton.className = "logout-mini-btn";
      logoutButton.title = "Sair";
      logoutButton.textContent = "Sair";
      logoutButton.addEventListener("click", async () => {
        apiFetch("/api/auth/logout", {
          method: "POST",
          headers: getAuthHeaders(),
          keepalive: true,
        }).catch(() => {});
        localStorage.removeItem("artbetter_token");
        localStorage.removeItem("artbetter_usuario");
        window.location.reload();
      });
      chip.append(profileButton, logoutButton);
      userArea.replaceChildren(chip);
    } catch (_) {}
  }

  let profileAvatarChanged = false;
  let profileAvatarValue = null;

  function setProfileFeedback(message = "", kind = "") {
    const feedback = document.getElementById("profileFeedback");
    feedback.textContent = message;
    feedback.className = `profile-feedback${kind ? ` ${kind}` : ""}`;
  }

  function renderProfileAvatar(usuario) {
    const image = document.getElementById("profileAvatarPreview");
    const initials = document.getElementById("profileAvatarInitials");
    if (usuario?.avatar) {
      image.src = usuario.avatar;
      image.hidden = false;
      initials.hidden = true;
    } else {
      image.removeAttribute("src");
      image.hidden = true;
      initials.hidden = false;
      initials.textContent = String(usuario?.nome || "AB").split(/[\s@]+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "AB";
    }
  }

  function fillProfileForm(usuario) {
    document.getElementById("profileName").value = usuario?.nome || "";
    document.getElementById("profileEmail").value = usuario?.email || "Não informado";
    document.getElementById("profilePhone").value = usuario?.telefone || "Não informado";
    renderProfileAvatar(usuario);
  }

  function formatSessionDate(timestamp) {
    const date = new Date(Number(timestamp) * 1000);
    if (Number.isNaN(date.getTime())) return "Atividade recente";
    return date.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
  }

  async function loadProfileSessions() {
    const list = document.getElementById("profileSessionsList");
    const count = document.getElementById("profileSessionsCount");
    list.replaceChildren();
    const loading = document.createElement("p");
    loading.className = "profile-sessions-empty";
    loading.textContent = "Carregando aparelhos…";
    list.appendChild(loading);

    try {
      const response = await apiFetch("/api/auth/sessoes", { headers: getAuthHeaders() });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.erro || "Não foi possível consultar as sessões.");
      const sessions = Array.isArray(data.sessoes) ? data.sessoes : [];
      count.textContent = String(sessions.length);
      list.replaceChildren();

      if (!sessions.length) {
        const empty = document.createElement("p");
        empty.className = "profile-sessions-empty";
        empty.textContent = "Nenhum aparelho conectado foi encontrado.";
        list.appendChild(empty);
        return;
      }

      sessions.forEach((session) => {
        const item = document.createElement("article");
        item.className = "profile-session-item";
        const details = document.createElement("div");
        details.className = "profile-session-details";
        const device = document.createElement("div");
        device.className = "profile-session-device";
        device.textContent = session.aparelho || "Dispositivo desconhecido";
        const meta = document.createElement("p");
        meta.className = "profile-session-meta";
        meta.textContent = `Último acesso: ${formatSessionDate(session.ultimo_acesso)}`;
        details.append(device, meta);
        item.appendChild(details);

        if (session.atual) {
          const current = document.createElement("span");
          current.className = "profile-session-current";
          current.textContent = "Este aparelho";
          item.appendChild(current);
        } else {
          const revoke = document.createElement("button");
          revoke.type = "button";
          revoke.className = "profile-session-revoke";
          revoke.textContent = "Encerrar";
          revoke.addEventListener("click", async () => {
            revoke.disabled = true;
            revoke.textContent = "Encerrando…";
            try {
              const result = await apiFetch(`/api/auth/sessoes/${encodeURIComponent(session.id)}`, {
                method: "DELETE",
                headers: getAuthHeaders(),
              });
              const resultData = await result.json().catch(() => ({}));
              if (!result.ok) throw new Error(resultData.erro || "Não foi possível encerrar esta sessão.");
              showToast("Sessão encerrada neste aparelho.");
              await loadProfileSessions();
            } catch (error) {
              revoke.disabled = false;
              revoke.textContent = "Encerrar";
              setProfileFeedback(error.message || "Não foi possível encerrar esta sessão.", "error");
            }
          });
          item.appendChild(revoke);
        }
        list.appendChild(item);
      });
    } catch (error) {
      count.textContent = "—";
      list.replaceChildren();
      const message = document.createElement("p");
      message.className = "profile-sessions-empty";
      message.textContent = error.message || "Não foi possível carregar os aparelhos conectados.";
      list.appendChild(message);
    }
  }

  async function openProfileSettings() {
    let usuario = null;
    try {
      usuario = JSON.parse(localStorage.getItem("artbetter_usuario") || "null");
    } catch (_) {}
    fillProfileForm(usuario);
    profileAvatarChanged = false;
    profileAvatarValue = null;
    setProfileFeedback("");
    const modal = document.getElementById("profileModal");
    modal.classList.remove("hidden");
    document.getElementById("profileName").focus();
    loadProfileSessions();

    try {
      const response = await apiFetch("/api/auth/perfil", { headers: getAuthHeaders() });
      const data = await response.json().catch(() => ({}));
      if (response.ok && data.usuario) {
        localStorage.setItem("artbetter_usuario", JSON.stringify(data.usuario));
        fillProfileForm(data.usuario);
      }
    } catch (_) {}
  }

  async function compactProfileImage(file) {
    const allowedTypes = ["image/jpeg", "image/png", "image/webp"];
    if (!allowedTypes.includes(file.type)) throw new Error("Escolha uma imagem PNG, JPG ou WebP.");
    if (file.size > 5 * 1024 * 1024) throw new Error("A imagem original deve ter no máximo 5 MB.");
    const objectUrl = URL.createObjectURL(file);
    try {
      const image = new Image();
      await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = () => reject(new Error("Não foi possível abrir essa imagem."));
        image.src = objectUrl;
      });
      const scale = Math.min(1, 360 / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Não foi possível preparar a imagem.");
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      let dataUrl = canvas.toDataURL("image/webp", 0.8);
      if (!dataUrl.startsWith("data:image/webp")) dataUrl = canvas.toDataURL("image/jpeg", 0.78);
      if (dataUrl.length > 450000) throw new Error("A imagem ficou grande demais após a redução. Escolha outra.");
      return dataUrl;
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }

  function initProfileSettings() {
    const modal = document.getElementById("profileModal");
    const form = document.getElementById("profileForm");
    const imageInput = document.getElementById("profileAvatarInput");
    document.getElementById("closeProfileBtn").addEventListener("click", () => modal.classList.add("hidden"));
    modal.addEventListener("click", (event) => {
      if (event.target === modal) modal.classList.add("hidden");
    });
    imageInput.addEventListener("change", async () => {
      const file = imageInput.files?.[0];
      if (!file) return;
      try {
        profileAvatarValue = await compactProfileImage(file);
        profileAvatarChanged = true;
        renderProfileAvatar({ avatar: profileAvatarValue, nome: document.getElementById("profileName").value });
        setProfileFeedback("Prévia atualizada. Salve para sincronizar sua foto.", "success");
      } catch (error) {
        setProfileFeedback(error.message || "Não foi possível usar essa imagem.", "error");
      } finally {
        imageInput.value = "";
      }
    });
    document.getElementById("removeProfileAvatarBtn").addEventListener("click", () => {
      profileAvatarValue = null;
      profileAvatarChanged = true;
      renderProfileAvatar({ nome: document.getElementById("profileName").value });
      setProfileFeedback("A foto será removida quando você salvar.", "success");
    });
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const nome = document.getElementById("profileName").value.trim();
      if (nome.length < 2) {
        setProfileFeedback("O nome precisa ter pelo menos 2 caracteres.", "error");
        return;
      }
      const payload = { nome };
      if (profileAvatarChanged) payload.avatar = profileAvatarValue;
      const saveButton = document.getElementById("profileSaveBtn");
      saveButton.disabled = true;
      setProfileFeedback("Salvando perfil…");
      try {
        const response = await apiFetch("/api/auth/perfil", {
          method: "PATCH",
          headers: getAuthHeaders(),
          body: JSON.stringify(payload),
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.erro || "Não foi possível salvar o perfil.");
        localStorage.setItem("artbetter_usuario", JSON.stringify(data.usuario));
        fillProfileForm(data.usuario);
        profileAvatarChanged = false;
        profileAvatarValue = null;
        renderUserHeader();
        setProfileFeedback("Perfil atualizado e sincronizado.", "success");
        showToast("Perfil atualizado.");
      } catch (error) {
        setProfileFeedback(error.message || "Falha ao salvar. Verifique sua conexão.", "error");
      } finally {
        saveButton.disabled = false;
      }
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && !modal.classList.contains("hidden")) modal.classList.add("hidden");
    });
  }

  // Estado global
  let catalogPool = [];
  let currentFeatured = null;
  let currentDetail = null;
  let currentSeason = 1;
  let currentEpisode = 1;
  let playerStreamsByGroup = { 1: [], 2: [], 3: [] };
  let activePlayerGroup = 1;
  let activeServerIdx = 0;

  function accountStorageKey(baseName) {
    try {
      const usuario = JSON.parse(localStorage.getItem("artbetter_usuario") || "null");
      const identity = String(usuario?.id || usuario?.email || usuario?.telefone || "anonimo").trim().toLowerCase();
      return `${baseName}:${encodeURIComponent(identity)}`;
    } catch (_) {
      return `${baseName}:anonimo`;
    }
  }

  function getLocalList() {
    try {
      return JSON.parse(localStorage.getItem(accountStorageKey("artbetter_lista")) || "[]");
    } catch (_) {
      return [];
    }
  }

  function setLocalList(items) {
    localStorage.setItem(accountStorageKey("artbetter_lista"), JSON.stringify(items));
  }

  function isInList(tmdbId) {
    return getLocalList().some((x) => String(x.tmdb_id) === String(tmdbId));
  }

  function getLocalProgress() {
    try {
      return JSON.parse(localStorage.getItem(accountStorageKey("artbetter_progresso")) || "[]");
    } catch (_) {
      return [];
    }
  }

  function setLocalProgress(items) {
    localStorage.setItem(accountStorageKey("artbetter_progresso"), JSON.stringify(items));
  }

  function markAsWatched(item) {
    const progItem = {
      ...item,
      temporada: item.temporada || 1,
      episodio: item.episodio || 1,
      assistido: true,
      atualizado_em: new Date().toISOString(),
    };
    const list = getLocalProgress().filter((x) => String(x.tmdb_id) !== String(item.tmdb_id));
    list.unshift(progItem);
    setLocalProgress(list.slice(0, 24));
    apiFetch("/api/progresso", {
      method: "POST",
      headers: getAuthHeaders(),
      body: JSON.stringify(progItem),
    }).catch(() => {});
    loadContinueWatching();
    showToast(`✓ "${item.titulo}" marcado como assistido`);
  }

  function removeFromProgress(item) {
    const list = getLocalProgress().filter((x) => String(x.tmdb_id) !== String(item.tmdb_id));
    setLocalProgress(list);
    loadContinueWatching();
    showToast(`Removido de Continuar Assistindo`);
  }

  // ---------------------------------------------------------------------------
  // SETAS LIQUID GLASS NAS FILEIRAS (ESQUERDA APARECE SÓ APÓS IR P/ DIREITA)
  // ---------------------------------------------------------------------------
  function updateRowArrows(rowEl) {
    if (!rowEl) return;
    const wrap = rowEl.closest(".row-carousel-wrap");
    if (!wrap) return;
    const leftBtn = wrap.querySelector(".row-arrow.left");
    const rightBtn = wrap.querySelector(".row-arrow.right");

    const scrollLeft = rowEl.scrollLeft;
    const maxScroll = rowEl.scrollWidth - rowEl.clientWidth;

    if (leftBtn) {
      leftBtn.classList.toggle("arrow-hidden", scrollLeft <= 10);
    }
    if (rightBtn) {
      rightBtn.classList.toggle("arrow-hidden", maxScroll <= 10 || scrollLeft >= maxScroll - 10);
    }
  }

  function setupCarouselArrows() {
    document.querySelectorAll(".row-carousel-wrap").forEach((wrap) => {
      const row = wrap.querySelector(".cards-row");
      const leftBtn = wrap.querySelector(".row-arrow.left");
      const rightBtn = wrap.querySelector(".row-arrow.right");
      if (!row) return;

      row.addEventListener("scroll", () => updateRowArrows(row), { passive: true });
      window.addEventListener("resize", () => updateRowArrows(row), { passive: true });

      leftBtn?.addEventListener("click", () => {
        const step = Math.max(360, Math.round(row.clientWidth * 0.78));
        row.scrollBy({ left: -step, behavior: "smooth" });
      });

      rightBtn?.addEventListener("click", () => {
        const step = Math.max(360, Math.round(row.clientWidth * 0.78));
        row.scrollBy({ left: step, behavior: "smooth" });
      });

      updateRowArrows(row);
    });
  }

  // ---------------------------------------------------------------------------
  // CARDS COM BOTÃO DE SALVAR (+) E MENU DE 3 PONTOS (⋮) LIQUID GLASS
  // ---------------------------------------------------------------------------
  function createMediaCard(item, extraBadge = "", index = 0, isProgress = false) {
    const card = document.createElement("article");
    card.className = "media-card";
    card.style.animationDelay = `${Math.min(index * 35, 350)}ms`;

    const saved = isInList(item.tmdb_id);
    const poster =
      item.capa ||
      "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='300' height='450'><rect width='100%' height='100%' fill='%23161a26'/><text x='50%' y='50%' fill='%239ca3af' font-family='sans-serif' font-size='16' text-anchor='middle'>ARTBETTER</text></svg>";

    card.innerHTML = `
      ${extraBadge ? `<span class="card-badge-ep">${extraBadge}</span>` : ""}

      <div class="card-quick-actions">
        <button type="button" class="card-lg-btn save-card-btn ${saved ? "saved" : ""}" title="${saved ? "Remover da Minha Lista" : "Salvar na Minha Lista"}" aria-label="Salvar">
          ${saved ? "✓" : "+"}
        </button>
        <button type="button" class="card-lg-btn more-card-btn" title="Opções" aria-label="Opções">
          &#8942;
        </button>
      </div>

      <div class="card-popover-menu hidden" role="menu">
        <button type="button" data-card-act="play"><span>▶</span> Assistir agora</button>
        <button type="button" data-card-act="fav"><span>${saved ? "✓" : "+"}</span> ${saved ? "Remover da Minha Lista" : "Adicionar à Minha Lista"}</button>
        <button type="button" data-card-act="watched"><span>✓</span> Marcar como assistido</button>
        ${isProgress ? `<button type="button" data-card-act="remove-prog"><span>✕</span> Remover da fileira</button>` : ""}
        <button type="button" data-card-act="details"><span>ℹ</span> Ver detalhes</button>
      </div>

      <div class="media-card-poster-wrap">
        <img class="media-card-poster" src="${poster}" alt="${item.titulo}" loading="lazy" />
      </div>

      <div class="media-card-body">
        <div class="media-card-title">${item.titulo}</div>
        <div class="media-card-sub">
          <span>${item.ano || item.formato || ""}</span>
          <span>&#9733; ${item.nota || "8.0"}</span>
        </div>
      </div>
    `;

    const saveBtn = card.querySelector(".save-card-btn");
    const moreBtn = card.querySelector(".more-card-btn");
    const popover = card.querySelector(".card-popover-menu");

    saveBtn.addEventListener("click", async (e) => {
      e.stopPropagation();
      const nowSaved = await toggleFavorite(item);
      saveBtn.classList.toggle("saved", nowSaved);
      saveBtn.textContent = nowSaved ? "✓" : "+";
      saveBtn.title = nowSaved ? "Remover da Minha Lista" : "Salvar na Minha Lista";
      const favMenuBtn = popover.querySelector('[data-card-act="fav"]');
      if (favMenuBtn) {
        favMenuBtn.innerHTML = `<span>${nowSaved ? "✓" : "+"}</span> ${nowSaved ? "Remover da Minha Lista" : "Adicionar à Minha Lista"}`;
      }
    });

    moreBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const wasHidden = popover.classList.contains("hidden");
      document.querySelectorAll(".card-popover-menu").forEach((m) => m.classList.add("hidden"));
      if (wasHidden) popover.classList.remove("hidden");
    });

    popover.addEventListener("click", async (e) => {
      e.stopPropagation();
      const btn = e.target.closest("button[data-card-act]");
      if (!btn) return;
      popover.classList.add("hidden");
      const act = btn.dataset.cardAct;
      if (act === "play") openPlayer(item, item.temporada || 1, item.episodio || 1);
      if (act === "fav") {
        const nowSaved = await toggleFavorite(item);
        saveBtn.classList.toggle("saved", nowSaved);
        saveBtn.textContent = nowSaved ? "✓" : "+";
      }
      if (act === "watched") markAsWatched(item);
      if (act === "remove-prog") removeFromProgress(item);
      if (act === "details") openDetails(item);
    });

    card.addEventListener("click", () => openDetails(item));
    return card;
  }

  function renderCards(container, items, isProgress = false) {
    container.innerHTML = "";
    if (!items || !items.length) {
      container.innerHTML = `<p style="color:var(--text-muted);font-size:0.9rem;">Nenhum título encontrado.</p>`;
      updateRowArrows(container);
      return;
    }
    items.forEach((item, idx) => {
      const badge =
        isProgress && item.media_type !== "movie"
          ? `T${item.temporada || 1}:E${String(item.episodio || 1).padStart(2, "0")}`
          : "";
      container.appendChild(createMediaCard(item, badge, idx, isProgress));
    });
    requestAnimationFrame(() => updateRowArrows(container));
  }

  function syncHeroSaveButton() {
    if (!currentFeatured) return;
    const saved = isInList(currentFeatured.tmdb_id);
    const btn = document.getElementById("heroListBtn");
    const txt = document.getElementById("heroListBtnText");
    if (btn) btn.classList.toggle("saved", saved);
    if (txt) txt.textContent = saved ? "✓ Na Minha Lista" : "+ Minha Lista";
  }

  function setHero(item) {
    if (!item) {
      document.getElementById("heroTitle").textContent = "Catálogo indisponível";
      document.getElementById("heroOverview").textContent = "Verifique a conexão e as credenciais TMDB configuradas no backend.";
      document.getElementById("heroBadge").textContent = "AGUARDANDO CATÁLOGO";
      document.getElementById("heroMeta").textContent = "";
      document.getElementById("heroWatchBtn").disabled = true;
      document.getElementById("heroListBtn").disabled = true;
      return;
    }
    document.getElementById("heroWatchBtn").disabled = false;
    document.getElementById("heroListBtn").disabled = false;
    currentFeatured = item;
    document.getElementById("heroTitle").textContent = item.titulo;
    document.getElementById("heroOverview").textContent = item.sinopse;
    document.getElementById("heroBadge").textContent = `${item.categoria || "DESTAQUE"} · ${item.formato || "Série"}`;
    document.getElementById("heroMeta").textContent = `${item.ano || ""} · ★ ${item.nota || "8.5"}`;
    if (item.banner || item.capa) {
      document.getElementById("heroBackdrop").style.backgroundImage = `url('${item.banner || item.capa}')`;
    }
    syncHeroSaveButton();
  }

  document.getElementById("heroWatchBtn").addEventListener("click", () => {
    if (currentFeatured) openPlayer(currentFeatured, 1, 1);
  });

  document.getElementById("heroListBtn").addEventListener("click", async () => {
    if (!currentFeatured) return;
    await toggleFavorite(currentFeatured);
    syncHeroSaveButton();
  });

  document.getElementById("heroOptionsBtn").addEventListener("click", (e) => {
    e.stopPropagation();
    document.getElementById("heroOptionsMenu").classList.toggle("hidden");
  });

  document.getElementById("heroOptionsMenu").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-hero-action]");
    if (!btn || !currentFeatured) return;
    document.getElementById("heroOptionsMenu").classList.add("hidden");
    const act = btn.dataset.heroAction;
    if (act === "details") openDetails(currentFeatured);
    if (act === "watched") markAsWatched(currentFeatured);
    if (act === "surprise") triggerSurpriseMe();
  });

  // ---------------------------------------------------------------------------
  // SURPREENDA-ME (BOTÃO FLUTUANTE LIQUID GLASS QUE PRIORIZA NÃO ASSISTIDOS)
  // ---------------------------------------------------------------------------
  function triggerSurpriseMe() {
    if (!catalogPool.length) return;
    const fab = document.getElementById("surpriseMeBtn");
    const fabText = document.getElementById("surpriseMeText");
    fab?.classList.add("spinning");
    if (fabText) fabText.textContent = "Sorteando...";

    const watchedIds = new Set(getLocalProgress().map((x) => String(x.tmdb_id)));
    const unwatched = catalogPool.filter((x) => !watchedIds.has(String(x.tmdb_id)));
    const source = unwatched.length ? unwatched : catalogPool;
    const pick = source[Math.floor(Math.random() * source.length)];

    setTimeout(() => {
      fab?.classList.remove("spinning");
      if (fabText) fabText.textContent = "Surpreenda-me";
      if (pick) openDetails(pick, true);
    }, 420);
  }

  document.getElementById("surpriseMeBtn")?.addEventListener("click", triggerSurpriseMe);

  // ---------------------------------------------------------------------------
  // CATÁLOGO & PROGRESSO
  // ---------------------------------------------------------------------------
  async function fetchCatalog(params = {}) {
    const pageCount = params.q ? 1 : 2;
    const pages = [];
    for (let page = 1; page <= pageCount; page += 1) {
      const query = new URLSearchParams({ ...params, pagina: String(page) });
      try {
        const response = await apiFetch(`/api/catalogo?${query}`);
        const data = await response.json().catch(() => []);
        if (!response.ok) {
          if (data?.codigo === "TMDB_CREDENTIALS_MISSING") {
            catalogConfigurationError = "Configure TMDB_READ_TOKEN ou TMDB_KEY nas variáveis de ambiente do serviço backend no Render.";
          }
          continue;
        }
        const items = Array.isArray(data)
          ? data
          : data?.results || data?.items || data?.animes || data?.desenhos || [];
        if (Array.isArray(items)) pages.push(...items);
      } catch (_) {}
    }

    const seen = new Set();
    return pages.map((item) => {
      const id = String(item.tmdb_id ?? item.id ?? "");
      const title = item.titulo || item.title || item.name || "Sem título";
      return {
        ...item,
        id,
        tmdb_id: id,
        media_type: item.media_type || (item.title && !item.name ? "movie" : "tv"),
        titulo: title,
        title,
        capa: item.capa || item.poster || "",
        poster: item.poster || item.capa || "",
        banner: item.banner || item.backdrop || "",
        backdrop: item.backdrop || item.banner || "",
        categoria: item.categoria || "Desenho",
        nota: item.nota ?? item.vote_average ?? 0,
        sinopse: item.sinopse || item.overview || "",
      };
    }).filter((item) => {
      const key = `${item.media_type}:${item.tmdb_id}`;
      if (!item.tmdb_id || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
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
    const existsIdx = list.findIndex((x) => String(x.tmdb_id) === String(item.tmdb_id) && x.media_type === item.media_type);
    const modalBtn = document.getElementById("modalFavBtn");
    const modalTxt = document.getElementById("modalFavBtnText");

    if (existsIdx >= 0) {
      list.splice(existsIdx, 1);
      setLocalList(list);
      modalBtn?.classList.remove("saved");
      if (modalTxt) modalTxt.textContent = "+ Minha Lista";
      showToast(`Removido de Minha Lista`);
      apiFetch(`/api/lista/${item.tmdb_id}?media_type=${item.media_type}`, {
        method: "DELETE",
        headers: getAuthHeaders(),
      }).catch(() => {});
      syncHeroSaveButton();
      return false;
    } else {
      list.unshift(item);
      setLocalList(list);
      modalBtn?.classList.add("saved");
      if (modalTxt) modalTxt.textContent = "✓ Na Minha Lista";
      showToast(`✓ "${item.titulo}" salvo na Minha Lista`);
      apiFetch("/api/lista", {
        method: "POST",
        headers: getAuthHeaders(),
        body: JSON.stringify(item),
      }).catch(() => {});
      syncHeroSaveButton();
      return true;
    }
  }

  // ---------------------------------------------------------------------------
  // MODAL DE DETALHES & EPISÓDIOS
  // ---------------------------------------------------------------------------
  async function openDetails(item, fromSurprise = false) {
    const modal = document.getElementById("detailsModal");
    modal.classList.remove("hidden");
    syncModalBodyLock();

    const surprisePill = document.getElementById("surpriseBadge");
    if (surprisePill) surprisePill.classList.toggle("hidden", !fromSurprise);

    currentDetail = { ...item };
    currentSeason = item.temporada || 1;
    currentEpisode = item.episodio || 1;

    document.getElementById("modalTitle").textContent = item.titulo;
    document.getElementById("modalSynopsis").textContent = item.sinopse || "";
    document.getElementById("modalBackdrop").src = item.banner || item.capa || "";
    document.getElementById("modalPoster").src = item.capa || item.banner || "";
    document.getElementById("modalTags").textContent = `${item.categoria || "Animação"} · ${item.ano || ""} · ★ ${item.nota || "8.0"}`;

    const saved = isInList(item.tmdb_id);
    document.getElementById("modalFavBtn")?.classList.toggle("saved", saved);
    const modalTxt = document.getElementById("modalFavBtnText");
    if (modalTxt) modalTxt.textContent = saved ? "✓ Na Minha Lista" : "+ Minha Lista";

    const epBox = document.getElementById("episodesContainer");
    epBox.classList.add("hidden");

    try {
      const response = await apiFetch(`/api/detalhes/${item.media_type}/${item.tmdb_id}`);
      const detailData = await response.json().catch(() => ({}));
      if (!response.ok) {
        if (detailData.codigo === "TMDB_CREDENTIALS_MISSING") {
          throw new Error("Configure TMDB_READ_TOKEN ou TMDB_KEY nas variáveis de ambiente do backend no Render.");
        }
        throw new Error(detailData.erro || "Não foi possível carregar os detalhes.");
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
        const activeSeasonObj =
          currentDetail.temporadas.find((x) => x.numero === currentSeason) || currentDetail.temporadas[0];
        renderEpisodesGrid(activeSeasonObj);
        sel.onchange = () => {
          currentSeason = Number(sel.value) || 1;
          const found = currentDetail.temporadas.find((x) => x.numero === currentSeason);
          renderEpisodesGrid(found);
        };
      }
    } catch (error) {
      modal.classList.add("hidden");
      syncModalBodyLock();
      showToast(error.message || "Não foi possível carregar os detalhes deste título.");
      return;
    }

    loadReviews(item.tmdb_id);
  }

  function renderEpisodesGrid(seasonObj) {
    const grid = document.getElementById("episodesGrid");
    grid.innerHTML = "";
    grid.scrollTop = 0;
    const total = Math.min(seasonObj?.episodios || 24, 200);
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

  document.getElementById("modalOptionsBtn").addEventListener("click", (e) => {
    e.stopPropagation();
    document.getElementById("modalOptionsMenu").classList.toggle("hidden");
  });

  document.getElementById("modalOptionsMenu").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-modal-action]");
    if (!btn || !currentDetail) return;
    document.getElementById("modalOptionsMenu").classList.add("hidden");
    const act = btn.dataset.modalAction;
    if (act === "watched") markAsWatched(currentDetail);
    if (act === "restart") openPlayer(currentDetail, 1, 1);
    if (act === "surprise") triggerSurpriseMe();
    if (act === "copy") {
      navigator.clipboard?.writeText(currentDetail.titulo).catch(() => {});
      showToast(`🔗 "${currentDetail.titulo}" copiado!`);
    }
  });

  function closeDetailsModal() {
    document.getElementById("detailsModal").classList.add("hidden");
    document.getElementById("modalOptionsMenu").classList.add("hidden");
    syncModalBodyLock();
  }

  document.getElementById("closeDetailsBtn").addEventListener("click", closeDetailsModal);
  document.getElementById("detailsModal").addEventListener("click", (e) => {
    if (e.target.id === "detailsModal") closeDetailsModal();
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

  // ---------------------------------------------------------------------------
  // PLAYER DE VÍDEO (3 PLAYERS HTTPS · PT-BR REAL · SEM TELA PRETA)
  // ---------------------------------------------------------------------------
  function buildDefaultThreePlayers(item, temporada, episodio) {
    const tid = encodeURIComponent(item.tmdb_id);
    const imdb = encodeURIComponent(item.imdb_id || "");
    const isMovie = item.media_type === "movie";

    const p1 = [];
    const p2 = [];
    const p3 = [];

    if (isMovie) {
      const movieRef = imdb || tid;
      p1.push(
        {
          nome: "SuperFlix BR (.top)",
          titulo: `${item.titulo} · Dublado / Legendado`,
          descricao: "Servidor Brasileiro Principal",
          url: `https://superflixapi.top/filme/${movieRef}`,
          player: 1,
          tipo: "embed",
          idioma: "PT-BR",
        },
        {
          nome: "SuperFlix Espelho (.run)",
          titulo: `${item.titulo} · Dublado / Legendado`,
          descricao: "Servidor Brasileiro Espelho 1",
          url: `https://superflixapi.run/filme/${movieRef}`,
          player: 1,
          tipo: "embed",
          idioma: "PT-BR",
        },
        {
          nome: "SuperFlix Espelho (.asia)",
          titulo: `${item.titulo} · Dublado / Legendado`,
          descricao: "Servidor Brasileiro Espelho 2",
          url: `https://superflixapi.asia/filme/${movieRef}`,
          player: 1,
          tipo: "embed",
          idioma: "PT-BR",
        },
        {
          nome: "Embedder PT-BR",
          titulo: `${item.titulo} · Áudio/Legenda PT-BR`,
          descricao: "Player Multi-Idioma Brasileiro",
          url: `https://embedder.net/e/movie?tmdb=${tid}`,
          player: 1,
          tipo: "embed",
          idioma: "PT-BR",
        },
        {
          nome: "SmashyStream PT-BR",
          titulo: `${item.titulo} · Áudio/Legenda PT-BR`,
          descricao: "Seletor de Áudio/Legenda PT-BR",
          url: `https://player.smashy.stream/movie/${tid}`,
          player: 1,
          tipo: "embed",
          idioma: "PT-BR",
        }
      );
      p2.push(
        {
          nome: "VidSrc XYZ (GDrive)",
          titulo: `${item.titulo} · Legendado HD`,
          descricao: "Clique em SERVERS → GDrive",
          url: `https://vidsrc.xyz/embed/movie/${tid}`,
          player: 2,
          tipo: "embed",
          idioma: "Legendado",
        },
        {
          nome: "VidSrc IN (Espelho)",
          titulo: `${item.titulo} · Legendado HD`,
          descricao: "Espelho VidSrc 1",
          url: `https://vidsrc.in/embed/movie/${tid}`,
          player: 2,
          tipo: "embed",
          idioma: "Legendado",
        },
        {
          nome: "VidSrc PM (Espelho 2)",
          titulo: `${item.titulo} · Legendado HD`,
          descricao: "Espelho VidSrc 2",
          url: `https://vidsrc.pm/embed/movie/${tid}`,
          player: 2,
          tipo: "embed",
          idioma: "Legendado",
        }
      );
      p3.push(
        {
          nome: "VidLink Pro HD",
          titulo: `${item.titulo} · Alternativo Rápido`,
          descricao: "Servidor Rápido 1",
          url: `https://vidlink.pro/movie/${tid}?primaryColor=8b5cf6&autoplay=true`,
          player: 3,
          tipo: "embed",
          idioma: "Alternativo",
        },
        {
          nome: "VidJoy Pro HD",
          titulo: `${item.titulo} · Alternativo 2`,
          descricao: "Servidor Rápido 2",
          url: `https://vidjoy.pro/embed/movie/${tid}`,
          player: 3,
          tipo: "embed",
          idioma: "Alternativo",
        },
        {
          nome: "AutoEmbed HD",
          titulo: `${item.titulo} · Backup`,
          descricao: "Servidor Backup",
          url: `https://player.autoembed.cc/embed/movie/${tid}`,
          player: 3,
          tipo: "embed",
          idioma: "Alternativo",
        },
        {
          nome: "MoviesAPI Club",
          titulo: `${item.titulo} · Backup 2`,
          descricao: "Servidor Backup 2",
          url: `https://moviesapi.club/movie/${tid}`,
          player: 3,
          tipo: "embed",
          idioma: "Alternativo",
        }
      );
    } else {
      const epTag = `T${temporada}:E${String(episodio).padStart(2, "0")}`;
      p1.push(
        {
          nome: "SuperFlix BR (.top)",
          titulo: `${item.titulo} · ${epTag}`,
          descricao: "Servidor Brasileiro Principal",
          url: `https://superflixapi.top/serie/${tid}/${temporada}/${episodio}`,
          player: 1,
          tipo: "embed",
          idioma: "PT-BR",
        },
        {
          nome: "SuperFlix Espelho (.run)",
          titulo: `${item.titulo} · ${epTag}`,
          descricao: "Servidor Brasileiro Espelho 1",
          url: `https://superflixapi.run/serie/${tid}/${temporada}/${episodio}`,
          player: 1,
          tipo: "embed",
          idioma: "PT-BR",
        },
        {
          nome: "SuperFlix Espelho (.asia)",
          titulo: `${item.titulo} · ${epTag}`,
          descricao: "Servidor Brasileiro Espelho 2",
          url: `https://superflixapi.asia/serie/${tid}/${temporada}/${episodio}`,
          player: 1,
          tipo: "embed",
          idioma: "PT-BR",
        },
        {
          nome: "Embedder PT-BR",
          titulo: `${item.titulo} · ${epTag}`,
          descricao: "Player Multi-Idioma Brasileiro",
          url: `https://embedder.net/e/series?tmdb=${tid}&sea=${temporada}&epi=${episodio}`,
          player: 1,
          tipo: "embed",
          idioma: "PT-BR",
        },
        {
          nome: "SmashyStream PT-BR",
          titulo: `${item.titulo} · ${epTag}`,
          descricao: "Seletor de Áudio/Legenda PT-BR",
          url: `https://player.smashy.stream/tv/${tid}?s=${temporada}&e=${episodio}`,
          player: 1,
          tipo: "embed",
          idioma: "PT-BR",
        }
      );
      p2.push(
        {
          nome: "VidSrc XYZ (GDrive)",
          titulo: `${item.titulo} · ${epTag}`,
          descricao: "Clique em SERVERS → GDrive",
          url: `https://vidsrc.xyz/embed/tv/${tid}/${temporada}/${episodio}`,
          player: 2,
          tipo: "embed",
          idioma: "Legendado",
        },
        {
          nome: "VidSrc IN (Espelho)",
          titulo: `${item.titulo} · ${epTag}`,
          descricao: "Espelho VidSrc 1",
          url: `https://vidsrc.in/embed/tv/${tid}/${temporada}/${episodio}`,
          player: 2,
          tipo: "embed",
          idioma: "Legendado",
        },
        {
          nome: "VidSrc PM (Espelho 2)",
          titulo: `${item.titulo} · ${epTag}`,
          descricao: "Espelho VidSrc 2",
          url: `https://vidsrc.pm/embed/tv/${tid}/${temporada}/${episodio}`,
          player: 2,
          tipo: "embed",
          idioma: "Legendado",
        }
      );
      p3.push(
        {
          nome: "VidLink Pro HD",
          titulo: `${item.titulo} · ${epTag}`,
          descricao: "Servidor Rápido 1",
          url: `https://vidlink.pro/tv/${tid}/${temporada}/${episodio}?primaryColor=8b5cf6&autoplay=true`,
          player: 3,
          tipo: "embed",
          idioma: "Alternativo",
        },
        {
          nome: "VidJoy Pro HD",
          titulo: `${item.titulo} · ${epTag}`,
          descricao: "Servidor Rápido 2",
          url: `https://vidjoy.pro/embed/tv/${tid}/${temporada}/${episodio}`,
          player: 3,
          tipo: "embed",
          idioma: "Alternativo",
        },
        {
          nome: "AutoEmbed HD",
          titulo: `${item.titulo} · ${epTag}`,
          descricao: "Servidor Backup",
          url: `https://player.autoembed.cc/embed/tv/${tid}/${temporada}/${episodio}`,
          player: 3,
          tipo: "embed",
          idioma: "Alternativo",
        },
        {
          nome: "MoviesAPI Club",
          titulo: `${item.titulo} · ${epTag}`,
          descricao: "Servidor Backup 2",
          url: `https://moviesapi.club/tv/${tid}-${temporada}-${episodio}`,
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
    const loader = document.getElementById("playerLoader");
    const loaderText = document.getElementById("playerLoaderText");
    const extBtn = document.getElementById("openExternalBtn");
    if (extBtn) {
      extBtn.href = stream.url;
      extBtn.textContent = stream.tipo === "externo" ? "Abrir serviço oficial ↗" : "Abrir fora ↗";
    }

    if (loader) loader.classList.remove("loaded");
    loader?.classList.remove("external");
    if (loaderText) loaderText.textContent = `Conectando a ${stream.nome}...`;

    if (hlsInstance) {
      hlsInstance.destroy();
      hlsInstance = null;
    }

    if (stream.tipo === "externo") {
      iframe.src = "about:blank";
      iframe.classList.add("hidden");
      video.pause();
      video.removeAttribute("src");
      video.classList.add("hidden");
      loader?.classList.add("external");
      if (loaderText) loaderText.textContent = `${stream.nome} abre no serviço oficial. Use “Abrir serviço oficial” para continuar.`;
      return;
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

      video.onloadeddata = () => loader?.classList.add("loaded");

      if (finalUrl.includes(".m3u8") && window.Hls && window.Hls.isSupported()) {
        hlsInstance = new window.Hls();
        hlsInstance.loadSource(finalUrl);
        hlsInstance.attachMedia(video);
        hlsInstance.on(window.Hls.Events.MANIFEST_PARSED, () => {
          loader?.classList.add("loaded");
          video.play().catch(() => {});
        });
      } else {
        video.src = finalUrl;
        video.play().catch(() => {});
      }
    } else {
      video.pause();
      video.removeAttribute("src");
      video.classList.add("hidden");
      iframe.classList.remove("hidden");
      iframe.removeAttribute("sandbox");
      iframe.setAttribute("referrerpolicy", "origin");
      iframe.onload = () => {
        setTimeout(() => loader?.classList.add("loaded"), 350);
      };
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
      btn.className = `server-item-btn lg-surface${idx === activeServerIdx ? " active" : ""}`;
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
    syncModalBodyLock();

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

    const progItem = {
      ...item,
      temporada,
      episodio,
      atualizado_em: new Date().toISOString(),
    };
    const progList = getLocalProgress().filter((x) => String(x.tmdb_id) !== String(item.tmdb_id));
    progList.unshift(progItem);
    setLocalProgress(progList.slice(0, 24));
    apiFetch("/api/progresso", {
      method: "POST",
      headers: getAuthHeaders(),
      body: JSON.stringify(progItem),
    }).catch(() => {});

    if (!item.imdb_id) {
      try {
        const response = await apiFetch(`/api/detalhes/${item.media_type}/${item.tmdb_id}`);
        const details = response.ok ? await response.json() : {};
        if (details.imdb_id) item.imdb_id = details.imdb_id;
      } catch (_) {}
    }

    playerStreamsByGroup = buildDefaultThreePlayers(item, temporada, episodio);
    activePlayerGroup = 1;
    activeServerIdx = 0;
    renderPlayerServersUI();
    playStreamSource(playerStreamsByGroup[1][0]);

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
            !s.url.includes("embed.su") &&
            !s.url.includes("superflixapi.dev") &&
            !s.url.includes("warezcdn.link") &&
            !s.url.includes("vidsrc.cc")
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

  function closePlayerModal() {
    if (hlsInstance) {
      hlsInstance.destroy();
      hlsInstance = null;
    }
    document.getElementById("playerIframe").src = "about:blank";
    const video = document.getElementById("playerVideo");
    video.pause();
    video.removeAttribute("src");
    document.getElementById("playerModal").classList.add("hidden");
    syncModalBodyLock();
    loadContinueWatching();
  }

  document.getElementById("closePlayerBtn").addEventListener("click", closePlayerModal);
  document.getElementById("playerModal").addEventListener("click", (e) => {
    if (e.target.id === "playerModal") closePlayerModal();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (!document.getElementById("playerModal").classList.contains("hidden")) closePlayerModal();
      else if (!document.getElementById("detailsModal").classList.contains("hidden")) closeDetailsModal();
    }
  });

  // ---------------------------------------------------------------------------
  // NAVEGAÇÃO & BUSCA
  // ---------------------------------------------------------------------------
  const homeSections = document.getElementById("homeSections");
  const filteredSection = document.getElementById("filteredSection");
  const filteredGrid = document.getElementById("filteredGrid");
  const filteredTitle = document.getElementById("filteredTitle");

  function showHome() {
    filteredSection.classList.add("hidden");
    homeSections.classList.remove("hidden");
    document.querySelectorAll(".nav-link").forEach((b) => b.classList.toggle("active", b.dataset.filter === "inicio"));
    document.querySelectorAll(".cards-row").forEach(updateRowArrows);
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
    document.getElementById("searchDropdown").classList.add("hidden");
    document.getElementById("searchInput").setAttribute("aria-expanded", "false");
    showHome();
  });

  const searchInput = document.getElementById("searchInput");
  const searchDropdown = document.getElementById("searchDropdown");

  function closeSearchDropdown() {
    searchDropdown.classList.add("hidden");
    searchInput.setAttribute("aria-expanded", "false");
  }

  function renderSearchSuggestions(items, query, loading = false) {
    searchDropdown.replaceChildren();
    const uniqueItems = [];
    const seen = new Set();
    for (const item of items || []) {
      if (!item?.tmdb_id) continue;
      const key = `${item.media_type}:${item.tmdb_id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      uniqueItems.push(item);
      if (uniqueItems.length >= 7) break;
    }

    if (!uniqueItems.length) {
      const message = document.createElement("p");
      message.className = "search-empty";
      message.textContent = loading ? "Buscando no catálogo…" : "Nenhum título encontrado.";
      searchDropdown.appendChild(message);
    } else {
      uniqueItems.forEach((item) => {
        const option = document.createElement("button");
        option.type = "button";
        option.className = "search-suggestion";
        option.setAttribute("role", "option");
        option.setAttribute("aria-selected", "false");
        if (item.capa) {
          const poster = document.createElement("img");
          poster.src = item.capa;
          poster.alt = "";
          poster.loading = "lazy";
          poster.onerror = () => poster.remove();
          option.appendChild(poster);
        } else {
          const poster = document.createElement("span");
          poster.className = "search-suggestion-placeholder";
          poster.textContent = (item.titulo || "A").slice(0, 1).toUpperCase();
          option.appendChild(poster);
        }
        const copy = document.createElement("span");
        copy.className = "search-suggestion-copy";
        const title = document.createElement("span");
        title.className = "search-suggestion-title";
        title.textContent = item.titulo || item.title || "Sem título";
        const meta = document.createElement("span");
        meta.className = "search-suggestion-meta";
        meta.textContent = [item.categoria || "Animação", item.ano || item.formato].filter(Boolean).join(" · ");
        copy.append(title, meta);
        const hint = document.createElement("span");
        hint.className = "search-suggestion-hint";
        hint.textContent = "Abrir";
        option.append(copy, hint);
        option.addEventListener("click", () => {
          searchInput.value = item.titulo || item.title || "";
          closeSearchDropdown();
          openDetails(item);
        });
        searchDropdown.appendChild(option);
      });
    }

    searchDropdown.classList.remove("hidden");
    searchInput.setAttribute("aria-expanded", "true");
  }

  function searchLocalCatalog(query) {
    const normalizedQuery = query.toLocaleLowerCase("pt-BR");
    return catalogPool
      .filter((item) => String(item.titulo || item.title || "").toLocaleLowerCase("pt-BR").includes(normalizedQuery))
      .sort((a, b) => {
        const aStarts = String(a.titulo || "").toLocaleLowerCase("pt-BR").startsWith(normalizedQuery);
        const bStarts = String(b.titulo || "").toLocaleLowerCase("pt-BR").startsWith(normalizedQuery);
        return Number(bStarts) - Number(aStarts);
      });
  }

  let searchTimer = null;
  let searchRequestId = 0;
  searchInput.addEventListener("focus", () => {
    const query = searchInput.value.trim();
    if (query) renderSearchSuggestions(searchLocalCatalog(query), query, true);
  });
  searchInput.addEventListener("input", (e) => {
    clearTimeout(searchTimer);
    const requestId = ++searchRequestId;
    const q = e.target.value.trim();
    if (!q) {
      closeSearchDropdown();
      showHome();
      return;
    }
    const matches = searchLocalCatalog(q);
    renderSearchSuggestions(matches, q, true);
    homeSections.classList.add("hidden");
    filteredSection.classList.remove("hidden");
    filteredTitle.textContent = `Buscando “${q}”…`;
    renderCards(filteredGrid, matches);
    searchTimer = setTimeout(async () => {
      const results = await fetchCatalog({ q });
      if (requestId !== searchRequestId) return;
      filteredTitle.textContent = results.length
        ? `Resultados para “${q}”`
        : `Nenhum resultado para “${q}”`;
      renderCards(filteredGrid, results);
      renderSearchSuggestions(results, q);
    }, 180);
  });

  document.addEventListener("click", (event) => {
    if (!event.target.closest(".search-area")) closeSearchDropdown();
  });

  // ---------------------------------------------------------------------------
  // BOOT
  // ---------------------------------------------------------------------------
  (async () => {
    renderUserHeader();
    initProfileSettings();
    setupCarouselArrows();
    await resolveApiBase();

    const [trending, animes, desenhos, acclaimed, franchises] = await Promise.all([
      fetchCatalog({ curadoria: "semana" }),
      fetchCatalog({ categoria: "anime" }),
      fetchCatalog({ categoria: "desenho" }),
      fetchCatalog({ curadoria: "aclamados" }),
      fetchCatalog({ curadoria: "franquias" }),
    ]);

    const seen = new Set();
    catalogPool = [...trending, ...animes, ...desenhos, ...acclaimed, ...franchises].filter((item) => {
      if (!item) return false;
      const key = `${item.media_type}:${item.tmdb_id}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });

    setHero(trending[0] || animes[0]);
    renderCards(document.getElementById("trendingRow"), trending);
    renderCards(document.getElementById("animesRow"), animes);
    renderCards(document.getElementById("desenhosRow"), desenhos);
    renderCards(document.getElementById("acclaimedRow"), acclaimed);
    renderCards(document.getElementById("franchisesRow"), franchises);
    if (!catalogPool.length) {
      showToast(catalogConfigurationError || "Catálogo indisponível. Verifique a conexão com o backend e as credenciais do TMDB.");
    }
    await loadContinueWatching();
  })();
})();
