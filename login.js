// Troque pela URL do seu backend no Render (use a mesma do app.js)
const API_URL = "https://artbetter.onrender.com";
// Client ID do Google (Google Cloud Console > APIs e serviços > Credenciais). Vazio = botão do Google oculto.
let GOOGLE_CLIENT_ID = "";
let googleLibraryReady = false;
let googleInitialized = false;
try {
  if (localStorage.getItem("ab_token") && JSON.parse(localStorage.getItem("ab_user") || "null")) location.replace("index.html");
} catch {
  localStorage.removeItem("ab_token");
  localStorage.removeItem("ab_user");
}

const $ = (s) => document.querySelector(s);
const API_TIMEOUT_MS = 30000;
async function fetchApi(path, options = {}) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), API_TIMEOUT_MS);
  try {
    return await fetch(API_URL + path, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timeoutId);
  }
}
let modo = "entrar";
let identificador = "email";

function msg(t, tipo) {
  const m = $("#msg");
  m.textContent = t || "";
  m.className = "msg" + (tipo === "info" ? " info" : "");
}
function setIdentificador(tipo) {
  identificador = tipo;
  $("#email").hidden = tipo !== "email";
  $("#email").required = tipo === "email";
  $("#telefone").hidden = tipo !== "telefone";
  $("#telefone").required = tipo === "telefone";
  document.querySelectorAll(".identificador button").forEach((button) => {
    const ativo = button.dataset.identificador === tipo;
    button.classList.toggle("on", ativo);
    button.setAttribute("aria-selected", String(ativo));
  });
  setModo(modo);
}
function setModo(m) {
  modo = m;
  document.querySelectorAll(".seg button").forEach((b) => b.classList.toggle("on", b.dataset.modo === m));
  const criar = m === "criar";
  $("#nome").hidden = !criar;
  $("#nome").required = criar;
  $("#senha").autocomplete = criar ? "new-password" : "current-password";
  $("#senha").placeholder = criar ? "Senha (mínimo 8 caracteres)" : "Senha";
  $("#enviar").textContent = criar ? "Criar conta" : "Entrar";
  $("#titulo").textContent = criar ? "Crie sua conta no ARTBETTER" : "Entre para continuar assistindo";
  msg("");
}
function concluir(d) {
  if (!d?.token || !d?.usuario) throw new Error("O servidor não retornou uma sessão válida. Tente novamente.");
  localStorage.setItem("ab_token", d.token);
  localStorage.setItem("ab_user", JSON.stringify(d.usuario));
  location.replace("index.html");
}
async function requisicao(path, body) {
  const response = await fetchApi(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.erro || "Algo deu errado. Tente de novo.");
  return data;
}
async function enviar(path, body) {
  $("#enviar").disabled = true;
  msg("");
  const lento = setTimeout(() => msg("Acordando o servidor... na primeira vez pode levar cerca de 1 minuto.", "info"), 4000);
  try {
    concluir(await requisicao(path, body));
  } catch (e) {
    msg(e?.name === "AbortError" ? "O servidor demorou mais que o esperado. Tente novamente." : e instanceof TypeError ? "Não foi possível falar com o servidor. Confira sua conexão e tente novamente." : e.message || "Não foi possível entrar. Confira os dados e tente novamente.");
  } finally {
    clearTimeout(lento);
    $("#enviar").disabled = false;
  }
}

document.querySelectorAll(".seg button").forEach((b) => b.addEventListener("click", () => setModo(b.dataset.modo)));
document.querySelectorAll(".identificador button").forEach((b) => b.addEventListener("click", () => setIdentificador(b.dataset.identificador)));
$("#form").addEventListener("submit", (e) => {
  e.preventDefault();
  const nome = $("#nome").value.trim();
  const email = $("#email").value.trim();
  const telefone = $("#telefone").value.trim();
  const senha = $("#senha").value;
  if (modo === "criar" && nome.length < 2) return msg("Informe seu nome.");
  if (!senha) return msg("Informe sua senha.");
  if (modo === "criar" && senha.length < 8) return msg("A senha precisa ter pelo menos 8 caracteres.");
  if (identificador === "telefone") {
    if (!/^\+[1-9][0-9\s().-]{7,22}$/.test(telefone)) return msg("Informe o telefone com código do país, por exemplo +5511999999999.");
    return enviar(modo === "criar" ? "/api/auth/telefone/registro" : "/api/auth/telefone/login", { nome, telefone, senha });
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return msg("Informe um e-mail válido.");
  enviar(modo === "criar" ? "/api/auth/registro" : "/api/auth/login", { nome, email, senha });
});
function iniciarGoogle() {
  if (!window.google) return;
  googleLibraryReady = true;
  if (!GOOGLE_CLIENT_ID || googleInitialized) return;
  $("#google-btn").innerHTML = "";
  google.accounts.id.initialize({
    client_id: GOOGLE_CLIENT_ID,
    callback: (response) => enviar("/api/auth/google", { credential: response.credential }),
  });
  google.accounts.id.renderButton($("#google-btn"), {
    theme: "filled_black",
    size: "large",
    shape: "pill",
    text: "continue_with",
    locale: "pt-BR",
    width: 320,
  });
  googleInitialized = true;
}

async function carregarConfigGoogle() {
  try {
    const response = await fetchApi("/api/config");
    if (response.ok) {
      const config = await response.json();
      GOOGLE_CLIENT_ID = config.google_client_id || "";
    }
  } catch {}
  if (GOOGLE_CLIENT_ID && googleLibraryReady) iniciarGoogle();
}

$("#google-fallback").addEventListener("click", () => {
  if (!GOOGLE_CLIENT_ID) return msg("Configure GOOGLE_CLIENT_ID no ambiente do backend para ativar o login Google.");
  if (!googleLibraryReady) return msg("Aguarde o carregamento do login Google e tente novamente.");
  iniciarGoogle();
});

window.iniciarGoogle = iniciarGoogle;
carregarConfigGoogle();
if (window.google) iniciarGoogle();

