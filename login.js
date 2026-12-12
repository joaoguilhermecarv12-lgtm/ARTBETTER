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
let cadastroPendente = null;
let cooldownTimer = null;

const DOMINIOS_DESCARTAVEIS = new Set([
  "tempmail.com", "temp-mail.org", "10minutemail.com", "guerrillamail.com",
  "mailinator.com", "yopmail.com", "sharklasers.com", "throwawaymail.com",
  "getnada.com", "trashmail.com", "fakeinbox.com", "dispostable.com",
  "maildrop.cc", "mintemail.com", "emailondeck.com", "mohmal.com"
]);

const TYPOS_DOMINIO = {
  "gmal.com": "gmail.com",
  "gmial.com": "gmail.com",
  "gamil.com": "gmail.com",
  "gnail.com": "gmail.com",
  "gmail.con": "gmail.com",
  "gmail.co": "gmail.com",
  "gmail.com.br": "gmail.com",
  "hotmal.com": "hotmail.com",
  "outlok.com": "outlook.com"
};

function validarEmailRigoroso(emailRaw) {
  const email = String(emailRaw || "").trim().toLowerCase();
  if (!email || !email.includes("@")) return { valido: false, erro: "Informe um endereço de e-mail válido." };

  const partes = email.split("@");
  if (partes.length !== 2) return { valido: false, erro: "Formato de e-mail inválido." };

  const [usuario, dominio] = partes;
  if (!usuario || !dominio || !dominio.includes(".")) {
    return { valido: false, erro: "Informe um domínio de e-mail válido (ex.: nome@gmail.com)." };
  }

  if (TYPOS_DOMINIO[dominio]) {
    return { valido: false, erro: `Domínio inválido. Você quis dizer @${TYPOS_DOMINIO[dominio]}?` };
  }

  if (DOMINIOS_DESCARTAVEIS.has(dominio)) {
    return { valido: false, erro: "E-mails temporários ou descartáveis não são permitidos. Use um Gmail ou e-mail pessoal real." };
  }

  // Regras oficiais do Google para contas @gmail.com / @googlemail.com
  if (dominio === "gmail.com" || dominio === "googlemail.com") {
    const baseUsuario = usuario.split("+")[0];
    if (baseUsuario.length < 6 || baseUsuario.length > 30) {
      return { valido: false, erro: "Endereços do Gmail precisam ter entre 6 e 30 caracteres antes do @gmail.com." };
    }
    if (!/^[a-z0-9.]+$/.test(baseUsuario)) {
      return { valido: false, erro: "Endereços do Gmail aceitam apenas letras (a-z), números (0-9) e pontos (.)." };
    }
    if (baseUsuario.startsWith(".") || baseUsuario.endsWith(".") || baseUsuario.includes("..")) {
      return { valido: false, erro: "Formato de usuário do Gmail inválido (não pode começar, terminar ou repetir pontos)." };
    }
  } else if (!/^[a-z0-9._%+-]{2,64}@[a-z0-9.-]+\.[a-z]{2,}$/.test(email)) {
    return { valido: false, erro: "Informe um endereço de e-mail válido." };
  }

  return { valido: true, email };
}

function msg(t, tipo) {
  const m = $("#msg");
  m.textContent = t || "";
  m.className = "msg" + (tipo === "info" ? " info" : tipo === "ok" ? " ok" : "");
}

function msgCodigo(t, tipo) {
  const m = $("#msg-codigo");
  m.textContent = t || "";
  m.className = "msg" + (tipo === "info" ? " info" : tipo === "ok" ? " ok" : "");
}

function iniciarCooldownReenvio(segundos = 60) {
  clearInterval(cooldownTimer);
  const btn = $("#reenviar-codigo");
  let restante = segundos;
  btn.disabled = true;
  btn.textContent = `Reenviar em ${restante}s`;
  cooldownTimer = setInterval(() => {
    restante -= 1;
    if (restante <= 0) {
      clearInterval(cooldownTimer);
      btn.disabled = false;
      btn.textContent = "Reenviar código";
    } else {
      btn.textContent = `Reenviar em ${restante}s`;
    }
  }, 1000);
}

function setSenhaVisivel(visivel) {
  const input = $("#senha"), botao = $("#pw-toggle");
  input.type = visivel ? "text" : "password";
  botao.setAttribute("aria-label", visivel ? "Ocultar senha" : "Mostrar senha");
  botao.setAttribute("aria-pressed", String(visivel));
}
$("#pw-toggle").addEventListener("click", () => {
  setSenhaVisivel($("#senha").type === "password");
  $("#senha").focus();
});

function mostrarEtapaCodigo(dados, codigoDev) {
  cadastroPendente = dados;
  $("#form").hidden = true;
  $("#modo-tabs").hidden = true;
  $("#identificador-tabs").hidden = true;
  $("#google-bloco").hidden = true;
  $("#form-codigo").hidden = false;
  $("#titulo").textContent = "Confirme seu e-mail";
  const desc = $("#verify-desc");
  desc.replaceChildren();
  const forte = document.createElement("strong");
  forte.textContent = dados.email;
  desc.append(codigoDev ? "Modo de teste: o servidor ainda não tem um provedor de e-mail configurado. Use o código abaixo para validar " : "Enviamos um código de 6 dígitos para ", forte, codigoDev ? "." : ". Digite abaixo para validar seu Gmail.");
  $("#codigo").value = "";
  msgCodigo(codigoDev ? `Seu código de verificação: ${codigoDev}` : "", codigoDev ? "info" : undefined);
  iniciarCooldownReenvio(60);
  setTimeout(() => $("#codigo").focus(), 50);
}

function voltarParaFormulario(manterMensagem = false) {
  clearInterval(cooldownTimer);
  cadastroPendente = null;
  $("#form-codigo").hidden = true;
  $("#form").hidden = false;
  $("#modo-tabs").hidden = false;
  $("#identificador-tabs").hidden = false;
  $("#google-bloco").hidden = false;
  if (!manterMensagem) msg("");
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

function setModo(m, { preservarMensagem = false } = {}) {
  modo = m;
  setSenhaVisivel(false);
  voltarParaFormulario(preservarMensagem);
  document.querySelectorAll(".seg button").forEach((b) => b.classList.toggle("on", b.dataset.modo === m));
  const criar = m === "criar";
  $("#nome").hidden = !criar;
  $("#nome").required = criar;
  $("#senha").autocomplete = criar ? "new-password" : "current-password";
  $("#senha").placeholder = criar ? "Senha (mínimo 8 caracteres)" : "Senha";
  $("#enviar").textContent = criar ? "Validar e-mail e criar conta" : "Entrar";
  $("#titulo").textContent = criar ? "Crie sua conta no ARTBETTER" : "Entre para continuar assistindo";
  if (!preservarMensagem) msg("");
}

function concluirLogin(d) {
  if (!d?.token || !d?.usuario) throw new Error("O servidor não retornou uma sessão válida. Tente novamente.");
  localStorage.setItem("ab_token", d.token);
  localStorage.setItem("ab_user", JSON.stringify(d.usuario));
  location.replace("index.html");
}

function irParaTelaDeLoginAposCadastro(emailOuTelefone) {
  // Garante que nenhuma sessão seja salva automaticamente ao criar conta
  localStorage.removeItem("ab_token");
  localStorage.removeItem("ab_user");
  $("#nome").value = "";
  $("#senha").value = "";
  if (identificador === "email" && emailOuTelefone) {
    $("#email").value = emailOuTelefone;
  } else if (identificador === "telefone" && emailOuTelefone) {
    $("#telefone").value = emailOuTelefone;
  }
  setModo("entrar", { preservarMensagem: true });
  msg("Conta criada e verificada com sucesso! Agora digite sua senha e clique em Entrar.", "ok");
  setTimeout(() => $("#senha").focus(), 60);
}

async function requisicao(path, body) {
  const response = await fetchApi(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const erro = new Error(data.erro || "Algo deu errado. Tente de novo.");
    erro.status = response.status;
    erro.data = data;
    throw erro;
  }
  return data;
}

async function enviar(path, body, { aposCriarConta = false, identificadorUsado = "" } = {}) {
  $("#enviar").disabled = true;
  msg("");
  const lento = setTimeout(() => msg("Acordando o servidor... na primeira vez pode levar cerca de 1 minuto.", "info"), 4000);
  try {
    const resposta = await requisicao(path, body);
    if (aposCriarConta) {
      irParaTelaDeLoginAposCadastro(identificadorUsado);
    } else {
      concluirLogin(resposta);
    }
  } catch (e) {
    if (e?.data?.requer_verificacao && body?.email) {
      mostrarEtapaCodigo({ email: body.email });
      msgCodigo(e.message || "Digite o código de 6 dígitos enviado para o seu e-mail.", "info");
      return;
    }
    msg(
      e?.name === "AbortError"
        ? "O servidor demorou mais que o esperado. Tente novamente."
        : e instanceof TypeError
          ? "Não foi possível falar com o servidor. Confira sua conexão e tente novamente."
          : e.message || "Não foi possível continuar. Confira os dados e tente novamente."
    );
  } finally {
    clearTimeout(lento);
    $("#enviar").disabled = false;
  }
}

async function solicitarCodigoCadastro({ nome, email, senha }) {
  $("#enviar").disabled = true;
  msg("");
  const lento = setTimeout(() => msg("Enviando código de verificação para seu e-mail...", "info"), 3000);
  try {
    const res = await requisicao("/api/auth/registro/solicitar-codigo", { nome, email, senha });
    mostrarEtapaCodigo({ nome, email, senha }, res?.codigo_dev);
  } catch (e) {
    msg(
      e?.name === "AbortError"
        ? "O servidor demorou mais que o esperado. Tente novamente."
        : e instanceof TypeError
          ? "Não foi possível falar com o servidor. Confira sua conexão e tente novamente."
          : e.message || "Não foi possível enviar o código de verificação."
    );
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
  const email = $("#email").value.trim().toLowerCase();
  const telefone = $("#telefone").value.trim();
  const senha = $("#senha").value;

  if (modo === "criar" && nome.length < 2) return msg("Informe seu nome.");
  if (!senha) return msg("Informe sua senha.");
  if (modo === "criar" && senha.length < 8) return msg("A senha precisa ter pelo menos 8 caracteres.");

  if (identificador === "telefone") {
    if (!/^\+[1-9][0-9\s().-]{7,22}$/.test(telefone)) {
      return msg("Informe o telefone com código do país, por exemplo +5511999999999.");
    }
    if (modo === "criar") {
      return enviar("/api/auth/telefone/registro", { nome, telefone, senha }, { aposCriarConta: true, identificadorUsado: telefone });
    }
    return enviar("/api/auth/telefone/login", { telefone, senha });
  }

  const checkEmail = validarEmailRigoroso(email);
  if (!checkEmail.valido) return msg(checkEmail.erro);

  if (modo === "criar") {
    return solicitarCodigoCadastro({ nome, email: checkEmail.email, senha });
  }

  enviar("/api/auth/login", { email: checkEmail.email, senha });
});

$("#codigo").addEventListener("input", (e) => {
  e.target.value = e.target.value.replace(/\D/g, "").slice(0, 6);
});

$("#form-codigo").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!cadastroPendente?.email) return voltarParaFormulario();
  const codigo = $("#codigo").value.replace(/\D/g, "");
  if (codigo.length !== 6) return msgCodigo("Digite os 6 dígitos enviados para o seu e-mail.");

  $("#confirmar-codigo").disabled = true;
  msgCodigo("");
  try {
    await requisicao("/api/auth/registro/confirmar-codigo", {
      email: cadastroPendente.email,
      codigo,
    });
    const emailVerificado = cadastroPendente.email;
    irParaTelaDeLoginAposCadastro(emailVerificado);
  } catch (err) {
    msgCodigo(err.message || "Código inválido ou expirado. Tente novamente.");
  } finally {
    $("#confirmar-codigo").disabled = false;
  }
});

$("#reenviar-codigo").addEventListener("click", async () => {
  if (!cadastroPendente?.email) return;
  msgCodigo("");
  try {
    const res = await requisicao("/api/auth/registro/reenviar-codigo", { email: cadastroPendente.email });
    iniciarCooldownReenvio(60);
    msgCodigo(
      res?.codigo_dev
        ? `Novo código de verificação: ${res.codigo_dev}`
        : "Novo código enviado! Confira sua caixa de entrada e o spam.",
      "ok"
    );
  } catch (err) {
    msgCodigo(err.message || "Não foi possível reenviar o código agora.");
  }
});

$("#voltar-cadastro").addEventListener("click", () => {
  setModo("criar");
  $("#email").focus();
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
