// Troque pela URL do seu backend no Render (use a mesma do app.js)
const API_URL = "http://localhost:5000";
// Client ID do Google (Google Cloud Console > APIs e serviços > Credenciais). Vazio = botão do Google oculto.
const GOOGLE_CLIENT_ID = "";

if (localStorage.getItem("ab_token")) location.replace("index.html");

const $ = (s) => document.querySelector(s);
let modo = "entrar";

function msg(t, tipo) {
  const m = $("#msg");
  m.textContent = t || "";
  m.className = "msg" + (tipo === "info" ? " info" : "");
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
  localStorage.setItem("ab_token", d.token);
  localStorage.setItem("ab_user", JSON.stringify(d.usuario));
  localStorage.removeItem("ab_convidado");
  location.replace("index.html");
}
async function enviar(path, body) {
  $("#enviar").disabled = true;
  msg("");
  const lento = setTimeout(() => msg("Acordando o servidor... na primeira vez pode levar cerca de 1 minuto.", "info"), 4000);
  try {
    const r = await fetch(API_URL + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.erro || "Algo deu errado. Tente de novo.");
    concluir(d);
  } catch (e) {
    msg(e instanceof TypeError ? "Não foi possível falar com o servidor. Confira o API_URL ou entre sem conta." : e.message);
  } finally {
    clearTimeout(lento);
    $("#enviar").disabled = false;
  }
}

document.querySelectorAll(".seg button").forEach((b) => b.addEventListener("click", () => setModo(b.dataset.modo)));
$("#form").addEventListener("submit", (e) => {
  e.preventDefault();
  const nome = $("#nome").value.trim(), email = $("#email").value.trim(), senha = $("#senha").value;
  if (modo === "criar" && nome.length < 2) return msg("Informe seu nome.");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return msg("Informe um e-mail válido.");
  if (!senha) return msg("Informe sua senha.");
  if (modo === "criar" && senha.length < 8) return msg("A senha precisa ter pelo menos 8 caracteres.");
  enviar(modo === "criar" ? "/api/auth/registro" : "/api/auth/login", { nome, email, senha });
});
$("#convidado").addEventListener("click", () => {
  localStorage.setItem("ab_convidado", "1");
  location.replace("index.html");
});

function iniciarGoogle() {
  if (!GOOGLE_CLIENT_ID || !window.google) return;
  $("#google-bloco").hidden = false;
  google.accounts.id.initialize({ client_id: GOOGLE_CLIENT_ID, callback: (r) => enviar("/api/auth/google", { credential: r.credential }) });
  google.accounts.id.renderButton($("#google-btn"), { theme: "filled_black", size: "large", shape: "pill", text: "continue_with", locale: "pt-BR", width: 320 });
}
window.onGoogleLibraryLoad = iniciarGoogle;
if (window.google) iniciarGoogle();
