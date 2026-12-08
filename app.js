// Troque pela URL pública do seu backend no Render (ex.: https://artbetter-api.onrender.com)
const API_URL = "http://localhost:5000";

const SESSAO = (() => { try { return JSON.parse(localStorage.getItem("ab_user")); } catch { return null; } })();
if (!SESSAO && localStorage.getItem("ab_convidado") !== "1") location.replace("login.html");

fetch(`${API_URL}/ping`).then((r) => setStatus(r.ok)).catch(() => setStatus(false));

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const img = (u, size) => (u ? u.replace("/original/", `/${size}/`) : "");

const cache = {};
let lista = new Set();
let progresso = [];
let catA = [];
let catB = [];
let heroItems = [];
let heroIdx = 0;
let heroTimer = null;
let tab = "inicio";
let buscaToken = 0;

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
  const l = ls("ab_progresso").filter((x) => x.tmdb_id !== b.tmdb_id);
  lsSet("ab_progresso", [b, ...l].slice(0, 20));
}
function setStatus(on) {
  const el = $("#api-status");
  if (!el) return;
  el.classList.toggle("on", on);
  el.querySelector("em").textContent = on ? "API Online" : "Modo Local";
}
function offline(path, opts, err) {
  const u = new URL(path, "http://x");
  const m = (opts && opts.method) || "GET";
  const body = opts && opts.body ? JSON.parse(opts.body) : {};
  if (u.pathname === "/api/catalogo") {
    const q = (u.searchParams.get("q") || "").toLowerCase();
    const cat = u.searchParams.get("categoria");
    let r = u.searchParams.get("pagina") === "2" ? [...FALLBACK].reverse() : FALLBACK;
    if (q) r = r.filter((i) => i.titulo.toLowerCase().includes(q));
    if (cat) r = r.filter((i) => i.categoria === cat);
    return r;
  }
  if (u.pathname === "/api/progresso") {
    if (m === "POST") localProgSave(body);
    return m === "POST" ? { ok: true } : ls("ab_progresso");
  }
  if (u.pathname === "/api/lista") {
    let l = ls("ab_lista");
    if (m === "POST") l = [body, ...l.filter((x) => x.tmdb_id !== body.tmdb_id)];
    if (m === "DELETE") l = l.filter((x) => String(x.tmdb_id) !== u.searchParams.get("tmdb_id"));
    if (m !== "GET") lsSet("ab_lista", l);
    return m === "GET" ? l : { ok: true };
  }
  if (u.pathname.startsWith("/api/detalhes/")) {
    const id = Number(u.pathname.split("/").pop());
    const it = FALLBACK.find((i) => i.tmdb_id === id) || cache[id] || {};
    return { ...it, temporadas: [{ numero: 1, nome: "Temporada 1", episodios: 12 }] };
  }
  throw err;
}
async function api(path, opts) {
  try {
    const r = await fetch(API_URL + path, opts);
    if (!r.ok) throw new Error(r.status);
    const data = await r.json();
    setStatus(true);
    return data;
  } catch (e) {
    setStatus(false);
    return offline(path, opts, e);
  }
}
const enviar = (path, body, method = "POST") =>
  api(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const lembrar = (items) => items.forEach((i) => (cache[i.tmdb_id] = { ...cache[i.tmdb_id], ...i }));

/* ---------- Componentes ---------- */
function poster(i) {
  const on = lista.has(i.tmdb_id);
  return `<div class="poster" data-id="${i.tmdb_id}" title="${esc(i.titulo)}">
    ${i.capa ? `<img loading="lazy" src="${esc(i.capa)}" alt="${esc(i.titulo)}">` : `<div class="ph">${esc(i.titulo)}</div>`}
    <button class="fav ${on ? "on" : ""}" data-fav="${i.tmdb_id}" aria-label="Minha Lista">${on ? "✓" : "+"}</button>
  </div>`;
}
function topCard(i, n) {
  return `<div class="top" data-id="${i.tmdb_id}"><span class="rank">${n}</span>${poster(i)}</div>`;
}
function contCard(p) {
  const pct = Math.max(0, Math.min(100, p.progresso_percent || 0));
  const t = String(p.temporada).padStart(1, "0");
  const e = String(p.episodio).padStart(2, "0");
  return `<div class="cont" data-id="${p.tmdb_id}" data-resume="1">
    ${img(p.banner, "w780") || p.capa ? `<img loading="lazy" src="${esc(img(p.banner, "w780") || p.capa)}" alt="${esc(p.titulo)}">` : `<div class="ph">${esc(p.titulo)}</div>`}
    <div class="info"><div class="t">${esc(p.titulo)}</div><div class="e">T${t} E${e}</div>
    <div class="bar"><i style="width:${pct}%"></i></div></div></div>`;
}
const fileira = (titulo, html) => `<section class="row"><h2>${titulo}</h2><div class="track">${html}</div></section>`;

/* ---------- Views ---------- */
function setView(html, rows) {
  const v = $("#view");
  v.className = rows ? "rows" : "";
  v.innerHTML = html;
}
function buildRows() {
  let html = "";
  if (progresso.length) html += fileira("Continuar Assistindo", progresso.map(contCard).join(""));
  html += fileira("Top 10 no ARTBETTER", catA.slice(0, 10).map((i, n) => topCard(i, n + 1)).join(""));
  html += fileira("Animes &amp; Desenhos em Alta", catB.map(poster).join(""));
  setView(html, true);
}
function showGrid(titulo, items, vazio) {
  $("#hero").hidden = true;
  stopHero();
  setView(`<h2 class="gtitle">${titulo}</h2>` + (items.length ? `<div class="grid">${items.map(poster).join("")}</div>` : `<p class="vazio">${vazio}</p>`), false);
}
async function setTab(t) {
  tab = t;
  $("#busca").value = "";
  $$(".tab").forEach((b) => b.classList.toggle("active", b.dataset.tab === t));
  window.scrollTo({ top: 0 });
  try {
    if (t === "inicio") return await loadInicio();
    if (t === "lista") {
      const l = await api("/api/lista");
      lembrar(l);
      lista = new Set(l.map((i) => i.tmdb_id));
      return showGrid("Minha Lista", l, "Sua lista está vazia. Toque no ♡ de uma obra para salvar.");
    }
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
    $("#hero-bg").style.backgroundImage = it.banner ? `url(${img(it.banner, "w1280")})` : "linear-gradient(135deg,#1b1f2c,#0B0C10 70%)";
    const na = lista.has(it.tmdb_id);
    $("#hero-content").innerHTML = `
      <div class="badges"><span class="badge sim">SIMULCAST</span><span class="badge">DUB | LEG</span><span class="badge">${esc(it.categoria)}</span></div>
      <h1>${esc(it.titulo)}</h1>
      <div class="badges" style="margin-bottom:12px"><span class="nota"><i class="star">★</i> ${it.nota} • ${esc(it.ano)} • 16+</span></div>
      <p>${esc(it.sinopse || "Sem sinopse disponível.")}</p>
      <div class="actions"><button class="btn btn-p" id="h-play">▶ Assistir T1 E01</button>
      <button class="btn btn-s" id="h-fav">${na ? "✓ Na Minha Lista" : "+ Minha Lista"}</button></div>`;
    $("#h-play").onclick = () => openModal(it, { autoplay: true });
    $("#h-fav").onclick = () => toggleFav(it.tmdb_id);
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
    api("/api/progresso").catch(() => []),
  ]);
  catA = a; catB = b; progresso = p;
  lembrar(a); lembrar(b); lembrar(p.map((x) => ({ ...x })));
  heroItems = a.slice(0, 5);
  heroIdx = 0;
  $("#hero").hidden = false;
  showHero(0, false);
  if (heroItems.length > 1) startHero();
  buildRows();
}

/* ---------- Favoritos ---------- */
async function toggleFav(id) {
  const it = cache[id];
  if (!it) return;
  try {
    if (lista.has(id)) { await api(`/api/lista?tmdb_id=${id}`, { method: "DELETE" }); lista.delete(id); }
    else { await enviar("/api/lista", it); lista.add(id); }
  } catch { return; }
  $$(`[data-fav="${id}"]`).forEach((b) => { const on = lista.has(id); b.classList.toggle("on", on); b.textContent = on ? "✓" : "+"; });
  if (!$("#hero").hidden && heroItems[heroIdx]?.tmdb_id === id) $("#h-fav").textContent = lista.has(id) ? "✓ Na Minha Lista" : "+ Minha Lista";
  if (cur?.tmdb_id === id) $("#m-fav").textContent = lista.has(id) ? "✓ Na Minha Lista" : "+ Minha Lista";
  if (tab === "lista") setTab("lista");
}

/* ---------- Modal & Player ---------- */
const modal = $("#modal");
const video = $("#video");
let cur = null, hls = null, sources = [], filtro = "todos", pend = null, lastSave = 0, now = { t: 1, e: 1 }, eps = {};

const setHint = (t) => ($("#hint").textContent = t || "");

async function openModal(item, opts = {}) {
  cur = item;
  now = { t: 1, e: 1 };
  pend = null;
  sources = [];
  eps = {};
  setHint("");
  $("#m-sources").innerHTML = "";
  $("#m-status").textContent = "Escolha um episódio para ver as fontes.";
  $("#m-title").textContent = item.titulo;
  $("#m-sinopse").textContent = item.sinopse || "";
  $("#m-badges").innerHTML = `<span class="badge sim">SIMULCAST</span><span class="badge">DUB | LEG</span><span class="badge">${esc(item.categoria)}</span><span class="nota"><i class="star">★</i> ${item.nota ?? "-"} • ${esc(item.ano ?? "")} • 16+</span>`;
  $("#m-fav").textContent = lista.has(item.tmdb_id) ? "✓ Na Minha Lista" : "+ Minha Lista";
  $("#m-season").innerHTML = "";
  $("#m-eps").innerHTML = "";
  modal.classList.add("open");
  modal.setAttribute("aria-hidden", "false");
  document.body.style.overflow = "hidden";

  let det;
  try { det = await api(`/api/detalhes/${item.tmdb_id}`); }
  catch { $("#m-status").textContent = "Não foi possível carregar temporadas e episódios."; return; }
  if (cur !== item) return;
  cache[item.tmdb_id] = { ...item, ...det };
  det.temporadas.forEach((s) => (eps[s.numero] = s.episodios));
  $("#m-season").innerHTML = det.temporadas.map((s) => `<option value="${s.numero}">${esc(s.nome || "Temporada " + s.numero)}</option>`).join("");
  if (!det.temporadas.length) { $("#m-status").textContent = "Esta obra ainda não tem episódios cadastrados."; return; }

  if (opts.resume) {
    const p = progresso.find((x) => x.tmdb_id === item.tmdb_id);
    if (p) { now = { t: p.temporada, e: p.episodio }; pend = p.progresso_percent; }
  } else now.t = det.temporadas[0].numero;
  $("#m-season").value = String(now.t);
  renderEps();
  if (opts.autoplay || opts.resume) playEpisode(now.t, now.e);
}

function renderEps() {
  const n = eps[now.t] || 0;
  $("#m-eps").innerHTML = Array.from({ length: n }, (_, k) => k + 1)
    .map((e) => `<button class="ep ${e === now.e ? "active" : ""}" data-ep="${e}">${String(e).padStart(2, "0")}</button>`).join("");
}

async function playEpisode(t, e) {
  save();
  now = { t, e };
  renderEps();
  stopMedia();
  sources = [];
  $("#m-sources").innerHTML = "";
  $("#m-status").textContent = "Buscando fontes...";
  try {
    const r = await api(`/api/assistir/${cur.tmdb_id}/${t}/${e}`);
    sources = r.streams || [];
  } catch {
    $("#m-status").textContent = "Não foi possível obter fontes. Confira se o backend está online e o ADDON_URL configurado.";
    return;
  }
  renderSources(true);
}

const visiveis = () =>
  sources.map((s, i) => ({ s, i })).filter((x) => filtro === "todos" || x.s.idioma === filtro)
    .sort((a, b) => (a.s.tipo === "p2p") - (b.s.tipo === "p2p"));

function renderSources(auto) {
  $$("#m-filters .chip").forEach((c) => c.classList.toggle("active", c.dataset.f === filtro));
  const v = visiveis();
  $("#m-status").textContent = v.length ? `${v.length} fonte(s) para T${now.t} E${String(now.e).padStart(2, "0")}` : "Nenhuma fonte encontrada com este filtro.";
  $("#m-sources").innerHTML = v.map(({ s, i }) => `
    <button class="src" data-src="${i}">
      <span class="badge ${s.tipo === "p2p" ? "" : "sim"}">${s.tipo === "p2p" ? "P2P" : "DIRETO"}</span>
      <span class="badge">${esc(s.idioma.toUpperCase())}</span>
      <span class="badge">${esc(s.qualidade)}</span>
      <span class="txt">${esc(s.titulo)}</span></button>`).join("");
  if (auto && v.length) playSource(v[0].i);
}

function stopMedia() {
  if (hls) { hls.destroy(); hls = null; }
  video.pause();
  video.removeAttribute("src");
  video.load();
}

function playSource(i) {
  const s = sources[i];
  if (!s) return;
  $$(".src").forEach((b) => b.classList.toggle("active", Number(b.dataset.src) === i));
  stopMedia();
  setHint("");
  if (s.tipo === "hls") {
    if (window.Hls && Hls.isSupported()) {
      hls = new Hls();
      hls.loadSource(s.url);
      hls.attachMedia(video);
      hls.on(Hls.Events.ERROR, (_, d) => { if (d.fatal) setHint("Não foi possível carregar esta fonte. Tente outra."); });
    } else video.src = s.url;
  } else if (s.tipo === "mp4") {
    video.src = s.url;
  } else if (s.tipo === "p2p") {
    video.src = `http://127.0.0.1:11470/${s.infoHash}/${s.fileIdx ?? 0}`;
    setHint("Fonte P2P: mantenha o Stremio Desktop aberto neste computador para reproduzir.");
  }
  video.play().catch(() => {});
}

function save(forcar) {
  if (!cur || !isFinite(video.duration) || !video.duration) return;
  if (video.currentTime < 5 && !forcar) return;
  const pct = forcar ? 100 : Math.min(100, (video.currentTime / video.duration) * 100);
  const b = {
    tmdb_id: cur.tmdb_id, titulo: cur.titulo, capa: cur.capa, banner: cur.banner,
    categoria: cur.categoria, temporada: now.t, episodio: now.e, progresso_percent: Math.round(pct * 10) / 10,
  };
  localProgSave(b);
  enviar("/api/progresso", b).catch(() => {});
}

video.addEventListener("loadedmetadata", () => {
  if (pend && pend > 0 && pend < 95) video.currentTime = (video.duration * pend) / 100;
  pend = null;
});
video.addEventListener("timeupdate", () => { if (Date.now() - lastSave > 10000) { lastSave = Date.now(); save(); } });
video.addEventListener("pause", () => save());
video.addEventListener("ended", () => save(true));
video.addEventListener("error", () => {
  if (!video.getAttribute("src")) return;
  setHint(video.src.startsWith("http://127.0.0.1") ? "Stremio Desktop não encontrado. Abra o aplicativo e tente novamente." : "Erro ao reproduzir esta fonte. Tente outra.");
});

async function closeModal() {
  save();
  stopMedia();
  modal.classList.remove("open");
  modal.setAttribute("aria-hidden", "true");
  document.body.style.overflow = "";
  cur = null;
  try { progresso = await api("/api/progresso"); lembrar(progresso); if (tab === "inicio" && !$("#busca").value) buildRows(); } catch {}
}

/* ---------- Eventos ---------- */
document.addEventListener("click", (ev) => {
  const fav = ev.target.closest("[data-fav]");
  if (fav) { ev.stopPropagation(); return toggleFav(Number(fav.dataset.fav)); }
  const card = ev.target.closest("[data-id]");
  if (card && !modal.contains(card)) {
    const it = cache[Number(card.dataset.id)];
    if (it) openModal(it, { resume: !!card.dataset.resume });
  }
});
$$(".tab").forEach((b) => b.addEventListener("click", () => setTab(b.dataset.tab)));
$("#m-close").onclick = closeModal;
modal.addEventListener("click", (e) => { if (e.target === modal) closeModal(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && modal.classList.contains("open")) closeModal(); });
$("#m-fav").onclick = () => cur && toggleFav(cur.tmdb_id);
$("#m-season").onchange = (e) => { now = { t: Number(e.target.value), e: 1 }; renderEps(); };
$("#m-eps").addEventListener("click", (e) => { const b = e.target.closest("[data-ep]"); if (b) playEpisode(now.t, Number(b.dataset.ep)); });
$("#m-filters").addEventListener("click", (e) => { const c = e.target.closest("[data-f]"); if (c) { filtro = c.dataset.f; renderSources(false); } });
$("#m-sources").addEventListener("click", (e) => { const b = e.target.closest("[data-src]"); if (b) playSource(Number(b.dataset.src)); });

let debounce;
$("#busca").addEventListener("input", (e) => {
  clearTimeout(debounce);
  const q = e.target.value.trim();
  debounce = setTimeout(async () => {
    const token = ++buscaToken;
    if (q.length < 2) return setTab(tab);
    try {
      const r = await api(`/api/catalogo?q=${encodeURIComponent(q)}`);
      if (token !== buscaToken) return;
      lembrar(r);
      showGrid(`Resultados para “${esc(q)}”`, r, "Nada encontrado. Tente outro título.");
    } catch {
      showGrid("Busca indisponível", [], "Não foi possível consultar o catálogo agora.");
    }
  }, 400);
});

/* ---------- Início ---------- */
(async () => {
  try { const l = await api("/api/lista"); lembrar(l); lista = new Set(l.map((i) => i.tmdb_id)); } catch {}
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
    a.textContent = (SESSAO.nome || "AB").trim().slice(0, 2).toUpperCase();
    a.title = `${SESSAO.nome} · clique para sair`;
  } else a.title = "Entrar na sua conta";
  const acao = () => {
    if (!SESSAO) return (location.href = "login.html");
    if (confirm("Sair da conta?")) {
      ["ab_token", "ab_user", "ab_convidado"].forEach((k) => localStorage.removeItem(k));
      location.href = "login.html";
    }
  };
  a.addEventListener("click", acao);
  a.addEventListener("keydown", (e) => { if (e.key === "Enter") acao(); });
})();
