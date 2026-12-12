// Troque pela URL pública do seu backend no Render (ex.: https://artbetter-api.onrender.com)
const API_URL = "https://artbetter.onrender.com";
// Chaves do TMDB usadas para catálogo, detalhes e fallback quando o backend está dormindo/offline.
const TMDB_API_KEY = "06a41b8edfccb6e825c9f1e51e26f59a";
const TMDB_READ_TOKEN = "eyJhbGciOiJIUzI1NiJ9.eyJhdWQiOiIwNmE0MWI4ZWRmY2NiNmU4MjVjOWYxZTUxZTI2ZjU5YSIsIm5iZiI6MTc5NjY5NzM0My44LCJzdWIiOiI2YjE3NmNmZjUwODcxNTY5NWMzYmYwODYiLCJzY29wZXMiOlsiYXBpX3JlYWQiXSwidmVyc2lvbiI6MX0.FdEoLMxRu8tnAt_0iBv3Leh1H6aqdngsXVB-p1DKR6o";
const TMDB_BASE_URL = "https://api.themoviedb.org/3";
const TMDB_IMG_W500 = "https://image.tmdb.org/t/p/w500";
const TMDB_IMG_ORIGINAL = "https://image.tmdb.org/t/p/original";

const SESSAO = (() => { try { return JSON.parse(localStorage.getItem("ab_user")); } catch { return null; } })();
if (!localStorage.getItem("ab_token") || !SESSAO) location.replace("login.html");

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const img = (u, size) => (u ? u.replace("/original/", `/${size}/`) : "");

const cache = {};
const mediaKey = (item) => `${item.media_type || "tv"}:${String(item.tmdb_id)}`;
const getMedia = (id, type) => (type ? cache[`${type}:${id}`] : null) || cache[`tv:${id}`] || cache[`movie:${id}`] || cache[id];
let lista = new Set();
let progresso = [];
let catA = [];
let catB = [];
let heroItems = [];
let heroIdx = 0;
let heroTimer = null;
let tab = "inicio";
let buscaToken = 0;
let debounce;

const state = { backendOnline: false };
const FALLBACK = [
  { tmdb_id: 46260, titulo: "Naruto", categoria: "Anime", nota: 8.5, ano: "2002", sinopse: "Naruto Uzumaki, um jovem ninja rejeitado pela vila, sonha em se tornar Hokage e ser reconhecido por todos." },
  { tmdb_id: 1429, titulo: "Attack on Titan", categoria: "Anime", nota: 8.7, ano: "2013", sinopse: "A humanidade vive atrás de muralhas gigantes para escapar dos titãs. Eren jura exterminá-los." },
  { tmdb_id: 85937, titulo: "Demon Slayer", categoria: "Anime", nota: 8.7, ano: "2019", sinopse: "Tanjiro vira caçador de demônios para curar a irmã e vingar sua família." },
  { tmdb_id: 246, titulo: "Avatar: A Lenda de Aang", categoria: "Desenho", nota: 8.7, ano: "2005", sinopse: "Aang, o último mestre dobrador de ar, precisa dominar os quatro elementos para deter a Nação do Fogo." },
  { tmdb_id: 15260, titulo: "Hora de Aventura", categoria: "Desenho", nota: 8.4, ano: "2010", sinopse: "Finn e Jake exploram a Terra de Ooo em aventuras absurdas e cheias de coração." },
  { tmdb_id: 61175, titulo: "Steven Universe", categoria: "Desenho", nota: 8.3, ano: "2013", sinopse: "Steven cresce ao lado das Gemas de Cristal, defendendo a Terra com amor e música." },
].map((i) => ({ ...i, capa: null, banner: null }));

const ls = (k) => { try { return JSON.parse(localStorage.getItem(k) || "[]"); } catch { return []; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
function localProgSave(b) {
  const l = ls("artbetter_progresso").filter((x) => x.tmdb_id !== b.tmdb_id);
  lsSet("artbetter_progresso", [b, ...l].slice(0, 20));
}
function setStatus(on) {
  state.backendOnline = on;
  const el = $("#api-status");
  if (!el) return;
  el.classList.toggle("on", on);
  el.querySelector("em").textContent = on ? "API Online" : "Modo Local";
}

const API_TIMEOUT_MS = 30000;
async function fetchBackend(path, options = {}, { timeoutMs = API_TIMEOUT_MS, reportNetworkFailure = false } = {}) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(API_URL + path, { ...options, signal: controller.signal });
  } catch (error) {
    if (reportNetworkFailure && (error instanceof TypeError || error?.name === "AbortError")) setStatus(false);
    throw error;
  } finally {
    clearTimeout(timeoutId);
  }
}

let pingTimer = null;
async function checkBackendHealth() {
  try {
    const response = await fetchBackend("/ping", {}, { timeoutMs: API_TIMEOUT_MS, reportNetworkFailure: false });
    setStatus(response.ok);
    if (!response.ok) schedulePingRetry();
  } catch {
    setStatus(false);
    schedulePingRetry();
  }
}
function schedulePingRetry() {
  if (pingTimer) return;
  pingTimer = setTimeout(() => {
    pingTimer = null;
    if (!state.backendOnline) checkBackendHealth();
  }, 6000);
}
checkBackendHealth();

async function tmdbGet(path, params = {}) {
  const u = new URL(TMDB_BASE_URL + path);
  u.searchParams.set("language", "pt-BR");
  Object.entries(params).forEach(([k, v]) => u.searchParams.set(k, v));
  const init = {};
  if (TMDB_READ_TOKEN) init.headers = { Authorization: `Bearer ${TMDB_READ_TOKEN}` };
  else u.searchParams.set("api_key", TMDB_API_KEY);
  const r = await fetch(u, init);
  if (!r.ok) throw new Error(r.status);
  return r.json();
}

function tmdbMapear(it, forcedCat) {
  const media_type = it.media_type || (it.title && !it.name ? "movie" : "tv");
  return {
    tmdb_id: String(it.id),
    media_type,
    titulo: it.title || it.name || it.original_title || it.original_name || "",
    sinopse: it.overview || "Sinopse indisponível em português.",
    nota: Number(it.vote_average || 0).toFixed(1),
    ano: (it.release_date || it.first_air_date || "").slice(0, 4),
    capa: it.poster_path ? `${TMDB_IMG_W500}${it.poster_path}` : "",
    banner: it.backdrop_path ? `${TMDB_IMG_ORIGINAL}${it.backdrop_path}` : "",
    categoria: forcedCat || (it.original_language === "ja" ? "Anime" : "Desenho"),
    formato: media_type === "movie" ? "Filme" : "Série",
  };
}

function normalizarCatalogo(data) {
  const items = Array.isArray(data) ? data : (data?.results || data?.items || data?.animes || data?.desenhos || []);
  if (!Array.isArray(items)) return [];
  return items.filter((item) => item && typeof item === "object").map((item) => {
    const id = item.tmdb_id ?? item.id;
    return {
      ...item,
      id: id == null ? "" : String(id),
      tmdb_id: id == null ? "" : String(id),
      imdb_id: item.imdb_id || null,
      media_type: item.media_type || (item.title && !item.name ? "movie" : "tv"),
      titulo: item.titulo || item.title || item.name || "",
      title: item.title || item.titulo || item.name || "",
      capa: item.capa || item.poster || "",
      poster: item.poster || item.capa || "",
      banner: item.banner || item.backdrop || "",
      backdrop: item.backdrop || item.banner || "",
      categoria: item.categoria || "Desenho",
      nota: item.nota ?? item.vote_average ?? 0,
      sinopse: item.sinopse || item.overview || "Sinopse indisponível em português.",
    };
  }).filter((item) => item.tmdb_id);
}

async function catalogoFallback(path) {
  const url = new URL(path, "http://x");
  try {
    const tmdbItems = normalizarCatalogo(await tmdbCatalogo(url));
    if (tmdbItems.length) return tmdbItems;
  } catch {}
  const query = (url.searchParams.get("q") || "").toLocaleLowerCase("pt-BR");
  const category = (url.searchParams.get("categoria") || "").toLocaleLowerCase("pt-BR");
  const localItems = normalizarCatalogo(FALLBACK).filter((item) => {
    const matchesQuery = !query || item.titulo.toLocaleLowerCase("pt-BR").includes(query);
    const matchesCategory = !category || item.categoria.toLocaleLowerCase("pt-BR") === category;
    return matchesQuery && matchesCategory;
  });
  return url.searchParams.get("pagina") === "2" ? localItems.reverse() : localItems;
}

async function tmdbCatalogo(u) {
  const q = (u.searchParams.get("q") || "").trim();
  const cat = (u.searchParams.get("categoria") || "").toLowerCase();
  const pagina = u.searchParams.get("pagina") || "1";
  const curadoria = u.searchParams.get("curadoria") || "";
  if (q) {
    const [p1, p2, cs] = await Promise.all([
      tmdbGet("/search/multi", { query: q, page: 1 }),
      tmdbGet("/search/multi", { query: q, page: 2 }),
      tmdbGet("/search/collection", { query: q }),
    ]);
    let results = [...(p1.results || []), ...(p2.results || [])].filter((x) => ["tv", "movie"].includes(x.media_type) && (x.genre_ids || []).includes(16));
    if (cs.results?.[0]) {
      const c = await tmdbGet(`/collection/${cs.results[0].id}`);
      results = [...(c.parts || []).map((x) => ({ ...x, media_type: "movie" })), ...results];
    }
    const seen = new Set();
    return results.map((x) => tmdbMapear(x)).filter((x) => {
      const k = `${x.media_type}:${x.tmdb_id}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }
  let results = [];
  if (curadoria) {
    if (curadoria === "semana") {
      const d = await tmdbGet("/trending/all/week", { page: pagina });
      results = (d.results || []).filter((x) => ["movie", "tv"].includes(x.media_type) && (x.genre_ids || []).includes(16));
    } else {
      const d = await tmdbGet("/discover/movie", {
        with_genres: curadoria === "franquias" ? "16,12,14" : "16",
        sort_by: curadoria === "franquias" ? "popularity.desc" : "vote_count.desc",
        page: pagina,
      });
      results = (d.results || []).map((x) => ({ ...x, media_type: "movie" }));
    }
  } else {
    const language = cat === "anime" ? { with_original_language: "ja" } : cat === "desenho" ? { without_original_language: "ja" } : {};
    const [tv, movies] = await Promise.all([
      tmdbGet("/discover/tv", { with_genres: 16, sort_by: "popularity.desc", page: pagina, ...language }),
      tmdbGet("/discover/movie", { with_genres: 16, sort_by: "popularity.desc", page: pagina, ...language }),
    ]);
    results = [...(tv.results || []).map((x) => ({ ...x, media_type: "tv" })), ...(movies.results || []).map((x) => ({ ...x, media_type: "movie" }))];
  }
  const seen = new Set();
  return results.map((x) => tmdbMapear(x, cat === "anime" ? "Anime" : cat === "desenho" ? "Desenho" : undefined)).filter((x) => {
    const k = `${x.media_type}:${x.tmdb_id}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

async function tmdbDetalhes(id, mediaType = "tv") {
  const safeType = mediaType === "movie" ? "movie" : "tv";
  const detail = await tmdbGet(`/${safeType}/${encodeURIComponent(id)}`);
  let ext = {};
  try {
    ext = await tmdbGet(`/${safeType}/${encodeURIComponent(id)}/external_ids`);
  } catch {}
  return {
    ...tmdbMapear({ ...detail, media_type: safeType }),
    imdb_id: ext.imdb_id || detail.imdb_id || null,
    belongs_to_collection: detail.belongs_to_collection || null,
    runtime: detail.runtime || (Array.isArray(detail.episode_run_time) ? detail.episode_run_time[0] : 0) || 0,
    temporadas: (detail.seasons || [])
      .filter((s) => Number(s.season_number) > 0 && Number(s.episode_count) > 0)
      .map((s) => ({ numero: Number(s.season_number), nome: s.name || `Temporada ${s.season_number}`, episodios: Number(s.episode_count) })),
  };
}

const temTmdb = () => !!(TMDB_API_KEY || TMDB_READ_TOKEN);

async function offline(path, opts, err) {
  const u = new URL(path, "http://x");
  const m = (opts && opts.method) || "GET";
  const body = opts && opts.body ? JSON.parse(opts.body) : {};
  if (u.pathname === "/api/catalogo") {
    if (temTmdb()) { try { return await tmdbCatalogo(u); } catch {} }
    const q = (u.searchParams.get("q") || "").toLowerCase();
    const cat = u.searchParams.get("categoria");
    let r = u.searchParams.get("pagina") === "2" ? [...FALLBACK].reverse() : FALLBACK;
    if (q) r = r.filter((i) => i.titulo.toLowerCase().includes(q));
    if (cat) r = r.filter((i) => i.categoria === cat);
    return r;
  }
  if (u.pathname === "/api/progresso") {
    if (m === "POST") localProgSave(body);
    return m === "POST" ? { ok: true } : ls("artbetter_progresso");
  }
  if (u.pathname === "/api/lista") {
    let l = ls("ab_lista");
    if (m === "POST") l = [body, ...l.filter((x) => mediaKey(x) !== mediaKey(body))];
    if (m === "DELETE") l = l.filter((x) => mediaKey(x) !== `${u.searchParams.get("media_type") || "tv"}:${u.searchParams.get("tmdb_id")}`);
    if (m !== "GET") lsSet("ab_lista", l);
    return m === "GET" ? l : { ok: true };
  }
  if (u.pathname.startsWith("/api/detalhes/")) {
    const parts = u.pathname.split("/").filter(Boolean);
    const id = parts[parts.length - 1];
    const mediaType = parts.length >= 4 && (parts[2] === "movie" || parts[2] === "tv") ? parts[2] : (u.searchParams.get("type") || "tv");
    if (temTmdb()) { try { return await tmdbDetalhes(id, mediaType); } catch {} }
    const it = FALLBACK.find((i) => String(i.tmdb_id) === String(id)) || getMedia(id, mediaType) || {};
    return { ...it, temporadas: [{ numero: 1, nome: "Temporada 1", episodios: 12 }] };
  }
  throw err;
}

async function api(path, opts) {
  const isCatalog = new URL(path, "http://x").pathname === "/api/catalogo";
  if (isCatalog) {
    try {
      const response = await fetchBackend(path, opts, { timeoutMs: 25000, reportNetworkFailure: false });
      if (!response.ok) throw new Error(`Catálogo respondeu HTTP ${response.status}`);
      const items = normalizarCatalogo(await response.json());
      if (items.length) return items;
    } catch {}
    return catalogoFallback(path);
  }
  let response;
  try {
    response = await fetchBackend(path, opts);
  } catch (error) {
    if (error instanceof TypeError || error?.name === "AbortError") return offline(path, opts, error);
    throw error;
  }
  if (!response.ok) throw new Error(response.status);
  return response.json();
}

const enviar = (path, body, method = "POST") =>
  api(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const lembrar = (items) => items.forEach((i) => (cache[mediaKey(i)] = { ...cache[mediaKey(i)], ...i, media_type: i.media_type || "tv" }));

/* ---------- Componentes ---------- */
function poster(i, top) {
  const key = mediaKey(i);
  const on = lista.has(key);
  const inicial = esc((i.titulo || "?").trim().charAt(0).toUpperCase());
  const rating = notaBadge(i);
  const formato = i.formato || ((i.media_type || "tv") === "movie" ? "Filme" : "Série");
  return `<div class="poster-card${top ? " top10-card-col" : ""}" data-id="${esc(i.tmdb_id)}" data-media-type="${i.media_type || "tv"}">
    <div class="poster poster-art">
      ${i.capa ? `<img loading="lazy" src="${esc(i.capa)}" alt="${esc(i.titulo)}" onerror="this.remove()">` : `<div class="ph" aria-hidden="true">${inicial}</div>`}
      <button type="button" class="fav save-mini ${on ? "on saved" : ""}" data-fav="${esc(i.tmdb_id)}" data-media-type="${i.media_type || "tv"}" aria-label="${on ? "Remover da Minha Lista" : "Adicionar à Minha Lista"}" title="${on ? "Remover da Minha Lista" : "Adicionar à Minha Lista"}">${on ? "✓" : "+"}</button>
    </div>
    <div class="poster-info">
      <div class="poster-title">${esc(i.titulo)}</div>
      <div class="poster-meta-row">${rating}<span class="poster-sub">${rating ? "· " : ""}${esc(i.categoria || "")} · ${esc(formato)}</span></div>
    </div>
  </div>`;
}

function topCard(i, n) {
  return `<div class="top top10-item" data-id="${i.tmdb_id}" data-media-type="${i.media_type || "tv"}"><span class="rank rank-number">${n}</span>${poster(i, true)}</div>`;
}

function menuMarkup(p) {
  const key = mediaKey(p);
  const saved = lista.has(key);
  const progressLabel = p.media_type === "movie" ? "Filme" : `T${p.temporada}:E${String(p.episodio).padStart(2, "0")}`;
  return `<button type="button" class="watched-menu-btn" data-menu-tmdb="${esc(p.tmdb_id)}" data-media-type="${p.media_type || "tv"}" aria-label="Opções da obra" aria-expanded="false" title="Mais opções"><svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="12" cy="5" r="2.2"></circle><circle cx="12" cy="12" r="2.2"></circle><circle cx="12" cy="19" r="2.2"></circle></svg></button><div class="watched-context-menu hidden"><button type="button" class="watched-menu-item" data-action="resume">▶ Continuar ${progressLabel}</button><button type="button" class="watched-menu-item" data-action="favorite">${saved ? "✓ Remover da Minha Lista" : "+ Adicionar à Minha Lista"}</button><button type="button" class="watched-menu-item" data-action="complete">✓ Marcar como concluído</button><button type="button" class="watched-menu-item" data-action="restart">↺ Recomeçar do início</button><button type="button" class="watched-menu-item" data-action="details">ⓘ Detalhes e avaliações</button><div class="menu-divider"></div><button type="button" class="watched-menu-item danger" data-action="remove-watched">✕ Tirar dos assistidos</button></div>`;
}

function contCard(p) {
  const pct = Math.max(0, Math.min(100, p.progresso_percent || 0));
  const src = img(p.banner, "w780") || p.capa;
  const formato = p.media_type === "movie" ? "Filme" : `T${p.temporada}:E${String(p.episodio).padStart(2, "0")}`;
  return `<article class="cont watched-card" data-id="${esc(p.tmdb_id)}" data-media-type="${p.media_type || "tv"}" data-resume="1"><div class="thumb-16-9">${src ? `<img loading="lazy" src="${esc(src)}" alt="${esc(p.titulo)}">` : `<div class="ph">${esc(p.titulo)}</div>`}<div class="info"><div class="t">${esc(p.titulo)}</div><div class="e">${formato} · ${esc(paradaCurta(p))}</div><div class="bar"><i style="width:${pct}%"></i></div></div></div>${menuMarkup(p)}</article>`;
}

const fileira = (titulo, html, id) => `<section class="row"><h2>${titulo}</h2><div class="track row-scroller"${id ? ` id="${id}"` : ""}>${html}</div></section>`;

/* ---------- Carrosséis horizontais ---------- */
const carouselInstances = new Map();

function setupCarouselArrows(scroller) {
  if (!scroller) return;
  const existingUpdate = carouselInstances.get(scroller);
  if (existingUpdate) { existingUpdate(); return; }

  let wrapper = scroller.parentElement;
  if (!wrapper || !wrapper.classList.contains("row-carousel-wrap")) {
    wrapper = document.createElement("div");
    wrapper.className = "row-carousel-wrap";
    scroller.parentNode.insertBefore(wrapper, scroller);
    wrapper.appendChild(scroller);
  }

  let prev = wrapper.querySelector(":scope > .carousel-arrow.prev");
  if (!prev) {
    prev = document.createElement("button");
    prev.type = "button";
    prev.className = "carousel-arrow prev is-hidden";
    prev.setAttribute("aria-label", "Voltar lista");
    prev.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m15 18-6-6 6-6"/></svg>';
  }

  let next = wrapper.querySelector(":scope > .carousel-arrow.next");
  if (!next) {
    next = document.createElement("button");
    next.type = "button";
    next.className = "carousel-arrow next is-hidden";
    next.setAttribute("aria-label", "Avançar lista");
    next.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="m9 18 6-6-6-6"/></svg>';
  }

  wrapper.insertBefore(prev, scroller);
  wrapper.appendChild(next);

  function updateArrowVisibility() {
    const maxScroll = scroller.scrollWidth - scroller.clientWidth;
    if (maxScroll <= 12) {
      prev.classList.add("is-hidden");
      next.classList.add("is-hidden");
      return;
    }
    prev.classList.toggle("is-hidden", scroller.scrollLeft <= 12);
    next.classList.toggle("is-hidden", scroller.scrollLeft >= maxScroll - 12);
  }

  prev.addEventListener("click", () => {
    scroller.scrollBy({ left: -Math.max(320, scroller.clientWidth * 0.78), behavior: "smooth" });
  });
  next.addEventListener("click", () => {
    scroller.scrollBy({ left: Math.max(320, scroller.clientWidth * 0.78), behavior: "smooth" });
  });
  scroller.addEventListener("scroll", updateArrowVisibility, { passive: true });
  const contentObserver = new MutationObserver(updateArrowVisibility);
  contentObserver.observe(scroller, { childList: true });

  carouselInstances.set(scroller, updateArrowVisibility);
  updateArrowVisibility();
  requestAnimationFrame(updateArrowVisibility);
}

window.addEventListener("resize", () => {
  for (const [scroller, update] of carouselInstances) {
    if (!scroller.isConnected) carouselInstances.delete(scroller);
    else update();
  }
});

const carouselDomObserver = new MutationObserver((records) => {
  const newScrollers = new Set();
  records.forEach((record) => record.addedNodes.forEach((node) => {
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    if (node.matches(".row-scroller")) newScrollers.add(node);
    node.querySelectorAll(".row-scroller").forEach((scroller) => newScrollers.add(scroller));
  }));
  for (const [scroller] of carouselInstances) {
    if (!scroller.isConnected) carouselInstances.delete(scroller);
  }
  newScrollers.forEach(setupCarouselArrows);
});
carouselDomObserver.observe($("#view"), { childList: true, subtree: true });

/* ---------- Views ---------- */
function setView(html, rows) {
  const v = $("#view");
  v.className = rows ? "rows" : "";
  v.innerHTML = html;
  for (const [scroller] of carouselInstances) {
    if (!scroller.isConnected) carouselInstances.delete(scroller);
  }
  v.querySelectorAll(".row-scroller").forEach(setupCarouselArrows);
}

function buildRows() {
  let html = "";
  const andamento = progresso.filter((p) => (p.progresso_percent || 0) < 90);
  const continuarAssistindo = andamento.length > 0
    ? fileira("Continuar Assistindo", andamento.map(contCard).join(""), "continueRow")
    : "";
  html += continuarAssistindo;
  html += fileira("Top 10 no ARTBETTER", catA.slice(0, 10).map((i, n) => topCard(i, n + 1)).join(""), "top10Row");
  html += fileira("Animes &amp; Desenhos em Alta", catB.map(poster).join(""), "catalogRow");
  setView(html, true);
}

function showGrid(titulo, items, vazio) {
  $("#hero").hidden = true;
  stopHero();
  setView(`<h2 class="gtitle">${titulo}</h2>` + (items.length ? `<div class="grid">${items.map(poster).join("")}</div>` : `<p class="vazio">${vazio}</p>`), false);
}

async function setTab(t, { preserveSearch = false } = {}) {
  tab = t;
  if (!preserveSearch) {
    $("#searchInput").value = "";
    $("#searchClearBtn").classList.add("hidden");
    hideSearchDropdown();
  }
  $$(".tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === t));
  window.scrollTo({ top: 0 });
  try {
    if (t === "inicio") return await loadInicio();
    if (t === "lista") {
      let l = [];
      try {
        l = await api("/api/lista");
      } catch {
        l = ls("ab_lista");
      }
      if (!Array.isArray(l) || !l.length) l = ls("ab_lista");
      lembrar(l);
      lista = new Set(l.map((i) => mediaKey(i)));
      return showGrid("Minha Lista", l, "Sua lista está vazia. Toque no + de uma obra para salvar.");
    }
    if (t === "watched") { progresso = await carregarProgresso(); lembrar(progresso); return renderWatched(); }
    const cat = t === "animes" ? "Anime" : "Desenho";
    const items = await api(`/api/catalogo?categoria=${cat}`);
    lembrar(items);
    showGrid(t === "animes" ? "Animes" : "Desenhos", items, "Nenhuma obra encontrada nesta categoria.");
  } catch {
    showGrid("Não foi possível carregar", [], "Verifique se o backend está no ar e se API_URL aponta para ele.");
  }
}

/* ---------- Hero ---------- */
function showHero(i, animar) {
  const it = heroItems[i];
  if (!it) return;
  const hero = $("#hero");
  const aplicar = () => {
    const movie = it.media_type === "movie";
    const saved = lista.has(mediaKey(it));
    const formato = it.formato || (movie ? "Filme" : "Série");
    $("#hero-bg").style.backgroundImage = it.banner ? `url(${img(it.banner, "w1280")})` : "linear-gradient(135deg,#1b1f2c,#0B0C10 70%)";
    $("#hero-content").innerHTML = `<div class="badges"><span class="badge sim">${esc(it.categoria || "Animação")}</span><span class="badge">${esc(formato)}</span></div><h1>${esc(it.titulo)}</h1><div class="badges" style="margin-bottom:12px"><span class="nota"><span data-nota="${esc(it.tmdb_id)}"><i class="star">★</i> ${Number(it.nota || 0).toFixed(1)}</span> · ${esc(it.categoria || "")} · ${esc(formato)}${it.ano ? ` · ${esc(it.ano)}` : ""}</span></div><p>${esc(it.sinopse || "Sem sinopse disponível.")}</p><div class="actions"><button class="btn btn-p btn-primary" id="h-play">▶ ${movie ? "Assistir filme completo" : "Assistir T1 E01"}</button><button class="btn btn-s btn-secondary" id="h-fav">${saved ? "✓ Na Minha Lista" : "+ Minha Lista"}</button></div>`;
    $("#h-play").onclick = () => openModal(it, { autoplay: true });
    $("#h-fav").onclick = () => toggleFav(it.tmdb_id, it.media_type || "tv");
    $("#h-fav").classList.toggle("salvo", saved);
    hero.classList.remove("swap");
  };
  if (animar) { hero.classList.add("swap"); setTimeout(aplicar, 250); } else aplicar();
}

function startHero() {
  stopHero();
  heroTimer = setInterval(() => { heroIdx = (heroIdx + 1) % heroItems.length; showHero(heroIdx, true); }, 9000);
}
function stopHero() { clearInterval(heroTimer); heroTimer = null; }

async function loadInicio() {
  const [a, b, p] = await Promise.all([
    api("/api/catalogo"),
    api("/api/catalogo?pagina=2"),
    carregarProgresso(),
  ]);
  catA = normalizarCatalogo(a);
  catB = normalizarCatalogo(b);
  progresso = p;
  lembrar(catA);
  lembrar(catB);
  lembrar(p.map((x) => ({ ...x })));
  heroItems = catA.slice(0, 5);
  heroIdx = 0;
  $("#hero").hidden = false;
  showHero(0, false);
  if (heroItems.length > 1) startHero();
  buildRows();
}

/* ---------- Favoritos ---------- */
async function toggleFav(id, type = "tv") {
  const normalizedId = String(id);
  const mediaType = type === "movie" ? "movie" : "tv";
  const key = `${mediaType}:${normalizedId}`;
  const item = getMedia(normalizedId, mediaType);
  if (!item) return;

  const removing = lista.has(key);
  let localLista = ls("ab_lista");

  if (removing) {
    lista.delete(key);
    localLista = localLista.filter((x) => mediaKey(x) !== key);
    lsSet("ab_lista", localLista);
    fetchBackend(`/api/lista/${encodeURIComponent(normalizedId)}?media_type=${encodeURIComponent(mediaType)}`, { method: "DELETE" }, { reportNetworkFailure: false })
      .then((res) => {
        if (res.status === 404 || res.status === 405) {
          return fetchBackend(`/api/lista?tmdb_id=${encodeURIComponent(normalizedId)}&media_type=${encodeURIComponent(mediaType)}`, { method: "DELETE" }, { reportNetworkFailure: false });
        }
      })
      .catch(() => {});
  } else {
    const payload = { ...item, tmdb_id: normalizedId, media_type: mediaType };
    lista.add(key);
    localLista = [payload, ...localLista.filter((x) => mediaKey(x) !== key)];
    lsSet("ab_lista", localLista);
    fetchBackend("/api/lista", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }, { reportNetworkFailure: false }).catch(() => {});
  }

  const saved = lista.has(key);
  $$(`[data-fav="${normalizedId}"][data-media-type="${mediaType}"]`).forEach((button) => {
    button.classList.toggle("on", saved);
    button.classList.toggle("saved", saved);
    button.textContent = saved ? "✓" : "+";
    button.setAttribute("aria-label", saved ? "Remover da Minha Lista" : "Adicionar à Minha Lista");
    button.title = saved ? "Remover da Minha Lista" : "Adicionar à Minha Lista";
  });
  if (!$("#hero").hidden && heroItems[heroIdx] && mediaKey(heroItems[heroIdx]) === key) {
    $("#h-fav").textContent = saved ? "✓ Na Minha Lista" : "+ Minha Lista";
    $("#h-fav").classList.toggle("salvo", saved);
  }
  if (cur && mediaKey(cur) === key) {
    $("#m-fav").textContent = saved ? "✓ Na Minha Lista" : "+ Minha Lista";
    $("#m-fav").classList.toggle("salvo", saved);
  }
  if (tab === "lista") await setTab("lista");
  else if (tab === "watched") renderWatched();
  else if (tab === "inicio") buildRows();
}

/* ---------- Modal & Player ---------- */
const modal = $("#modal");
const video = $("#video");
const playerStage = $(".player-stage");
let cur = null, hls = null, sources = [], filtro = "todos", pend = null, lastSave = 0, now = { t: 1, e: 1 }, eps = {};

const setHint = (t) => ($("#hint").textContent = t || "");

function normalizarDetalhes(raw, item) {
  const mediaType = (raw.media_type || item.media_type) === "movie" ? "movie" : "tv";
  const rawTemps = Array.isArray(raw.temporadas)
    ? raw.temporadas
    : Array.isArray(raw.seasons)
      ? raw.seasons.filter((s) => Number(s.season_number ?? s.numero) > 0)
      : [];
  const temporadas = rawTemps
    .map((s, idx) => {
      const numero = Number(s.numero ?? s.season_number ?? idx + 1);
      const epCount = Array.isArray(s.episodios)
        ? s.episodios.length
        : Array.isArray(s.episodes)
          ? s.episodes.length
          : Number(s.episodios ?? s.episode_count ?? 0);
      return {
        numero,
        nome: s.nome || s.name || `Temporada ${numero}`,
        episodios: epCount,
      };
    })
    .filter((s) => s.numero > 0 && s.episodios > 0);

  if (mediaType !== "movie" && !temporadas.length) {
    temporadas.push({ numero: 1, nome: "Temporada 1", episodios: 12 });
  }

  return {
    ...item,
    ...raw,
    tmdb_id: String(raw.tmdb_id ?? item.tmdb_id),
    imdb_id: raw.imdb_id || item.imdb_id || null,
    media_type: mediaType,
    titulo: raw.titulo || raw.title || raw.name || item.titulo || "",
    sinopse: raw.sinopse || raw.overview || item.sinopse || "Sinopse indisponível em português.",
    nota: raw.nota ?? raw.vote_average ?? item.nota ?? 0,
    runtime: Number(raw.runtime || item.runtime || 0),
    belongs_to_collection: raw.belongs_to_collection || item.belongs_to_collection || null,
    temporadas,
  };
}

async function carregarDetalhes(item) {
  const mediaType = item.media_type === "movie" ? "movie" : "tv";
  const id = String(item.tmdb_id);
  const candidatos = [
    `/api/detalhes/${encodeURIComponent(mediaType)}/${encodeURIComponent(id)}`,
    `/api/detalhes/${encodeURIComponent(id)}?type=${encodeURIComponent(mediaType)}`,
  ];
  for (const rota of candidatos) {
    try {
      const response = await fetchBackend(rota, {}, { timeoutMs: 12000, reportNetworkFailure: false });
      if (response.ok) {
        const data = await response.json();
        if (data && (Array.isArray(data.temporadas) || Array.isArray(data.seasons) || mediaType === "movie" || data.titulo || data.title)) {
          return normalizarDetalhes(data, item);
        }
      }
    } catch {}
  }
  if (temTmdb()) {
    try {
      const tmdbData = await tmdbDetalhes(id, mediaType);
      return normalizarDetalhes(tmdbData, item);
    } catch {}
  }
  const localItem = getMedia(id, mediaType) || FALLBACK.find((x) => String(x.tmdb_id) === id) || item;
  return normalizarDetalhes({ ...localItem, temporadas: [{ numero: 1, nome: "Temporada 1", episodios: 12 }] }, item);
}

async function openModal(item, opts = {}) {
  item = { ...item, media_type: item.media_type || "tv" };
  cur = item;
  sugestao = !!opts.sugestao;
  now = { t: 1, e: 1 };
  pend = null;
  sources = [];
  eps = {};
  setHint("");
  $("#m-sources").innerHTML = "";
  $("#m-status").textContent = "Carregando temporadas e episódios...";
  $("#m-title").textContent = item.titulo;
  setSinopse(item.sinopse);
  $("#episodeNow").textContent = item.media_type === "movie" ? "Filme completo" : "Carregando episódios...";
  resetFormAv();
  renderReviews();
  syncAv(item.tmdb_id);
  renderModalBadges(item);
  const savedInList = lista.has(mediaKey(item));
  $("#m-fav").textContent = savedInList ? "✓ Na Minha Lista" : "+ Minha Lista";
  $("#m-fav").classList.toggle("salvo", savedInList);
  $("#m-season").innerHTML = "";
  $("#modalEpisodes").innerHTML = "";
  $("#relatedSection").classList.add("hidden");
  modal.classList.add("open");
  modal.setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";

  const det = await carregarDetalhes(item);
  if (cur !== item) return;

  cur = { ...item, ...det };
  cache[mediaKey(cur)] = cur;
  if (det.sinopse) setSinopse(det.sinopse);
  renderModalBadges(cur);

  det.temporadas.forEach((s) => {
    eps[s.numero] = s.episodios;
  });

  $("#m-season").hidden = cur.media_type === "movie";
  if (cur.media_type === "movie") {
    $("#m-season").closest(".row-ctrl").classList.add("movie-controls");
    const duracaoMin = Number(det.runtime) || 90;
    $("#modalEpisodes").innerHTML = `<button class="ep movie-play active" data-ep="1">▶ Filme Completo · ${duracaoMin} min</button>`;
  } else {
    $("#m-season").closest(".row-ctrl").classList.remove("movie-controls");
    $("#m-season").innerHTML = det.temporadas
      .map((s) => `<option value="${s.numero}">${esc(s.nome || "Temporada " + s.numero)}</option>`)
      .join("");
    if (!det.temporadas.length) {
      $("#m-status").textContent = "Esta obra ainda não tem episódios cadastrados.";
      return;
    }
  }

  const saved = lerJSON(PROG_KEY, []).find((x) => mediaKey(x) === mediaKey(cur)) || progresso.find((x) => mediaKey(x) === mediaKey(cur));
  if ((opts.resume || opts.restart) && saved) {
    const p = normProg(saved);
    now = { t: eps[p.temporada] ? p.temporada : det.temporadas[0].numero, e: p.episodio || 1 };
    pend = opts.restart ? 0 : p.tempo_segundos;
  } else if (cur.media_type === "tv") {
    now = { t: det.temporadas[0].numero, e: 1 };
  }

  if (cur.media_type === "tv") {
    $("#m-season").value = String(now.t);
    renderEps();
  }

  const shouldAutoplay = !!(opts.autoplay || opts.resume || opts.restart);
  epLabel(shouldAutoplay ? "Assistindo" : "Selecionado");
  loadRelated(cur, det).catch(() => {});
  playEpisode(now.t, now.e, shouldAutoplay);
}

async function loadRelated(item, det) {
  let parts = [];
  if (det.belongs_to_collection?.id) {
    const c = await tmdbGet(`/collection/${det.belongs_to_collection.id}`);
    parts = (c.parts || []).map((x) => tmdbMapear({ ...x, media_type: "movie" }));
  }
  const r = await tmdbGet(`/${item.media_type}/${item.tmdb_id}/recommendations`);
  const rec = (r.results || [])
    .filter((x) => (x.genre_ids || []).includes(16))
    .map((x) => tmdbMapear({ ...x, media_type: x.media_type || item.media_type }));
  const all = [...parts, ...rec];
  const seen = new Set();
  const unique = all.filter((x) => {
    const k = mediaKey(x);
    if (seen.has(k) || k === mediaKey(item)) return false;
    seen.add(k);
    return true;
  });
  lembrar(unique);
  $("#relatedTrack").innerHTML = unique
    .map((x) => `<button class="related-card" data-related="${esc(x.tmdb_id)}" data-media-type="${x.media_type}">${x.capa ? `<img src="${esc(x.capa)}" alt="">` : ""}<span>${esc(x.titulo)}</span></button>`)
    .join("");
  $("#relatedSection").classList.toggle("hidden", !unique.length);
}

function renderEps() {
  if (cur?.media_type === "movie") return;
  const n = eps[now.t] || 0;
  $("#modalEpisodes").innerHTML = Array.from({ length: n }, (_, k) => k + 1)
    .map((e) => `<button class="ep ${e === now.e ? "active" : ""}" data-ep="${e}">${String(e).padStart(2, "0")}</button>`)
    .join("");
}

function buildFallbackStreams(item, t, e) {
  const filme = item.media_type === "movie";
  const id = encodeURIComponent(String(item.tmdb_id));
  const imdb = item.imdb_id ? encodeURIComponent(String(item.imdb_id)) : "";
  const titulo = filme ? `${item.titulo} · Filme Completo` : `${item.titulo} · T${t}:E${pad2(e)}`;
  const nova = (grupo, nome, url, idioma) => ({ grupo, player: grupo, nome, titulo, descricao: "Embed HTTPS sem pop-ups", url, tipo: "embed", qualidade: "HD", idioma });
  const lista = [];
  if (filme) {
    if (imdb) {
      lista.push(nova(1, "Player 1 · SuperFlix (PT-BR)", `https://superflixapi.dev/filme/${imdb}`, "Dublado"));
      lista.push(nova(1, "Player 1 · WarezCDN (PT-BR)", `https://embed.warezcdn.link/filme/${imdb}`, "Dublado"));
    }
    lista.push(nova(2, "Player 2 · VidSrc HD", `https://vidsrc.cc/v2/embed/movie/${id}`, "Legendado"));
    lista.push(nova(3, "Player 3 · Embed.su", `https://embed.su/embed/movie/${id}`, "Legendado"));
    lista.push(nova(3, "Player 3 · AutoEmbed", `https://player.autoembed.cc/embed/movie/${id}`, "Legendado"));
  } else {
    lista.push(nova(1, "Player 1 · SuperFlix (PT-BR)", `https://superflixapi.dev/serie/${id}/${t}/${e}`, "Dublado"));
    if (imdb) lista.push(nova(1, "Player 1 · WarezCDN (PT-BR)", `https://embed.warezcdn.link/serie/${imdb}/${t}/${e}`, "Dublado"));
    lista.push(nova(2, "Player 2 · VidSrc HD", `https://vidsrc.cc/v2/embed/tv/${id}/${t}/${e}`, "Legendado"));
    lista.push(nova(3, "Player 3 · Embed.su", `https://embed.su/embed/tv/${id}/${t}/${e}`, "Legendado"));
    lista.push(nova(3, "Player 3 · AutoEmbed", `https://player.autoembed.cc/embed/tv/${id}/${t}/${e}`, "Legendado"));
  }
  return lista;
}

async function playEpisode(t, e, autoPlay = true) {
  if (!cur) return;
  const targetItem = cur;
  if (autoPlay) save();
  now = { t, e };
  epLabel(autoPlay ? "Assistindo" : "Selecionado");
  renderEps();
  stopMedia();
  if (autoPlay) save("inicio");
  sources = [];
  statusFonte = {};
  fonteAtual = -1;
  setHint("");
  $("#m-sources").innerHTML = "";
  $("#m-status").textContent = "Buscando fontes...";

  if (!targetItem.imdb_id && temTmdb()) {
    try {
      const ext = await tmdbGet(`/${targetItem.media_type === "movie" ? "movie" : "tv"}/${encodeURIComponent(targetItem.tmdb_id)}/external_ids`);
      if (ext?.imdb_id) {
        targetItem.imdb_id = ext.imdb_id;
        cache[mediaKey(targetItem)] = targetItem;
      }
    } catch {}
  }

  const query = new URLSearchParams({ type: targetItem.media_type || "tv", titulo: targetItem.titulo || "" });
  if (targetItem.imdb_id) query.set("imdb_id", targetItem.imdb_id);
  const buscar = async (rota) => {
    try {
      const response = await fetchBackend(`${rota}/${encodeURIComponent(targetItem.tmdb_id)}/${t}/${e}?${query.toString()}`, {}, { timeoutMs: 18000, reportNetworkFailure: false });
      if (!response.ok) return [];
      const r = await response.json();
      return Array.isArray(r?.streams) ? r.streams : [];
    } catch { return []; }
  };
  const [streamsAssistir, streamsFontes] = await Promise.all([buscar("/api/assistir"), buscar("/api/fontes")]);
  const backendStreams = [...streamsAssistir, ...streamsFontes];

  if (cur !== targetItem) return;

  const fallbackStreams = buildFallbackStreams(targetItem, t, e);
  const seenUrls = new Set();
  sources = [...backendStreams, ...fallbackStreams].filter((s) => {
    if (!s || (!s.url && !s.infoHash)) return false;
    const key = s.url || `${s.infoHash}:${s.fileIdx ?? 0}`;
    if (seenUrls.has(key)) return false;
    seenUrls.add(key);
    return true;
  });

  if (!sources.length) {
    $("#m-status").textContent = "Não foi possível obter fontes. Confira se o backend está online e o ADDON_URL configurado.";
    return;
  }
  if (!sources.some((s) => grupoFonte(s) === playerAtivo)) playerAtivo = [1, 2, 3].find((p) => sources.some((s) => grupoFonte(s) === p)) || playerAtivo;
  renderSources(autoPlay);
}

function idiomaFonte(stream) {
  const texto = [stream.idioma, stream.categoria, stream.nome, stream.titulo, stream.descricao]
    .filter(Boolean).join(" ").toLowerCase();
  return /pt[- ]?br|dubl\w*|dual|\bpor\b|portugu[eã]s/.test(texto) ? "Dublado" : "Legendado";
}

/* ---------- Servidores, proxy HTTPS e fallback automático ---------- */
const SANDBOX_EMBED = "allow-scripts allow-same-origin allow-forms allow-presentation";
let playerAtivo = 1, playToken = 0, videoFalha = null, fonteAtual = -1, statusFonte = {}, timerFonte = null;

const ehP2P = (s) => s.tipo === "p2p" || Boolean(s.infoHash);
const ehEmbed = (s) => {
  if (ehP2P(s)) return false;
  const url = String(s.url || "");
  const direto = s.tipo === "hls" || s.tipo === "mp4" || s.tipo === "direto" || /\.(m3u8|mp4|mkv|webm)(\?|$)/i.test(url);
  return s.tipo === "embed" || !direto;
};
const tipoFonte = (s) => (ehP2P(s) ? "P2P" : ehEmbed(s) ? "EMBED" : "DIRETO");
const prioridadeFonte = (s) => (ehP2P(s) ? 2 : ehEmbed(s) ? 1 : 0);

const NOMES_PLAYER = { 1: "Player 1 · PT-BR", 2: "Player 2 · Legendado", 3: "Player 3 · Alternativo" };
const grupoFonte = (s) => {
  const g = Number(s.grupo);
  if (g >= 1 && g <= 3) return g;
  if (idiomaFonte(s) === "Dublado") return 1;
  return ehEmbed(s) ? 3 : 2;
};
const fontesDoPlayer = (p) =>
  sources.map((s, i) => ({ s, i })).filter((x) => grupoFonte(x.s) === p)
    .sort((a, b) => prioridadeFonte(a.s) - prioridadeFonte(b.s));
const visiveis = () => fontesDoPlayer(playerAtivo).filter((x) => filtro === "todos" || idiomaFonte(x.s) === filtro);

function syncPlayerButtons() {
  $$("#playerSwitch [data-player]").forEach((b) => {
    const p = Number(b.dataset.player);
    b.classList.toggle("active", p === playerAtivo);
    b.querySelector("small").textContent = sources.length ? `(${sources.filter((s) => grupoFonte(s) === p).length})` : "";
  });
}

function pintarFontes() {
  const v = visiveis();
  $("#m-sources").innerHTML = v.length ? `<div class="src-group"><h4>${NOMES_PLAYER[playerAtivo]} <small>${v.length} servidor(es)</small></h4>${v.map(({ s, i }) => {
    const st = statusFonte[i] || "";
    const rotulo = { ok: "TOCANDO", tentando: "TENTANDO…", falhou: "FALHOU" }[st] || "";
    return `<button type="button" class="src${i === fonteAtual ? " active" : ""}${st ? ` st-${st}` : ""}" data-src="${i}">
      <span class="badge ${ehP2P(s) ? "" : "sim"}">${tipoFonte(s)}</span>
      <span class="badge">${esc(idiomaFonte(s).toUpperCase())}</span>
      <span class="badge">${esc(s.qualidade || "HD")}</span>
      <span class="txt">${esc(s.nome || s.titulo || s.descricao || "Fonte de vídeo")}</span>
      ${rotulo ? `<span class="badge src-state">${rotulo}</span>` : ""}
    </button>`;
  }).join("")}</div>` : "";
}

function renderSources(auto) {
  syncPlayerButtons();
  const v = visiveis();
  $("#m-status").textContent = v.length
    ? `${NOMES_PLAYER[playerAtivo]} · ${v.length} servidor(es) para ${cur?.media_type === "movie" ? "Filme" : `T${now.t} E${String(now.e).padStart(2, "0")}`}`
    : "Nenhum servidor neste player. Escolha outro player.";
  pintarFontes();
  if (auto && v.length) playSource(v[0].i);
}

function stopMedia() {
  playToken++;
  clearTimeout(timerFonte);
  videoFalha = null;
  if (hls) { hls.destroy(); hls = null; }
  const embedFrame = playerStage.querySelector("iframe[data-embed-player]");
  if (embedFrame) {
    embedFrame.src = "about:blank";
    embedFrame.remove();
  }
  video.hidden = false;
  video.pause();
  video.removeAttribute("src");
  video.load();
}

function proximaFonte(motivo) {
  clearTimeout(timerFonte);
  if (fonteAtual >= 0) statusFonte[fonteAtual] = "falhou";
  const ordem = [playerAtivo, ...[1, 2, 3].filter((p) => p !== playerAtivo)];
  for (const p of ordem) {
    const prox = fontesDoPlayer(p).find((x) => statusFonte[x.i] !== "falhou" && x.i !== fonteAtual);
    if (!prox) continue;
    const trocou = p !== playerAtivo;
    playerAtivo = p;
    syncPlayerButtons();
    playSource(prox.i, { hint: `${motivo} ${trocou ? `Trocando para o ${NOMES_PLAYER[p]}…` : "Tentando o próximo servidor…"}` });
    return;
  }
  stopMedia();
  pintarFontes();
  setHint(`${motivo} Todos os servidores falharam. Tente outro episódio ou volte mais tarde.`);
}

async function urlViaProxy(s) {
  if (s.proxy_url) return /^https?:/i.test(s.proxy_url) ? s.proxy_url : API_URL + s.proxy_url;
  try {
    const r = await fetchBackend(`/api/proxy-sign?url=${encodeURIComponent(s.url)}`, { headers: { Authorization: `Bearer ${localStorage.getItem("ab_token") || ""}` } }, { timeoutMs: 15000, reportNetworkFailure: false });
    if (!r.ok) return null;
    const d = await r.json();
    return d.proxy_url ? API_URL + d.proxy_url : null;
  } catch { return null; }
}

function montarEmbed(s, i, token) {
  video.hidden = true;
  const frame = document.createElement("iframe");
  frame.dataset.embedPlayer = "true";
  frame.title = s.nome || s.titulo || "Player";
  frame.setAttribute("sandbox", SANDBOX_EMBED);
  frame.setAttribute("referrerpolicy", "no-referrer");
  frame.allow = "autoplay; encrypted-media; picture-in-picture; fullscreen";
  frame.allowFullscreen = true;
  frame.style.cssText = "display:block;width:100%;height:100%;min-height:240px;aspect-ratio:16/9;border:0;background:#000";
  frame.addEventListener("load", () => {
    if (token !== playToken) return;
    clearTimeout(timerFonte);
    statusFonte[i] = "ok";
    pintarFontes();
  });
  frame.src = s.url;
  playerStage.appendChild(frame);
  timerFonte = setTimeout(() => { if (token === playToken && statusFonte[i] === "tentando") proximaFonte("O servidor não respondeu."); }, 15000);
}

function tocarDireto(s, alvo, i, token, viaProxy) {
  let tratado = false;
  const falhar = (motivo) => {
    if (tratado || token !== playToken) return;
    tratado = true;
    if (!viaProxy && !s.jaTentouProxy) {
      s.jaTentouProxy = true;
      playSource(i, { viaProxy: true, hint: "Tentando esta fonte via proxy HTTPS…" });
      return;
    }
    proximaFonte(motivo);
  };
  videoFalha = falhar;
  const hls_ = /\.m3u8(\?|$)/i.test(String(s.url || "")) || s.tipo === "hls";
  if (hls_ && window.Hls && Hls.isSupported()) {
    hls = new Hls();
    hls.loadSource(alvo);
    hls.attachMedia(video);
    hls.on(Hls.Events.ERROR, (_, d) => { if (d.fatal) falhar("Falha ao carregar o stream."); });
  } else {
    video.src = alvo;
  }
  timerFonte = setTimeout(() => falhar("Esta fonte demorou demais para responder."), 20000);
  video.play().catch(() => {});
}

async function playSource(i, opts = {}) {
  const s = sources[i];
  if (!s) return;
  stopMedia();
  const token = ++playToken;
  fonteAtual = i;
  statusFonte[i] = "tentando";
  pintarFontes();
  setHint(opts.hint || "");
  epLabel("Assistindo");

  if (ehEmbed(s)) {
    if (!opts.hint) setHint("Embed de terceiros: pop-ups e redirecionamentos estão bloqueados. Se não iniciar, use “Próximo servidor”.");
    montarEmbed(s, i, token);
    return;
  }
  if (ehP2P(s)) {
    let tratado = false;
    videoFalha = (m) => { if (!tratado && token === playToken) { tratado = true; proximaFonte(m); } };
    video.src = `http://127.0.0.1:11470/${s.infoHash}/${s.fileIdx ?? 0}`;
    setHint("Fonte P2P: mantenha o Stremio Desktop aberto neste computador para reproduzir.");
    timerFonte = setTimeout(() => videoFalha("Stremio Desktop não respondeu."), 20000);
    video.play().catch(() => {});
    return;
  }
  let alvo = String(s.url || "");
  const precisaProxy = location.protocol === "https:" && /^http:\/\//i.test(alvo);
  const viaProxy = precisaProxy || Boolean(opts.viaProxy);
  if (viaProxy) {
    alvo = await urlViaProxy(s);
    if (token !== playToken) return;
    if (!alvo) { proximaFonte("Não foi possível converter esta fonte para HTTPS."); return; }
  }
  tocarDireto(s, alvo, i, token, viaProxy);
  if (viaProxy && !opts.hint) setHint("Reproduzindo via proxy HTTPS do ARTBETTER.");
}

function save(modo) {
  if (!cur) return;
  const carregado = video.readyState > 0;
  if (!carregado && modo !== "inicio") return;
  let dur = isFinite(video.duration) && video.duration > 0 ? Math.floor(video.duration) : 1440;
  let tempo = modo === true ? dur : carregado ? Math.floor(video.currentTime) : 0;
  let pct = Math.max(5, Math.min(100, Math.round((tempo / dur) * 100)));
  if (modo === "inicio") {
    const ant = lerJSON(PROG_KEY, []).find((x) => x.tmdb_id === cur.tmdb_id && Number(x.temporada) === now.t && Number(x.episodio) === now.e);
    if (ant) { const n = normProg(ant); tempo = n.tempo_segundos; dur = n.duracao_segundos; pct = Math.max(5, n.progresso_percent); }
  }
  const e = {
    tmdb_id: cur.tmdb_id, media_type: cur.media_type || "tv", titulo: cur.titulo, capa: cur.capa, banner: cur.banner, categoria: cur.categoria,
    temporada: now.t, episodio: now.e, tempo_segundos: tempo, duracao_segundos: dur,
    progresso_percent: pct, atualizado_em: new Date().toISOString(),
  };
  gravarProg(e);
  if (state.backendOnline) {
    try {
      fetchBackend("/api/progresso", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(e) }).catch(() => {});
    } catch {}
  }
}

video.addEventListener("loadedmetadata", () => {
  if (pend > 0 && pend < video.duration - 5) video.currentTime = pend;
  pend = null;
});
video.addEventListener("timeupdate", () => { if (Date.now() - lastSave > 5000) { lastSave = Date.now(); save(); } });
video.addEventListener("pause", () => save());
video.addEventListener("ended", () => save(true));
video.addEventListener("playing", () => {
  if (!video.getAttribute("src")) return;
  clearTimeout(timerFonte);
  if (fonteAtual >= 0 && statusFonte[fonteAtual] !== "ok") { statusFonte[fonteAtual] = "ok"; pintarFontes(); }
});
video.addEventListener("loadeddata", () => clearTimeout(timerFonte));
video.addEventListener("error", () => {
  if (!video.getAttribute("src") || typeof videoFalha !== "function") return;
  videoFalha(video.src.startsWith("http://127.0.0.1") ? "Stremio Desktop não encontrado. Abra o aplicativo." : "Erro ao reproduzir esta fonte.");
});
$("#playerSwitch").addEventListener("click", (e) => {
  const b = e.target.closest("[data-player]");
  if (!b) return;
  playerAtivo = Number(b.dataset.player);
  renderSources(sources.length > 0);
});
$("#m-next-source").addEventListener("click", () => {
  if (!sources.length) return;
  if (fonteAtual < 0) return renderSources(true);
  proximaFonte("Você pulou para o próximo servidor.");
});

async function closeModal() {
  save();
  stopMedia();
  modal.classList.remove("open");
  modal.setAttribute("aria-hidden", "true");
  document.body.style.overflow = "";
  cur = null;
  try {
    progresso = await carregarProgresso();
    lembrar(progresso);
    if (!$("#searchInput").value) { if (tab === "inicio") buildRows(); else if (tab === "watched") renderWatched(); }
  } catch {}
}

/* ---------- Eventos ---------- */
document.addEventListener("click", (ev) => {
  const mb = ev.target.closest("[data-menu-tmdb]");
  if (mb) {
    ev.stopPropagation();
    const card = mb.closest(".watched-card");
    const open = !card.classList.contains("card-menu-open");
    document.querySelectorAll(".card-menu-open").forEach((c) => {
      c.classList.remove("card-menu-open");
      c.querySelector(".watched-context-menu")?.classList.add("hidden");
      c.querySelector("[data-menu-tmdb]")?.setAttribute("aria-expanded", "false");
    });
    if (open) {
      card.classList.add("card-menu-open");
      mb.setAttribute("aria-expanded", "true");
      card.querySelector(".watched-context-menu").classList.remove("hidden");
    }
    return;
  }
  const act = ev.target.closest("[data-action]");
  if (act) {
    ev.stopPropagation();
    const c = act.closest(".watched-card");
    const id = String(c.dataset.id);
    const type = c.dataset.mediaType || "tv";
    const item = getMedia(id, type) || progresso.find((x) => mediaKey(x) === `${type}:${id}`);
    c.classList.remove("card-menu-open");
    c.querySelector(".watched-context-menu")?.classList.add("hidden");
    if (item) {
      switch (act.dataset.action) {
        case "resume": openModal(item, { resume: true }); break;
        case "favorite": toggleFav(id, type); break;
        case "complete": {
          const done = { ...item, progresso_percent: 100, tempo_segundos: item.duracao_segundos || 1440, atualizado_em: new Date().toISOString() };
          gravarProg(done);
          progresso = [done, ...progresso.filter((x) => mediaKey(x) !== mediaKey(done))];
          enviar("/api/progresso", done).catch(() => {});
          tab === "watched" ? renderWatched() : buildRows();
          break;
        }
        case "restart": openModal(item, { resume: true, restart: true, autoplay: true }); break;
        case "details": openModal(item); break;
        case "remove-watched": removerProg(id, type); break;
      }
    }
    return;
  }
  const rel = ev.target.closest("[data-related]");
  if (rel) {
    ev.stopPropagation();
    const it = getMedia(rel.dataset.related, rel.dataset.mediaType);
    if (it) openModal(it);
    return;
  }
  document.querySelectorAll(".card-menu-open").forEach((c) => {
    c.classList.remove("card-menu-open");
    c.querySelector(".watched-context-menu")?.classList.add("hidden");
  });
  const fav = ev.target.closest("[data-fav]");
  if (fav) {
    ev.stopPropagation();
    toggleFav(String(fav.dataset.fav), fav.dataset.mediaType || "tv");
    return;
  }
  const card = ev.target.closest("[data-id]");
  if (card && !modal.contains(card)) {
    const it = getMedia(card.dataset.id, card.dataset.mediaType || "tv");
    if (it) openModal(it, { resume: !!card.dataset.resume });
  }
});

$$(".tab").forEach((b) => b.addEventListener("click", () => setTab(b.dataset.tab)));
$("#m-close").onclick = closeModal;
modal.addEventListener("click", (e) => { if (e.target === modal) closeModal(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && modal.classList.contains("open")) closeModal(); });
$("#m-fav").onclick = () => cur && toggleFav(cur.tmdb_id, cur.media_type || "tv");
$("#m-season").onchange = (e) => {
  now = { t: Number(e.target.value), e: 1 };
  epLabel("Selecionado");
  renderEps();
  playEpisode(now.t, 1, false);
};
$("#modalEpisodes").addEventListener("click", (e) => {
  const b = e.target.closest("[data-ep]");
  if (b) playEpisode(now.t, Number(b.dataset.ep), true);
});
$("#m-filters").addEventListener("click", (e) => {
  const c = e.target.closest("[data-f]");
  if (c) { filtro = c.dataset.f; renderSources(false); }
});
$("#m-sources").addEventListener("click", (e) => {
  const b = e.target.closest("[data-src]");
  if (b) playSource(Number(b.dataset.src));
});

function hideSearchDropdown() {
  const dropdown = $("#searchDropdown");
  dropdown.classList.add("hidden");
  dropdown.innerHTML = "";
  $("#searchInput").setAttribute("aria-expanded", "false");
}

function showSearchDropdown(message) {
  const dropdown = $("#searchDropdown");
  dropdown.innerHTML = `<p class="search-message" role="status">${esc(message)}</p>`;
  dropdown.classList.remove("hidden");
  $("#searchInput").setAttribute("aria-expanded", "true");
}

function renderSearchDropdown(items, query) {
  const dropdown = $("#searchDropdown");
  if (!items.length) { showSearchDropdown("Nenhuma obra encontrada. Tente outro título."); return; }
  dropdown.innerHTML = items.slice(0, 7).map((item) => {
    const cover = img(item.capa, "w92");
    const image = cover ? `<img loading="lazy" src="${esc(cover)}" alt="" onerror="this.remove()">` : `<span class="search-option-art" aria-hidden="true">${esc((item.titulo || "?").trim().charAt(0).toUpperCase())}</span>`;
    const formato = item.formato || (item.media_type === "movie" ? "Filme" : "Série");
    return `<button type="button" class="search-option" role="option" aria-label="Abrir ${esc(item.titulo)}" data-id="${esc(item.tmdb_id)}" data-media-type="${item.media_type || "tv"}">${image}<span class="search-option-copy"><span class="search-option-title">${esc(item.titulo)}</span><span class="search-option-meta">${esc(item.categoria || "Obra")} · ${esc(formato)}${item.ano ? ` · ${esc(item.ano)}` : ""}</span></span></button>`;
  }).join("");
  dropdown.setAttribute("aria-label", `Sugestões para ${query}`);
  dropdown.classList.remove("hidden");
  $("#searchInput").setAttribute("aria-expanded", "true");
}

$("#searchInput").addEventListener("input", (event) => {
  clearTimeout(debounce);
  const query = event.target.value.trim();
  const token = ++buscaToken;
  $("#searchClearBtn").classList.toggle("hidden", !query);
  if (query.length < 2) {
    hideSearchDropdown();
    if (!query) setTab(tab);
    else setTab(tab, { preserveSearch: true });
    return;
  }
  showSearchDropdown("Buscando no catálogo...");
  debounce = setTimeout(async () => {
    try {
      const items = await api(`/api/catalogo?q=${encodeURIComponent(query)}`);
      if (token !== buscaToken) return;
      lembrar(items);
      renderSearchDropdown(items, query);
      showGrid(`Resultados para “${esc(query)}”`, items, "Nada encontrado. Tente outro título.");
      $("#searchDropdown").classList.remove("hidden");
    } catch {
      if (token !== buscaToken) return;
      showSearchDropdown("Não foi possível consultar o catálogo agora.");
      showGrid("Busca indisponível", [], "Não foi possível consultar o catálogo agora.");
    }
  }, 220);
});

$("#searchClearBtn").addEventListener("click", () => {
  $("#searchInput").value = "";
  $("#searchInput").focus();
  $("#searchClearBtn").classList.add("hidden");
  buscaToken++;
  clearTimeout(debounce);
  hideSearchDropdown();
  setTab(tab);
});

$("#searchDropdown").addEventListener("click", (event) => {
  if (event.target.closest("[data-id]")) hideSearchDropdown();
});
document.addEventListener("click", (event) => {
  if (!event.target.closest("#searchWrap")) hideSearchDropdown();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && !$("#searchDropdown").classList.contains("hidden")) hideSearchDropdown();
});

/* ---------- Sinopse & Avaliações ---------- */
const AV_KEY = "artbetter_avaliacoes";
const AV_REM = "artbetter_av_removidas";
const ROTULOS = ["", "1 - Ruim", "2 - Regular", "3 - Bom", "4 - Muito Bom", "5 - Obra-Prima"];
const lerJSON = (k, pad) => { try { return JSON.parse(localStorage.getItem(k)) ?? pad; } catch { return pad; } };
const gravarJSON = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
const avDe = (id) => lerJSON(AV_KEY, {})[id] || [];
const estrelas = (n) => `${"★".repeat(n)}<span class="off">${"★".repeat(5 - n)}</span>`;
let notaSel = 0;
let sugestao = false;

function mediaAv(id) {
  const l = avDe(id);
  return l.length ? { media: l.reduce((s, r) => s + r.nota, 0) / l.length, n: l.length } : null;
}
function fmtNota(it) {
  const m = mediaAv(it.tmdb_id);
  return (m ? m.media : (Number(it.nota) || 0) / 2).toFixed(1);
}
function notaBadge(i) {
  return i.nota || mediaAv(i.tmdb_id) ? `<span class="poster-rating" data-nota="${i.tmdb_id}"><i class="star">★</i> ${fmtNota(i)}</span>` : "";
}
function refreshNotas(id) {
  const it = (cur && String(cur.tmdb_id) === String(id) ? cur : null) || getMedia(id);
  if (!it) return;
  $$(`[data-nota="${id}"]`).forEach((el) => { el.innerHTML = `<i class="star">★</i> ${fmtNota(it)}`; });
}
function renderModalBadges(item) {
  $("#m-badges").innerHTML = `${sugestao ? '<span class="badge sim">✦ SUGESTÃO ALEATÓRIA PARA VOCÊ</span>' : ""}<span class="badge sim">SIMULCAST</span><span class="badge">DUB | LEG</span><span class="badge">${esc(item.categoria)}</span>${item.ano ? `<span class="badge">${esc(item.ano)}</span>` : ""}<span class="nota" id="modalRating" data-nota="${item.tmdb_id}"><i class="star">★</i> ${fmtNota(item)}</span>`;
}
function epLabel(prefixo) {
  if (cur?.media_type === "movie") {
    $("#episodeNow").textContent = `${prefixo}: Filme completo`;
    return;
  }
  $("#episodeNow").textContent = `${prefixo}: Temporada ${now.t} • Episódio ${String(now.e).padStart(2, "0")}`;
}

function setSinopse(texto) {
  const d = $("#modalDesc"), t = $("#synToggle");
  d.textContent = texto || "Sem sinopse disponível.";
  d.style.maxHeight = "";
  d.classList.add("collapsed");
  t.textContent = "Ler mais";
  t.setAttribute("aria-expanded", "false");
  requestAnimationFrame(() => {
    const longo = d.scrollHeight > 62;
    t.hidden = !longo;
    d.classList.toggle("fade", longo);
  });
}
$("#synToggle").addEventListener("click", () => {
  const d = $("#modalDesc"), t = $("#synToggle");
  const abrir = d.classList.contains("collapsed");
  if (abrir) {
    d.classList.remove("collapsed", "fade");
    d.style.maxHeight = d.scrollHeight + "px";
    t.textContent = "Mostrar menos";
  } else {
    d.style.maxHeight = "60px";
    d.classList.add("collapsed", "fade");
    t.textContent = "Ler mais";
  }
  t.setAttribute("aria-expanded", String(abrir));
});

function pintar(n) {
  $$("#rvPick button").forEach((b) => b.classList.toggle("on", Number(b.dataset.n) <= n));
  $("#rvLabel").textContent = n ? ROTULOS[n] : "Toque nas estrelas para avaliar";
}
(function montarSeletor() {
  const box = $("#rvPick");
  box.innerHTML = [1, 2, 3, 4, 5].map((n) => `<button type="button" data-n="${n}" aria-label="${n} estrela${n > 1 ? "s" : ""}">★</button>`).join("");
  box.addEventListener("mouseover", (e) => { const b = e.target.closest("button"); if (b) pintar(Number(b.dataset.n)); });
  box.addEventListener("mouseleave", () => pintar(notaSel));
  box.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    notaSel = Number(b.dataset.n);
    pintar(notaSel);
    $("#rvMsg").textContent = "";
  });
})();
function resetFormAv() {
  notaSel = 0;
  pintar(0);
  $("#rvTexto").value = "";
  $("#rvMsg").textContent = "";
}

function cardAv(r) {
  const data = new Date(r.data).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
  return `<article class="rv-card">
    <div class="rv-av">${esc((r.autor || "A").trim().charAt(0).toUpperCase())}</div>
    <div class="rv-top"><b>${esc(r.autor)}</b><span class="s">${estrelas(r.nota)}</span><span class="rv-date">${esc(data)}</span></div>
    ${r.meu ? `<button type="button" class="rv-del" data-del="${esc(r.id)}">Excluir</button>` : "<span></span>"}
    ${r.texto ? `<p class="rv-txt">${esc(r.texto)}</p>` : ""}
  </article>`;
}
function renderReviews() {
  if (!cur) return;
  const lista = avDe(cur.tmdb_id).slice().sort((a, b) => b.data.localeCompare(a.data));
  const n = lista.length;
  const media = n ? lista.reduce((s, r) => s + r.nota, 0) / n : 0;
  $("#rvAvg").textContent = n ? `★ ${media.toFixed(1)}` : "★ —";
  $("#rvStars").innerHTML = estrelas(Math.round(media));
  $("#rvCount").textContent = n ? `${n} avaliaç${n === 1 ? "ão" : "ões"}` : "Seja o primeiro a avaliar";
  $("#rvDist").innerHTML = [5, 4, 3, 2, 1].map((k) => {
    const c = lista.filter((r) => r.nota === k).length;
    return `<div class="d"><span>${k} ★</span><div class="bar"><i style="width:${n ? (c / n) * 100 : 0}%"></i></div><span>${c}</span></div>`;
  }).join("");
  $("#reviewsList").innerHTML = n ? lista.map(cardAv).join("") : `<p class="vazio" style="padding:0">Nenhuma avaliação ainda.</p>`;
}

function publicarAv(e) {
  e.preventDefault();
  if (!cur) return;
  if (!notaSel) { $("#rvMsg").textContent = "Escolha de 1 a 5 estrelas para publicar."; return; }
  const r = {
    id: "r" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
    tmdb_id: cur.tmdb_id,
    autor: $("#rvNome").value.trim() || "Anônimo",
    nota: notaSel,
    texto: $("#rvTexto").value.trim(),
    data: new Date().toISOString(),
    meu: true,
  };
  const todas = lerJSON(AV_KEY, {});
  todas[r.tmdb_id] = [r, ...(todas[r.tmdb_id] || [])];
  gravarJSON(AV_KEY, todas);
  resetFormAv();
  renderReviews();
  refreshNotas(r.tmdb_id);
  if (state.backendOnline) {
    try {
      fetchBackend("/api/avaliacoes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(r) }).catch(() => {});
    } catch {}
  }
}
function removerAv(id) {
  if (!cur) return;
  const todas = lerJSON(AV_KEY, {});
  const lista = todas[cur.tmdb_id] || [];
  const r = lista.find((x) => x.id === id);
  if (!r || !r.meu) return;
  todas[cur.tmdb_id] = lista.filter((x) => x.id !== id);
  gravarJSON(AV_KEY, todas);
  gravarJSON(AV_REM, [...lerJSON(AV_REM, []), id]);
  renderReviews();
  refreshNotas(cur.tmdb_id);
  if (state.backendOnline) {
    try { fetchBackend(`/api/avaliacoes/${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => {}); } catch {}
  }
}
async function syncAv(id) {
  if (!state.backendOnline) return;
  try {
    const r = await fetchBackend(`/api/avaliacoes/${encodeURIComponent(id)}`);
    if (!r.ok) return;
    const remotas = await r.json();
    if (!Array.isArray(remotas)) return;
    const removidas = lerJSON(AV_REM, []);
    const todas = lerJSON(AV_KEY, {});
    const locais = todas[id] || [];
    const ids = new Set(locais.map((x) => x.id));
    const novas = remotas
      .filter((x) => x && x.id && !ids.has(String(x.id)) && !removidas.includes(String(x.id)) && Number(x.nota) >= 1 && Number(x.nota) <= 5)
      .map((x) => ({ id: String(x.id), tmdb_id: id, autor: x.autor || "Anônimo", nota: Number(x.nota), texto: x.texto || "", data: x.data || new Date().toISOString(), meu: false }));
    if (!novas.length) return;
    todas[id] = [...locais, ...novas];
    gravarJSON(AV_KEY, todas);
    if (cur && cur.tmdb_id === id) renderReviews();
    refreshNotas(id);
  } catch {}
}
$("#rvForm").addEventListener("submit", publicarAv);
$("#reviewsList").addEventListener("click", (e) => { const b = e.target.closest("[data-del]"); if (b) removerAv(b.dataset.del); });

/* ---------- Assistidos (histórico e ponto de parada) ---------- */
const PROG_KEY = "artbetter_progresso";
const PROG_REM = "artbetter_progresso_removidos";
const pad2 = (n) => String(n).padStart(2, "0");
const mmss = (s) => `${pad2(Math.floor(s / 60))}:${pad2(Math.floor(s % 60))}`;

function normProg(p) {
  const dur = Number(p.duracao_segundos) || 1440;
  const pct = Math.max(0, Math.min(100, Math.round(Number(p.progresso_percent) || 0)));
  const tempo = p.tempo_segundos != null ? Math.floor(Number(p.tempo_segundos) || 0) : Math.round(dur * pct / 100);
  return { ...p, tmdb_id: String(p.tmdb_id), media_type: p.media_type || "tv", temporada: Number(p.temporada) || 1, episodio: Number(p.episodio) || 1, tempo_segundos: tempo, duracao_segundos: dur, progresso_percent: pct, atualizado_em: p.atualizado_em || p.atualizado || new Date(0).toISOString() };
}
function gravarProg(e) {
  const k = mediaKey(e);
  gravarJSON(PROG_KEY, [e, ...lerJSON(PROG_KEY, []).filter((x) => mediaKey(x) !== k)].slice(0, 100));
}
async function carregarProgresso() {
  const remote = await api("/api/progresso").catch(() => []);
  const local = lerJSON(PROG_KEY, []);
  const map = new Map();
  (Array.isArray(remote) ? remote : []).forEach((p) => map.set(mediaKey(p), p));
  local.forEach((p) => map.set(mediaKey(p), p));
  return [...map.values()].map(normProg).sort((a, b) => String(b.atualizado_em).localeCompare(String(a.atualizado_em)));
}
function removerProg(id, type = "tv") {
  const k = `${type}:${id}`;
  gravarJSON(PROG_KEY, lerJSON(PROG_KEY, []).filter((x) => mediaKey(x) !== k));
  progresso = progresso.filter((p) => mediaKey(p) !== k);
  fetchBackend(`/api/progresso/${encodeURIComponent(id)}?media_type=${encodeURIComponent(type)}`, { method: "DELETE" }, { reportNetworkFailure: false })
    .then((res) => {
      if (res.status === 404 || res.status === 405) {
        return fetchBackend(`/api/progresso?tmdb_id=${encodeURIComponent(id)}&media_type=${encodeURIComponent(type)}`, { method: "DELETE" }, { reportNetworkFailure: false });
      }
    })
    .catch(() => {});
  renderWatched();
  if (tab === "inicio") buildRows();
}
function paradaCurta(p) {
  return p.tempo_segundos > 0 ? `Parou em ${mmss(p.tempo_segundos)}` : "Iniciado";
}
function badgeParada(p) {
  if (p.progresso_percent >= 100) return "Concluído ✓";
  if (p.tempo_segundos > 0) return `Parou em ${mmss(p.tempo_segundos)} (${p.progresso_percent}%)`;
  if (p.media_type === "movie") return `Filme iniciado (${p.progresso_percent}%)`;
  return `Iniciado · T${p.temporada}:E${pad2(p.episodio)} (${p.progresso_percent}%)`;
}
function linhaParada(p) {
  if (p.media_type === "movie") return p.progresso_percent >= 100 ? "Filme concluído" : `Filme — ${paradaCurta(p)}`;
  const base = `Temporada ${p.temporada} · Episódio ${pad2(p.episodio)}`;
  if (p.progresso_percent >= 100) return `${base} — Episódio concluído`;
  return p.tempo_segundos > 0 ? `${base} — Parou em ${mmss(p.tempo_segundos)}` : `${base} — Iniciado`;
}
function wCard(p) {
  const src = img(p.banner, "w780") || p.capa;
  const formato = p.media_type === "movie" ? "Filme" : `T${p.temporada}:E${String(p.episodio).padStart(2, "0")}`;
  return `<article class="wcard watched-card" data-id="${esc(p.tmdb_id)}" data-media-type="${p.media_type || "tv"}" data-resume="1"><div class="wthumb thumb-16-9">${src ? `<img loading="lazy" src="${esc(src)}" alt="${esc(p.titulo)}">` : `<div class="ph">${esc(p.titulo)}</div>`}<div class="bar"><i style="width:${p.progresso_percent}%"></i></div></div><div class="wbody"><div class="wtop"><b class="t">${esc(p.titulo)}</b></div><div class="wmeta"><span class="badge">${esc(p.categoria || "")}</span><span class="badge">${formato}</span><span class="badge">${esc(badgeParada(p))}</span></div><p class="wline">${esc(linhaParada(p))}</p><button type="button" class="btn btn-p btn-primary" data-action="resume">▶ Continuar de onde parou</button></div>${menuMarkup(p)}</article>`;
}
function renderWatched() {
  $("#hero").hidden = true;
  stopHero();
  const itens = progresso.slice().sort((a, b) => String(b.atualizado_em).localeCompare(String(a.atualizado_em)));
  setView(`<h2 class="gtitle">Assistidos</h2>` + (itens.length
    ? `<div class="wgrid">${itens.map(wCard).join("")}</div>`
    : `<p class="vazio">Você ainda não assistiu nada. Escolha um episódio e ele aparece aqui, com o ponto onde parou.</p>`), false);
}

/* ---------- Surpreenda-me ---------- */
async function surpreenda() {
  const btn = $("#surpriseBtn");
  const label = btn.querySelector(".surprise-label");
  if (btn.classList.contains("busy")) return;
  btn.classList.add("busy");
  label.textContent = "Sorteando...";
  const espera = new Promise((r) => setTimeout(r, 280));
  try {
    let itens = await api(`/api/catalogo?pagina=${1 + Math.floor(Math.random() * 5)}`);
    if (!Array.isArray(itens) || !itens.length) itens = [...catA, ...catB];
    lembrar(itens);
    const vistos = new Set(lerJSON(PROG_KEY, []).map((p) => Number(p.tmdb_id)));
    const heroId = heroItems[heroIdx]?.tmdb_id;
    const base = itens.filter((i) => i.tmdb_id !== heroId && !(cur && i.tmdb_id === cur.tmdb_id));
    const novos = base.filter((i) => !vistos.has(Number(i.tmdb_id)));
    const pool = novos.length ? novos : base.length ? base : itens;
    const escolha = pool[Math.floor(Math.random() * pool.length)];
    await espera;
    if (escolha) {
      heroItems = [escolha, ...heroItems.filter((h) => h.tmdb_id !== escolha.tmdb_id)].slice(0, 5);
      heroIdx = 0;
      if (!$("#hero").hidden) { showHero(0, true); if (heroItems.length > 1) startHero(); }
      openModal(escolha, { sugestao: true });
    }
  } catch {
  } finally {
    await espera;
    label.textContent = "Surpreenda-me";
    btn.classList.remove("busy");
  }
}
$("#surpriseBtn").addEventListener("click", surpreenda);

/* ---------- Configurações visuais ---------- */
const THEME_KEY = "artbetter_theme";
function aplicarTema(theme, salvar = true) {
  const valido = theme === "light" ? "light" : "dark";
  document.documentElement.setAttribute("data-theme", valido);
  if (salvar) { try { localStorage.setItem(THEME_KEY, valido); } catch {} }
  $$("[data-theme-choice]").forEach((button) => button.setAttribute("aria-pressed", String(button.dataset.themeChoice === valido)));
}

function aplicarPreferencia(nome, ativa, salvar = true) {
  const chave = nome === "aura" ? "artbetter_aura" : "artbetter_grain";
  const classe = nome === "aura" ? "aura-disabled" : "grain-disabled";
  document.documentElement.classList.toggle(classe, !ativa);
  const controle = $(`[data-pref="${nome}"]`);
  if (controle) controle.setAttribute("aria-checked", String(ativa));
  if (salvar) { try { localStorage.setItem(chave, ativa ? "1" : "0"); } catch {} }
}

function fecharConfiguracoes() {
  const overlay = $("#settingsOverlay");
  overlay.classList.remove("open");
  overlay.setAttribute("aria-hidden", "true");
  document.body.style.overflow = "";
  $("#settingsBtn").focus();
}

function inicializarConfiguracoes() {
  let tema = "dark", auraAtiva = true, grainAtivo = true;
  try {
    const temaSalvo = localStorage.getItem(THEME_KEY);
    if (temaSalvo === "dark" || temaSalvo === "light") tema = temaSalvo;
    auraAtiva = localStorage.getItem("artbetter_aura") !== "0";
    grainAtivo = localStorage.getItem("artbetter_grain") !== "0";
  } catch {}
  aplicarTema(tema, false);
  aplicarPreferencia("aura", auraAtiva, false);
  aplicarPreferencia("grain", grainAtivo, false);

  $("#settingsBtn").addEventListener("click", () => {
    const overlay = $("#settingsOverlay");
    overlay.classList.add("open");
    overlay.setAttribute("aria-hidden", "false");
    document.body.style.overflow = "hidden";
    $("#settingsCloseBtn").focus();
  });
  $("#settingsCloseBtn").addEventListener("click", fecharConfiguracoes);
  $("#settingsOverlay").addEventListener("click", (event) => {
    if (event.target === $("#settingsOverlay")) fecharConfiguracoes();
  });
  $("#settingsOverlay").addEventListener("click", (event) => {
    const temaButton = event.target.closest("[data-theme-choice]");
    if (temaButton) aplicarTema(temaButton.dataset.themeChoice);
    const switchButton = event.target.closest("[data-pref]");
    if (switchButton) aplicarPreferencia(switchButton.dataset.pref, switchButton.getAttribute("aria-checked") !== "true");
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && $("#settingsOverlay").classList.contains("open")) fecharConfiguracoes();
  });
}
inicializarConfiguracoes();

/* ---------- Início ---------- */
(async () => {
  try {
    let l = [];
    try {
      l = await api("/api/lista");
    } catch {
      l = ls("ab_lista");
    }
    if (!Array.isArray(l) || !l.length) l = ls("ab_lista");
    lembrar(l);
    lista = new Set(l.map((i) => mediaKey(i)));
  } catch {}
  try { await loadInicio(); }
  catch { showGrid("Não foi possível carregar", [], "Verifique se o backend está no ar e se API_URL aponta para ele. No plano gratuito do Render, a primeira chamada pode demorar cerca de um minuto."); }
})();

/* ---------- Conta ---------- */
(() => {
  const a = document.querySelector(".avatar");
  a.tabIndex = 0;
  a.setAttribute("role", "button");
  a.style.cursor = "pointer";
  if (SESSAO) {
    const nome = (SESSAO.nome || SESSAO.email || SESSAO.telefone || "AB").trim();
    const iniciais = nome.split(/[\s@]+/).filter(Boolean).slice(0, 2).map((parte) => parte.charAt(0)).join("").toUpperCase() || "AB";
    if (SESSAO.avatar) {
      const avatar = document.createElement("img");
      avatar.src = SESSAO.avatar;
      avatar.alt = `Avatar de ${nome}`;
      a.replaceChildren(avatar);
    } else a.textContent = iniciais;
    a.title = `${nome} · clique para sair`;
  } else a.title = "Entrar na sua conta";
  const acao = () => {
    if (!SESSAO) return (location.href = "login.html");
    if (confirm("Sair da conta?")) {
      ["ab_token", "ab_user"].forEach((k) => localStorage.removeItem(k));
      location.replace("login.html");
    }
  };
  a.addEventListener("click", acao);
  a.addEventListener("keydown", (e) => { if (e.key === "Enter") acao(); });
})();
