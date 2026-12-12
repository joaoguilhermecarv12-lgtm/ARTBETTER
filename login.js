(() => {
  const CANDIDATE_APIS = [
    localStorage.getItem("artbetter_api_url"),
    "https://artbetter-backend.onrender.com",
    "https://artbetter.onrender.com",
    window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1"
      ? "http://localhost:5000"
      : null,
  ].filter(Boolean);

  let activeApiBase = CANDIDATE_APIS[0];

  async function resolveApiBase() {
    for (const base of CANDIDATE_APIS) {
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 5000);
        const res = await fetch(`${base.replace(/\/$/, "")}/ping`, { signal: ctrl.signal });
        clearTimeout(t);
        if (res.ok) {
          activeApiBase = base.replace(/\/$/, "");
          localStorage.setItem("artbetter_api_url", activeApiBase);
          return activeApiBase;
        }
      } catch (_) {}
    }
    return activeApiBase;
  }

  async function apiFetch(path, options = {}) {
    const base = activeApiBase.replace(/\/$/, "");
    try {
      return await fetch(`${base}${path}`, options);
    } catch (err) {
      const fallback = await resolveApiBase();
      return fetch(`${fallback}${path}`, options);
    }
  }

  function getDeviceName() {
    const ua = navigator.userAgent || "";
    const browser = navigator.brave
      ? "Brave"
      : /Edg\//.test(ua)
        ? "Edge"
        : /OPR\//.test(ua)
          ? "Opera"
          : /Firefox\//.test(ua)
            ? "Firefox"
            : /Chrome\//.test(ua)
              ? "Chrome"
              : /Safari\//.test(ua)
                ? "Safari"
                : "Navegador";
    const platform = navigator.userAgentData?.platform || navigator.platform || "Dispositivo";
    return `${browser} · ${platform}`.slice(0, 80);
  }

  function authRequestHeaders() {
    return {
      "Content-Type": "application/json",
      "X-Device-Name": getDeviceName(),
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

  // Botões de mostrar/ocultar senha (olho)
  document.querySelectorAll(".toggle-senha-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const targetId = btn.getAttribute("data-target");
      const input = document.getElementById(targetId);
      if (!input) return;
      const isPassword = input.type === "password";
      input.type = isPassword ? "text" : "password";
      btn.setAttribute("aria-label", isPassword ? "Ocultar senha" : "Mostrar senha");
      btn.querySelector(".eye-open")?.classList.toggle("hidden", isPassword);
      btn.querySelector(".eye-closed")?.classList.toggle("hidden", !isPassword);
    });
  });

  const alertBox = document.getElementById("authAlert");
  function showAlert(msg, type = "info", devCode = "") {
    alertBox.className = `auth-alert ${type}`;
    alertBox.innerHTML = "";
    const textSpan = document.createElement("div");
    textSpan.textContent = msg;
    alertBox.appendChild(textSpan);

    if (devCode) {
      const codeBox = document.createElement("div");
      codeBox.className = "dev-code-pill";
      codeBox.title = "Clique para preencher automaticamente";
      codeBox.textContent = devCode;
      codeBox.addEventListener("click", () => {
        const otpInput = document.getElementById("otpCodigo");
        if (otpInput) otpInput.value = devCode;
      });
      alertBox.appendChild(codeBox);
    }
    alertBox.classList.remove("hidden");
  }

  function clearAlert() {
    alertBox.classList.add("hidden");
    alertBox.innerHTML = "";
  }

  // Controle de abas (Entrar / Criar conta) e método (E-mail / Telefone)
  let currentMode = "login";
  let currentMethod = "email";
  let pendingEmail = "";

  const heading = document.getElementById("authHeading");
  const subtitle = document.getElementById("authSubtitle");

  function syncForms() {
    clearAlert();
    document.querySelectorAll(".seg-tab").forEach((b) => {
      const active = b.dataset.mode === currentMode;
      b.classList.toggle("active", active);
      b.setAttribute("aria-selected", String(active));
    });
    document.querySelectorAll(".method-pill").forEach((b) => {
      b.classList.toggle("active", b.dataset.method === currentMethod);
    });

    document.getElementById("formLoginEmail").classList.toggle("hidden", !(currentMode === "login" && currentMethod === "email"));
    document.getElementById("formRegisterEmail").classList.toggle("hidden", !(currentMode === "register" && currentMethod === "email"));
    document.getElementById("formLoginPhone").classList.toggle("hidden", !(currentMode === "login" && currentMethod === "phone"));
    document.getElementById("formRegisterPhone").classList.toggle("hidden", !(currentMode === "register" && currentMethod === "phone"));

    if (currentMode === "login") {
      heading.textContent = "Entrar no ARTBETTER";
      subtitle.textContent = "Acesse sua conta para sincronizar sua lista e episódios assistidos.";
    } else {
      heading.textContent = "Criar sua conta";
      subtitle.textContent = "Cadastre-se gratuitamente para salvar seus animes e desenhos favoritos.";
    }
  }

  document.querySelectorAll(".seg-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      currentMode = btn.dataset.mode;
      syncForms();
    });
  });

  document.querySelectorAll(".method-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      currentMethod = btn.dataset.method;
      syncForms();
    });
  });

  function concluirLogin(data) {
    if (data.token) localStorage.setItem("artbetter_token", data.token);
    if (data.usuario) localStorage.setItem("artbetter_usuario", JSON.stringify(data.usuario));
    window.location.href = "index.html";
  }

  // 1. Login por E-mail
  document.getElementById("formLoginEmail").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector("button[type='submit']");
    btn.disabled = true;
    clearAlert();
    try {
      const email = document.getElementById("loginEmail").value.trim();
      const senha = document.getElementById("loginEmailSenha").value;
      const res = await apiFetch("/api/auth/login", {
        method: "POST",
        headers: authRequestHeaders(),
        body: JSON.stringify({ email, senha }),
      });
      const data = await res.json();
      if (!res.ok) {
        showAlert(data.erro || "Não foi possível entrar.", "error");
        return;
      }
      concluirLogin(data);
    } catch (_) {
      showAlert("Servidor iniciando no Render. Aguarde 15 segundos e tente novamente.", "error");
    } finally {
      btn.disabled = false;
    }
  });

  // 2. Cadastro por E-mail (Etapa 1: Solicitar código OTP)
  document.getElementById("formRegisterEmail").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector("button[type='submit']");
    btn.disabled = true;
    clearAlert();
    try {
      const nome = document.getElementById("regNome").value.trim();
      const email = document.getElementById("regEmail").value.trim().toLowerCase();
      const senha = document.getElementById("regEmailSenha").value;

      const res = await apiFetch("/api/auth/registro/solicitar-codigo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nome, email, senha }),
      });
      const data = await res.json();
      if (!res.ok) {
        showAlert(data.erro || "Erro ao solicitar código.", "error");
        return;
      }

      pendingEmail = email;
      document.getElementById("registerEmailStep1").classList.add("hidden");
      document.getElementById("registerEmailStep2").classList.remove("hidden");

      if (data.codigo_dev) {
        document.getElementById("otpCodigo").value = data.codigo_dev;
        showAlert(
          "Use o código de 6 dígitos abaixo para ativar sua conta:",
          "info",
          data.codigo_dev
        );
      } else {
        showAlert(data.mensagem || `Enviamos um código de 6 dígitos para ${email}.`, "info");
      }
    } catch (_) {
      showAlert("Servidor iniciando no Render. Aguarde 15 segundos e tente novamente.", "error");
    } finally {
      btn.disabled = false;
    }
  });

  // Cadastro por E-mail (Etapa 2: Confirmar OTP -> redireciona para Entrar)
  document.getElementById("btnConfirmarOtp").addEventListener("click", async () => {
    const btn = document.getElementById("btnConfirmarOtp");
    const codigo = document.getElementById("otpCodigo").value.replace(/\D/g, "");
    if (codigo.length !== 6) {
      showAlert("Digite os 6 dígitos do código de verificação.", "error");
      return;
    }
    btn.disabled = true;
    try {
      const res = await apiFetch("/api/auth/registro/confirmar-codigo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: pendingEmail, codigo }),
      });
      const data = await res.json();
      if (!res.ok) {
        showAlert(data.erro || "Código inválido.", "error");
        return;
      }

      // Reseta etapas e leva para a aba Entrar (sem login automático)
      document.getElementById("registerEmailStep2").classList.add("hidden");
      document.getElementById("registerEmailStep1").classList.remove("hidden");
      document.getElementById("otpCodigo").value = "";
      currentMode = "login";
      currentMethod = "email";
      syncForms();
      document.getElementById("loginEmail").value = pendingEmail;
      showAlert(data.mensagem || "Conta criada e verificada! Faça login para entrar.", "success");
    } catch (_) {
      showAlert("Erro de conexão ao confirmar código.", "error");
    } finally {
      btn.disabled = false;
    }
  });

  document.getElementById("btnReenviarOtp").addEventListener("click", async () => {
    if (!pendingEmail) return;
    try {
      const res = await apiFetch("/api/auth/registro/reenviar-codigo", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: pendingEmail }),
      });
      const data = await res.json();
      if (!res.ok) {
        showAlert(data.erro || "Não foi possível reenviar.", "error");
        return;
      }
      if (data.codigo_dev) {
        document.getElementById("otpCodigo").value = data.codigo_dev;
        showAlert("Novo código gerado:", "info", data.codigo_dev);
      } else {
        showAlert("Novo código enviado para o seu e-mail!", "info");
      }
    } catch (_) {
      showAlert("Erro ao reenviar código.", "error");
    }
  });

  document.getElementById("btnVoltarCadastro").addEventListener("click", () => {
    document.getElementById("registerEmailStep2").classList.add("hidden");
    document.getElementById("registerEmailStep1").classList.remove("hidden");
    clearAlert();
  });

  // 3. Login por Telefone
  document.getElementById("formLoginPhone").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector("button[type='submit']");
    btn.disabled = true;
    clearAlert();
    try {
      const telefone = document.getElementById("loginPhone").value.trim();
      const senha = document.getElementById("loginPhoneSenha").value;
      const res = await apiFetch("/api/auth/telefone/login", {
        method: "POST",
        headers: authRequestHeaders(),
        body: JSON.stringify({ telefone, senha }),
      });
      const data = await res.json();
      if (!res.ok) {
        showAlert(data.erro || "Falha ao entrar.", "error");
        return;
      }
      concluirLogin(data);
    } catch (_) {
      showAlert("Servidor iniciando no Render. Tente novamente em instantes.", "error");
    } finally {
      btn.disabled = false;
    }
  });

  // 4. Cadastro por Telefone -> redireciona para Entrar
  document.getElementById("formRegisterPhone").addEventListener("submit", async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector("button[type='submit']");
    btn.disabled = true;
    clearAlert();
    try {
      const nome = document.getElementById("regPhoneNome").value.trim();
      const telefone = document.getElementById("regPhone").value.trim();
      const senha = document.getElementById("regPhoneSenha").value;
      const res = await apiFetch("/api/auth/telefone/registro", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nome, telefone, senha }),
      });
      const data = await res.json();
      if (!res.ok) {
        showAlert(data.erro || "Erro ao cadastrar telefone.", "error");
        return;
      }
      currentMode = "login";
      currentMethod = "phone";
      syncForms();
      document.getElementById("loginPhone").value = telefone;
      showAlert(data.mensagem || "Conta criada! Faça login para entrar.", "success");
    } catch (_) {
      showAlert("Erro de conexão com o servidor.", "error");
    } finally {
      btn.disabled = false;
    }
  });

  // Inicializa resolução do backend e Google OAuth se configurado
  (async () => {
    await resolveApiBase();
    try {
      const res = await apiFetch("/api/config");
      if (!res.ok) return;
      const cfg = await res.json();
      if (cfg.google_client_id && window.google?.accounts?.id) {
        document.getElementById("googleSection").classList.remove("hidden");
        window.google.accounts.id.initialize({
          client_id: cfg.google_client_id,
          callback: async (response) => {
            try {
              const authRes = await apiFetch("/api/auth/google", {
                method: "POST",
                headers: authRequestHeaders(),
                body: JSON.stringify({ credential: response.credential }),
              });
              const authData = await authRes.json();
              if (authRes.ok) concluirLogin(authData);
              else showAlert(authData.erro || "Falha no login com Google.", "error");
            } catch (_) {
              showAlert("Erro ao autenticar com Google.", "error");
            }
          },
        });
        window.google.accounts.id.renderButton(document.getElementById("googleBtnContainer"), {
          theme: "filled_black",
          size: "large",
          shape: "pill",
          width: 340,
        });
      }
    } catch (_) {}
  })();
})();
