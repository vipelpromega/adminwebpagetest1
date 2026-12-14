// Panel de administración. Acceso: Google + verificación en dos pasos (TOTP).
// Toda autorización real se comprueba en el servidor (supabase/schema.sql, funciones admin_*);
// esta página solo muestra la interfaz. Los datos que vienen del servidor (nombres, correos...)
// se insertan siempre como TEXTO, nunca como HTML.
(function () {
  "use strict";

  var cfg = window.PANEL_CONFIG || {};
  var raiz = document.getElementById("raiz");
  var html = document.documentElement;
  var sb = null;
  var admin = null;            // { id, email } cuando el servidor concedió el acceso
  var generacion = 0;          // sirve para ignorar respuestas que llegan tarde
  var limpiezas = [];          // se ejecutan al salir de una vista
  var inactividad = { timer: null, manejador: null };
  var principal = null, titulo = null, subtitulo = null, enlaces = {};

  /* ---------- Utilidades ---------- */
  function el(tag, props) {
    var n = document.createElement(tag);
    Object.keys(props || {}).forEach(function (k) {
      var v = props[k];
      if (v == null || v === false) return;
      if (k === "class") n.className = v;
      else if (k.indexOf("on") === 0 && typeof v === "function") n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v === true ? "" : v);
    });
    anadir(n, Array.prototype.slice.call(arguments, 2));
    return n;
  }
  function anadir(padre, hijos) {
    hijos.forEach(function (c) {
      if (c == null || c === false) return;
      if (Array.isArray(c)) anadir(padre, c);
      else padre.appendChild(typeof c === "string" || typeof c === "number" ? document.createTextNode(String(c)) : c);
    });
  }
  function vaciar(n) { while (n.firstChild) n.removeChild(n.firstChild); }

  function fmtFecha(iso) {
    if (!iso) return "—";
    var d = new Date(iso);
    return isNaN(d) ? "—" : d.toLocaleString("es-PE", { dateStyle: "medium", timeStyle: "short" });
  }
  function fmtBytes(n) {
    if (n < 1024) return n + " B";
    if (n < 1048576) return (n / 1024).toFixed(0) + " KB";
    return (n / 1048576).toFixed(1) + " MB";
  }

  function msg(r) {
    switch (r && r.error) {
      case "nombre_formato": return "El nombre debe tener entre 2 y 80 caracteres y al menos una letra.";
      case "no_encontrada": return "Esa clave ya no existe.";
      case "no_autorizado": return "Tu cuenta no está autorizada.";
      case "maestra_no_definida": return "Todavía no fijaste la contraseña maestra. Hazlo una vez en Supabase (SQL Editor); las instrucciones están al final de schema.sql.";
      case "maestra_incorrecta": return "La contraseña maestra no es correcta.";
      case "clave_formato": return "La contraseña nueva debe tener entre 8 y 72 caracteres.";
      case "nada_que_borrar": return "No hay registros seleccionados.";
      case "sin_cuenta": return "Esta clave todavía no tiene cuenta.";
      case "rol_repetido": return "Ya existe un rol con ese nombre.";
      case "rol_invalido": return "Revisa los datos del rol: nombre (1-30), descripción (hasta 200), prioridad (1-999) y colores válidos.";
      case "rol_sistema": return "Los roles del sistema no se pueden borrar.";
      case "solo_consola": return "El rol de Fundador solo se asigna desde la Consola.";
      case "demasiados_roles": return "Ya hay demasiados roles (máximo 40).";
      case "no_existe": return "Ese rol ya no existe.";
      case "automatico": return "Las insignias de antigüedad se dan solas; no se asignan a mano.";
      case "fundador": return "No se puede eliminar la cuenta del Fundador.";
      case "estado": return "Estado no válido.";
      case "fecha": return "La fecha no es válida (entre 2020 y un año a partir de hoy).";
      case "nivel": return "Elige el nivel: Crítico o Moderado.";
      case "titulo_vacio": return "Escribe un título.";
      case "titulo_largo": return "El título es demasiado largo (máx. 80 caracteres).";
      case "texto_vacio": return "Escribe una descripción.";
      case "texto_largo": return "La descripción es demasiado larga (máx. 500 caracteres).";
      case "maximo": return "Ya hay 6 advertencias activas. Retira alguna antes de enviar otra.";
      case "espera": return "Demasiados intentos. Espera " + (r.segundos || 60) + " s.";
      case "permiso": return "El servidor rechazó la petición.";
      case "sin_script": return "El servidor no está listo: falta ejecutar supabase/schema.sql en Supabase.";
      case "red": return "No se pudo conectar con el servidor.";
      default: return "Ocurrió un error. Inténtalo de nuevo.";
    }
  }

  function copiar(texto, boton, etiqueta) {
    var falla = function () { boton.textContent = "Selecciona y copia (Ctrl+C)"; };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(texto).then(function () {
        boton.textContent = "Copiado";
        setTimeout(function () { boton.textContent = etiqueta; }, 1500);
      }, falla);
    } else falla();
  }

  var ICONOS = {
    panel: '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>',
    estado: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
    consola: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 9l3 3-3 3M12 15h5"/>',
    autenticacion: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9"/><path d="M16 7l3 3"/><path d="M14 9l2 2"/>',
    perfiles: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.5 3-6 6.5-6s6.5 2.5 6.5 6"/><circle cx="17.5" cy="9" r="2.5"/><path d="M18 14.2c2.3.3 3.8 2.2 3.8 4.8"/>',
    solicitudes: '<path d="M4 5h16v11H8l-4 4V5z"/><path d="M8 9.5h8M8 12.5h5"/>',
    roles: '<path d="M12 3l7 3v5c0 4.4-2.9 8.2-7 10-4.1-1.8-7-5.6-7-10V6l7-3z"/><path d="M9 12l2.2 2.2L15.2 10"/>',
    mantenimiento: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3.5 17.5a1.8 1.8 0 0 0 2.5 2.5l5.8-5.8a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.2-.5-.5-2.2z"/>',
    registros: '<path d="M8 6h13M8 12h13M8 18h13"/><path d="M3 6h.01M3 12h.01M3 18h.01"/>',
    red: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',
    menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    salir: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/>'
  };
  var ICONOS_OJO = {
    abierto: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
    tachado: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.6 6.1A10.6 10.6 0 0 1 12 6c6.5 0 10 6 10 6a17 17 0 0 1-3.2 3.9"/><path d="M6.6 6.7C3.7 8.4 2 12 2 12s3.5 6 10 6c1.6 0 3-.3 4.3-.9"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>'
  };
  function icono(nombre) {
    var s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    s.setAttribute("viewBox", "0 0 24 24");
    s.setAttribute("aria-hidden", "true");
    s.innerHTML = ICONOS[nombre]; // texto fijo del código, nunca datos del servidor
    return s;
  }

  /* ---------- Servidor ---------- */
  // Siempre devuelve { ok, ... , ms }; nunca lanza errores.
  function api(nombre, args) {
    var t0 = performance.now();
    return sb.rpc(nombre, args || {}).then(function (res) {
      var ms = Math.round(performance.now() - t0);
      if (res.error) {
        var codigo = String(res.error.code || "");
        if (res.status === 401 || res.status === 403) return { ok: false, error: "permiso", ms: ms };
        if (res.status === 404 || codigo === "PGRST202") return { ok: false, error: "sin_script", ms: ms };
        if (!res.status) return { ok: false, error: "red", ms: ms };
        return { ok: false, error: "servidor", ms: ms };
      }
      var d = res.data;
      if (!d || typeof d !== "object") return { ok: false, error: "servidor", ms: ms };
      if (d.ok === false && d.error === "no_autorizado" && admin) {
        admin = null;
        pantallaNoAutorizado();
      }
      d.ms = ms;
      return d;
    }, function () { return { ok: false, error: "red" }; });
  }

  /* ---------- Pantallas de acceso ---------- */
  function pantalla() {
    detenerTodo();
    vaciar(raiz);
    raiz.appendChild(el("div", { class: "gate" },
      el("div", { class: "gate-card" }, Array.prototype.slice.call(arguments))));
  }

  function campoTexto(o) {
    var input = el("input", {
      id: "campo-" + o.id, class: "f-input", type: o.tipo || "text", maxlength: o.max,
      autocomplete: o.autocomplete || "off", inputmode: o.inputmode, spellcheck: "false"
    });
    var grupo = el("div", { class: "f-group" },
      o.etiqueta ? el("label", { class: "f-label", "for": "campo-" + o.id }, o.etiqueta) : null,
      el("div", { class: "f-box" }, input),
      o.ayuda ? el("p", { class: "f-hint" }, o.ayuda) : null);
    return { grupo: grupo, input: input };
  }

  // Botones con texto largo → solo icono (el texto queda como tooltip y para lectores de pantalla)
  var ICO_BTN = {
    mas: '<path d="M12 5v14M5 12h14"/>', check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    refresh: '<path d="M21 12a9 9 0 1 1-3-6.7"/><path d="M21 4v5h-5"/>',
    seleccionar: '<rect x="3" y="4" width="5" height="5" rx="1"/><rect x="3" y="14" width="5" height="5" rx="1"/><path d="M12 6.5h9M12 16.5h9"/>',
    todo: '<path d="M3 7l2.5 2.5L10 5"/><path d="M3 16l2.5 2.5L10 14"/><path d="M14 7h7M14 16h7"/>',
    borrar: '<path d="M4 7h16M10 11v6M14 11v6"/><path d="M6 7l1 13h10l1-13"/><path d="M9 7V4h6v3"/>',
    mas_filas: '<path d="M6 9l6 6 6-6"/>',
    desbloquear: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-1.9"/>',
    clave: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9"/><path d="M16 7l3 3"/>',
    suspender: '<circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/>',
    reactivar: '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l3 3 5-6"/>',
    descartar: '<path d="M6 6l12 12M18 6L6 18"/>',
    imagen: '<rect x="3.5" y="5" width="17" height="14" rx="2"/><circle cx="9" cy="10" r="1.6"/><path d="M4 17l5-4.5 4 3.5 3-2.5 4 3.5"/>',
    cuenta_borrar: '<circle cx="10" cy="8" r="3.5"/><path d="M3.5 20c0-3.5 2.8-6 6.5-6 1.5 0 2.8.4 3.8 1.1"/><path d="M16 17l5 0"/>'
  };
  function iconizar(b, ic, tip) {
    tip = tip || b.textContent;
    b.classList.add("btn-i"); b.setAttribute("data-tooltip", tip); b.setAttribute("aria-label", tip);
    b.textContent = "";
    var svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"); svg.setAttribute("viewBox", "0 0 24 24"); svg.innerHTML = ICO_BTN[ic];
    var i = el("span", { class: "btn-ico", "aria-hidden": "true" }); i.appendChild(svg);
    b.appendChild(i); b.appendChild(el("span", { class: "btn-txt" }, tip));
    return b;
  }
  function rotular(b, tip) {
    if (!b.classList.contains("btn-i")) { b.textContent = tip; return; }
    b.setAttribute("data-tooltip", tip); b.setAttribute("aria-label", tip); b.querySelector(".btn-txt").textContent = tip;
  }

  // Cierra una ventana flotante con animación de salida (y la quita del DOM al terminar)
  function quitarAnimado(fondo) {
    if (!fondo || !fondo.isConnected || fondo.classList.contains("saliendo")) return;
    fondo.classList.add("saliendo");
    var fin = function () { fondo.remove(); };
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) { fin(); return; }
    fondo.addEventListener("animationend", function (e) { if (e.target === fondo) fin(); });
    setTimeout(fin, 400);
  }
  function viva(fondo) { return !!fondo && fondo.isConnected && !fondo.classList.contains("saliendo"); }

  function pantallaCargando() {
    pantalla(el("h1", { class: "gate-prompt" }, "Panel de administración"), el("p", { class: "muted" }, "Cargando…"));
  }

  function pantallaError(texto) {
    pantalla(
      el("h1", { class: "gate-prompt" }, "No se pudo continuar"),
      el("p", { class: "muted" }, texto),
      el("button", { type: "button", class: "gate-btn", onclick: arrancar }, "Reintentar"),
      el("button", { type: "button", class: "gate-link", onclick: function () { cerrarSesion(); } }, "Cerrar sesión"));
  }

  function mostrarLogin(mensaje) {
    var error = el("p", { class: "f-error", role: "alert" }, mensaje || "");
    pantalla(
      el("h1", { class: "gate-prompt" }, "Panel de administración"),
      el("button", {
        type: "button", class: "gate-btn", onclick: function () {
          sb.auth.signInWithOAuth({
            provider: cfg.proveedor || "github",
            options: { redirectTo: location.origin + location.pathname }
          }).then(function (r) {
            if (r && r.error) error.textContent = "No se pudo iniciar el acceso.";
          });
        }
      }, "Iniciar sesión con " + (cfg.proveedor === "google" ? "Google" : "GitHub")),
      error);
  }

  function formularioCodigo(factorId, textoBoton) {
    var campo = campoTexto({
      id: "totp", etiqueta: "Código de 6 dígitos de tu app:", max: 7, inputmode: "numeric",
      autocomplete: "one-time-code"
    });
    var error = el("p", { class: "f-error", role: "alert" });
    var boton = el("button", { type: "submit", class: "gate-btn" }, textoBoton);
    var form = el("form", {
      novalidate: true, onsubmit: function (e) {
        e.preventDefault();
        var c = String(campo.input.value || "").replace(/\D/g, "");
        if (c.length !== 6) { error.textContent = "Escribe los 6 dígitos de tu app."; return; }
        boton.disabled = true;
        error.textContent = "";
        sb.auth.mfa.challengeAndVerify({ factorId: factorId, code: c }).then(function (res) {
          if (res.error) {
            boton.disabled = false;
            error.textContent = "Código incorrecto. Revisa que la hora de tu teléfono sea automática.";
            campo.input.select();
            return;
          }
          return entrarAlPanel();
        }, function () { boton.disabled = false; error.textContent = msg({ error: "red" }); });
      }
    }, campo.grupo, error, boton);
    return form;
  }

  function pantallaVerificar(factorId) {
    pantalla(
      el("h1", { class: "gate-prompt" }, "Verificación en dos pasos"),
      el("p", { class: "muted" }, "Abre tu app de autenticación y escribe el código actual."),
      formularioCodigo(factorId, "Verificar"),
      el("button", { type: "button", class: "gate-link", onclick: function () { cerrarSesion(); } }, "Cerrar sesión"));
    var i = document.getElementById("campo-totp");
    if (i) i.focus();
  }

  function pantallaEnrolar(f) {
    var img = el("img", { class: "qr", alt: "Código QR para tu app de autenticación", width: "200", height: "200" });
    img.src = f.totp.qr_code; // imagen generada por el servidor de autenticación (data:)
    pantalla(
      el("h1", { class: "gate-prompt" }, "Activa la verificación en dos pasos"),
      el("p", { class: "muted" }, "Escanea el QR con una app de autenticación (Google Authenticator, Microsoft Authenticator, Authy…) y escribe el código que muestra."),
      el("div", { class: "qr-bloque" }, img,
        el("p", { class: "f-hint" }, "¿No puedes escanear? Escribe esta clave en la app:"),
        el("code", { class: "secreto" }, f.totp.secret)),
      formularioCodigo(f.id, "Activar y entrar"),
      el("button", { type: "button", class: "gate-link", onclick: function () { cerrarSesion(); } }, "Cerrar sesión"));
    var i = document.getElementById("campo-totp");
    if (i) i.focus();
  }

  function pantallaNoAutorizado() {
    sb.auth.getSession().then(function (r) {
      var u = r.data && r.data.session && r.data.session.user;
      var id = u ? u.id : "(desconocido)";
      var copiarBtn = el("button", {
        type: "button", class: "btn secondary",
        onclick: function () { copiar(id, copiarBtn, "Copiar identificador"); }
      }, "Copiar identificador");
      pantalla(
        el("h1", { class: "gate-prompt" }, "Cuenta no autorizada"),
        el("p", { class: "muted" }, "Iniciaste sesión" + (u && u.email ? " como " + u.email : "") +
          ", pero esta cuenta no está en la lista de administradores. Pásale este identificador al propietario del proyecto para que te autorice:"),
        el("code", { class: "id-caja" }, id),
        el("div", { class: "fila-botones" }, copiarBtn,
          el("button", { type: "button", class: "btn secondary", onclick: function () { entrarAlPanel(); } }, "Volver a comprobar")),
        el("button", { type: "button", class: "gate-link", onclick: function () { cerrarSesion(); } }, "Cerrar sesión"));
    });
  }

  /* ---------- Flujo de acceso ---------- */
  function continuarConSesion() {
    return sb.auth.mfa.getAuthenticatorAssuranceLevel().then(function (r) {
      if (r.error) throw r.error;
      if (r.data.currentLevel === "aal2") return entrarAlPanel();
      return sb.auth.mfa.listFactors().then(function (l) {
        if (l.error) throw l.error;
        var verificados = l.data.totp || [];
        if (verificados.length) return pantallaVerificar(verificados[0].id);
        var sinVerificar = (l.data.all || []).filter(function (f) { return f.status === "unverified"; });
        return Promise.all(sinVerificar.map(function (f) { return sb.auth.mfa.unenroll({ factorId: f.id }); }))
          .then(function () { return sb.auth.mfa.enroll({ factorType: "totp", friendlyName: "Panel " + Date.now() }); })
          .then(function (e) { if (e.error) throw e.error; pantallaEnrolar(e.data); });
      });
    }).catch(function () {
      pantallaError("No se pudo comprobar tu sesión. Revisa tu conexión y vuelve a intentarlo.");
    });
  }

  function entrarAlPanel() {
    return api("admin_yo").then(function (r) {
      if (r.ok) { admin = { id: r.user_id, email: r.email }; construirApp(); return; }
      if (r.error === "no_autorizado") return pantallaNoAutorizado();
      pantallaError(msg(r));
    });
  }

  function cerrarSesion(mensaje) {
    detenerTodo();
    admin = null;
    sb.auth.signOut().then(function (r) {
      // Sin conexión, signOut() puede dejar la sesión guardada: se borra al menos en este equipo.
      if (r && r.error) return sb.auth.signOut({ scope: "local" });
    }).then(function () { mostrarLogin(mensaje); }, function () { mostrarLogin(mensaje); });
  }

  /* ---------- Inactividad ---------- */
  function iniciarInactividad() {
    var reiniciar = function () {
      clearTimeout(inactividad.timer);
      inactividad.timer = setTimeout(function () {
        cerrarSesion("Sesión cerrada por inactividad.");
      }, cfg.inactividadMs || 900000);
    };
    inactividad.manejador = reiniciar;
    ["pointerdown", "keydown", "touchstart"].forEach(function (ev) {
      window.addEventListener(ev, reiniciar, { passive: true });
    });
    reiniciar();
  }

  function detenerTodo() {
    limpiarVista();
    clearTimeout(inactividad.timer);
    if (inactividad.manejador) {
      ["pointerdown", "keydown", "touchstart"].forEach(function (ev) {
        window.removeEventListener(ev, inactividad.manejador);
      });
      inactividad.manejador = null;
    }
    window.removeEventListener("hashchange", ruta);
  }

  function limpiarVista() {
    limpiezas.forEach(function (f) { try { f(); } catch (e) { /* nada */ } });
    limpiezas = [];
  }

  /* ---------- Estructura de la aplicación ---------- */
  var VISTAS = [
    { id: "panel", nombre: "Panel", sub: "Resumen general", render: vistaPanel },
    { id: "estado", nombre: "Estado", sub: "Estado de la web y de la base de datos, en vivo", render: vistaEstado },
    { id: "consola", nombre: "Consola", sub: "Comandos seguros (no hay SQL libre)", render: vistaConsola },
    { id: "autenticacion", nombre: "Autenticación", sub: "Crear claves de registro", render: vistaAutenticacion },
    { id: "perfiles", nombre: "Perfiles", sub: "Claves, cuentas y lo que hacen", render: vistaPerfiles },
    { id: "solicitudes", nombre: "Solicitudes", sub: "Reportes, eliminación de cuentas y recuperación", render: vistaSolicitudes },
    { id: "roles", nombre: "Roles", sub: "Crear, editar y borrar roles", render: vistaRoles },
    { id: "mantenimiento", nombre: "Mantenimiento", sub: "Advertencias y actualizaciones para todos los usuarios", render: vistaMantenimiento },
    { id: "registros", nombre: "Registros", sub: "Historial de acciones", render: vistaRegistros },
    { id: "red", nombre: "Red", sub: "Intentos fallidos, bloqueos y latencia", render: vistaRed }
  ];

  function construirApp() {
    detenerTodo();
    vaciar(raiz);

    var toggle = el("button", {
      type: "button", class: "side-btn", id: "sidebar-toggle", "aria-expanded": "false",
      "aria-label": "Expandir barra", "data-tooltip": "Expandir barra"
    }, icono("menu"), el("span", { class: "label" }, "Expandir"));

    var nav = el("nav", { class: "sidebar", "aria-label": "Navegación principal" }, toggle, el("div", { class: "side-divider", role: "separator" }));
    enlaces = {};
    VISTAS.forEach(function (v) {
      var a = el("a", {
        class: "side-btn", href: "#/" + v.id,
        "aria-label": v.nombre, "data-tooltip": v.nombre
      }, icono(v.id), el("span", { class: "label" }, v.nombre));
      enlaces[v.id] = a;
      nav.appendChild(a);
    });
    nav.appendChild(el("button", {
      type: "button", class: "side-btn bottom", "aria-label": "Cerrar sesión", "data-tooltip": "Cerrar sesión",
      onclick: function () { cerrarSesion(); }
    }, icono("salir"), el("span", { class: "label" }, "Cerrar sesión")));

    titulo = el("h1");
    subtitulo = el("p");
    principal = el("main", { tabindex: "-1" });
    raiz.appendChild(nav);
    raiz.appendChild(el("div", { class: "page" }, el("header", {}, titulo, subtitulo), principal));

    // Barra expandible (el estado se recuerda en este navegador)
    try { if (localStorage.getItem("barra-admin") === "1") html.classList.add("sb-open"); } catch (e) { /* nada */ }
    var sincronizar = function () {
      var abierta = html.classList.contains("sb-open");
      var t = abierta ? "Contraer barra" : "Expandir barra";
      toggle.setAttribute("aria-expanded", String(abierta));
      toggle.setAttribute("aria-label", t);
      toggle.setAttribute("data-tooltip", t);
      toggle.querySelector(".label").textContent = abierta ? "Contraer" : "Expandir";
    };
    toggle.addEventListener("click", function () {
      var abierta = html.classList.toggle("sb-open");
      try { localStorage.setItem("barra-admin", abierta ? "1" : "0"); } catch (e) { /* nada */ }
      sincronizar();
    });
    sincronizar();

    window.addEventListener("hashchange", ruta);
    iniciarInactividad();
    ruta();
  }

  function ruta() {
    var m = /^#\/([a-z]+)/.exec(location.hash);
    var v = VISTAS.filter(function (x) { return m && x.id === m[1]; })[0] || VISTAS[0];
    limpiarVista();
    generacion++;
    var g = generacion;
    vaciar(principal);
    titulo.textContent = v.nombre;
    subtitulo.textContent = v.sub;
    document.title = v.nombre + " · Panel de administración";
    Object.keys(enlaces).forEach(function (id) {
      if (id === v.id) enlaces[id].setAttribute("aria-current", "page");
      else enlaces[id].removeAttribute("aria-current");
    });
    v.render(principal, g);
    if (v.id !== "solicitudes") actualizarPendientes();
  }

  // Número de solicitudes pendientes junto al botón «Solicitudes» de la barra
  function marcarPendientes(n) {
    var a = enlaces && enlaces.solicitudes; if (!a) return;
    var b = a.querySelector(".nav-badge");
    if (!n) { if (b) b.remove(); return; }
    if (!b) { b = el("span", { class: "nav-badge", "aria-hidden": "true" }); a.appendChild(b); }
    b.textContent = n > 9 ? "9+" : String(n);
    var t = "Solicitudes (" + n + " pendientes)"; a.setAttribute("aria-label", t); a.setAttribute("data-tooltip", t);
  }
  function actualizarPendientes() {
    api("admin_listar_solicitudes", { p_tipo: null, p_estado: "pendiente", p_limite: 1 }).then(function (r) {
      if (r.ok && r.pendientes) marcarPendientes((r.pendientes.reporte || 0) + (r.pendientes.eliminacion || 0) + (r.pendientes.recuperacion || 0));
    });
  }

  /* ---------- Panel ---------- */
  function tarjetaStat(etiqueta) {
    var num = el("div", { class: "stat-num" }, "…");
    return { nodo: el("div", { class: "stat" }, num, el("div", { class: "stat-etq" }, etiqueta)), num: num };
  }

  // Número que sube hasta su valor (si no hay movimiento reducido)
  function contar(nodo, valor) {
    var fin = Number(valor);
    var reducido = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!isFinite(fin) || reducido || fin === 0) { nodo.textContent = String(valor); return; }
    var t0 = performance.now(), dur = 600;
    (function paso(t) {
      var k = Math.min(1, (t - t0) / dur);
      nodo.textContent = String(Math.round(fin * (1 - Math.pow(1 - k, 3))));
      if (k < 1) requestAnimationFrame(paso);
    })(t0);
  }

  function insigniaSuspendida() { return el("span", { class: "badge suspendida" }, "Suspendida"); }
  // Dibujo de un rol (el SVG sale de valores validados: listas fijas y colores #rrggbb)
  function iconoRolNodo(r, tam) {
    var s = el("span", { class: "rol-ico", "aria-hidden": "true" });
    s.innerHTML = window.RolIcono.svg(r);
    if (tam) { s.firstChild.setAttribute("width", tam); s.firstChild.setAttribute("height", tam); }
    return s;
  }
  function insigniaRol(r) { return el("span", { class: "badge rol-badge" }, iconoRolNodo(r, 14), el("span", {}, r.nombre)); }
  function insigniasRoles(roles) { return (roles || []).map(insigniaRol); }

  /* ---------- Gráficas (SVG, sin librerías) ---------- */
  var NS_SVG = "http://www.w3.org/2000/svg";
  function sv(tag, attrs, hijos) {
    var n = document.createElementNS(NS_SVG, tag);
    Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    (hijos || []).forEach(function (h) { n.appendChild(h); });
    return n;
  }
  function nodoTexto(tag, attrs, texto) { var n = sv(tag, attrs); n.textContent = texto; return n; }
  function techo(m) { // máximo "redondo" que se reparte en 4 tramos exactos
    var paso = Math.max(1, m) / 4, pot = Math.pow(10, Math.floor(Math.log10(paso))), f = paso / pot;
    return 4 * (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * pot;
  }
  function corto(dia) { var p = String(dia).split("-"); return p[2] + "/" + p[1]; }

  // series: [{ clave, nombre, cls }]; tipo: "linea" | "barras"
  function grafica(titulo, dias, series, tipo) {
    var W = 640, H = 230, M = { i: 36, d: 12, a: 12, b: 28 };
    var iw = W - M.i - M.d, ih = H - M.a - M.b;
    var max = techo(Math.max.apply(null, dias.map(function (d) { return Math.max.apply(null, series.map(function (x) { return Number(d[x.clave]) || 0; })); })));
    var X = function (i) { return M.i + (dias.length === 1 ? iw / 2 : (i * iw) / (dias.length - 1)); };
    var XB = function (i) { return M.i + (i + .5) * (iw / dias.length); };
    var Y = function (v) { return M.a + ih - (v / max) * ih; };
    var total = series.map(function (x) { return x.nombre + ": " + dias.reduce(function (a, d) { return a + (Number(d[x.clave]) || 0); }, 0); }).join("; ");
    var svg = sv("svg", { viewBox: "0 0 " + W + " " + H, class: "grafica-svg", role: "img", "aria-label": titulo + " (últimos 14 días). Totales — " + total });
    for (var t = 0; t <= 4; t++) {
      var v = (max / 4) * t;
      svg.appendChild(sv("line", { x1: M.i, x2: W - M.d, y1: Y(v), y2: Y(v), class: "g-rejilla" }));
      svg.appendChild(nodoTexto("text", { x: M.i - 6, y: Y(v) + 4, class: "g-eje", "text-anchor": "end" }, String(Math.round(v * 10) / 10)));
    }
    dias.forEach(function (d, i) {
      if (i % 2 === 0 || i === dias.length - 1) {
        svg.appendChild(nodoTexto("text", { x: tipo === "barras" ? XB(i) : X(i), y: H - 8, class: "g-eje", "text-anchor": "middle" }, corto(d.dia)));
      }
    });
    if (tipo === "barras") {
      var ancho = iw / dias.length, bw = Math.max(3, Math.min(18, (ancho * .7) / series.length));
      dias.forEach(function (d, i) {
        series.forEach(function (x, k) {
          var val = Number(d[x.clave]) || 0, h = (val / max) * ih;
          var bx = XB(i) - (bw * series.length) / 2 + k * bw;
          var r = sv("rect", { x: bx, y: Y(val), width: Math.max(1, bw - 1), height: Math.max(val ? 2 : 0, h), rx: 2, class: "g-barra " + x.cls });
          r.appendChild(nodoTexto("title", {}, corto(d.dia) + " · " + x.nombre + ": " + val));
          svg.appendChild(r);
        });
      });
    } else {
      series.forEach(function (x) {
        var pts = dias.map(function (d, i) { return X(i) + "," + Y(Number(d[x.clave]) || 0); });
        svg.appendChild(sv("polygon", { points: X(0) + "," + Y(0) + " " + pts.join(" ") + " " + X(dias.length - 1) + "," + Y(0), class: "g-area " + x.cls }));
        svg.appendChild(sv("polyline", { points: pts.join(" "), class: "g-linea " + x.cls }));
        dias.forEach(function (d, i) {
          var val = Number(d[x.clave]) || 0;
          var c = sv("circle", { cx: X(i), cy: Y(val), r: 3.5, class: "g-punto " + x.cls });
          c.appendChild(nodoTexto("title", {}, corto(d.dia) + " · " + x.nombre + ": " + val));
          svg.appendChild(c);
        });
      });
    }
    var leyenda = el("div", { class: "g-leyenda" }, series.map(function (x) {
      return el("span", { class: "g-item" }, el("i", { class: "g-muestra " + x.cls }), x.nombre);
    }));
    return el("section", { class: "graf-viz" }, el("h3", {}, titulo), leyenda, svg);
  }

  // Anillo con dos partes (a y b)
  function anillo(titulo, a, b) {
    var R = 42, C = 2 * Math.PI * R, tot = a.valor + b.valor;
    var svg = sv("svg", { viewBox: "0 0 120 120", class: "anillo-svg", role: "img",
      "aria-label": titulo + ": " + a.nombre + " " + a.valor + ", " + b.nombre + " " + b.valor });
    svg.appendChild(sv("circle", { cx: 60, cy: 60, r: R, class: "an-fondo" }));
    if (tot > 0) {
      var la = (a.valor / tot) * C;
      svg.appendChild(sv("circle", { cx: 60, cy: 60, r: R, class: "an-arco s1", "stroke-dasharray": la + " " + (C - la), transform: "rotate(-90 60 60)" }));
      if (b.valor > 0) svg.appendChild(sv("circle", { cx: 60, cy: 60, r: R, class: "an-arco s2", "stroke-dasharray": (C - la) + " " + la, "stroke-dashoffset": -la, transform: "rotate(-90 60 60)" }));
    }
    svg.appendChild(nodoTexto("text", { x: 60, y: 66, class: "an-num", "text-anchor": "middle" }, String(tot)));
    return el("section", { class: "graf-viz anillo" }, el("h3", {}, titulo), svg,
      el("div", { class: "g-leyenda col" },
        el("span", { class: "g-item" }, el("i", { class: "g-muestra s1" }), a.nombre + ": " + a.valor),
        el("span", { class: "g-item" }, el("i", { class: "g-muestra s2" }), b.nombre + ": " + b.valor)));
  }

  function insignia(estado) {
    var texto = { sin_usar: "Sin usar", usada: "Usado" }[estado] || estado;
    return el("span", { class: "badge " + estado }, texto);
  }

  function vistaPanel(c, g) {
    var s = { sin: tarjetaStat("Claves sin usar"), usadas: tarjetaStat("Claves usadas"), cuentas: tarjetaStat("Cuentas registradas") };
    var lista = el("div", { class: "lista-simple" }, el("div", { class: "fila muted cargando" }, "Cargando…"));
    var graficas = el("div", { class: "graficas" }, el("div", { class: "fila muted cargando" }, "Cargando gráficas…"));
    c.appendChild(el("div", { class: "vista" },
      el("div", { class: "stats" }, s.sin.nodo, s.usadas.nodo, s.cuentas.nodo),
      el("div", { class: "fila-botones" }, el("a", { class: "btn", href: "#/autenticacion" }, "Crear una clave")),
      el("h2", { class: "grupo-titulo" }, "Actividad"),
      graficas,
      el("h2", { class: "grupo-titulo" }, "Últimas claves"),
      lista));

    api("admin_graficas").then(function (r) {
      if (g !== generacion) return;
      vaciar(graficas);
      if (!r.ok) { graficas.appendChild(el("div", { class: "fila" }, msg(r))); return; }
      graficas.appendChild(grafica("Ingresos e intentos fallidos", r.dias, [
        { clave: "ingresos", nombre: "Ingresos", cls: "s1" }, { clave: "fallos", nombre: "Intentos fallidos", cls: "s2" }], "barras"));
      graficas.appendChild(grafica("Cuentas nuevas y claves creadas", r.dias, [
        { clave: "registros", nombre: "Cuentas nuevas", cls: "s1" }, { clave: "claves", nombre: "Claves creadas", cls: "s2" }], "linea"));
      graficas.appendChild(el("div", { class: "anillos" },
        anillo("Claves", { nombre: "Usadas", valor: Number(r.claves_usadas) }, { nombre: "Sin usar", valor: Number(r.claves_sin_usar) }),
        anillo("Cuentas", { nombre: "Activas", valor: Number(r.cuentas_activas) }, { nombre: "Suspendidas", valor: Number(r.cuentas_suspendidas) })));
    });

    Promise.all([api("admin_estado"), api("admin_listar_claves")]).then(function (rs) {
      if (g !== generacion) return;
      var est = rs[0], cl = rs[1];
      if (est.ok) {
        contar(s.sin.num, est.claves_sin_usar);
        contar(s.usadas.num, est.claves_usadas);
        contar(s.cuentas.num, est.usuarios);
      } else {
        [s.sin, s.usadas, s.cuentas].forEach(function (x) { x.num.textContent = "—"; });
      }
      vaciar(lista);
      if (!cl.ok) { lista.appendChild(el("div", { class: "fila" }, msg(cl))); return; }
      if (!cl.claves.length) { lista.appendChild(el("div", { class: "fila muted" }, "Todavía no hay claves.")); return; }
      cl.claves.slice(0, 5).forEach(function (k) {
        lista.appendChild(el("div", { class: "fila" },
          el("div", {}, el("div", {}, k.etiqueta),
            el("div", { class: "sub" }, "Creada " + fmtFecha(k.creado))),
          el("div", { class: "fila-insignias" }, insigniasRoles(k.roles), k.suspendida ? insigniaSuspendida() : null, insignia(k.estado))));
      });
    });
  }

  /* ---------- Estado (en vivo) ---------- */
  function vistaEstado(c, g) {
    var filas = {};
    function fila(id, nombre, extra) {
      var punto = el("span", { class: "punto off" });
      var detalle = el("div", { class: "detalle" }, "…");
      var nodo = el("div", { class: "fila estado-fila" }, punto,
        el("div", { class: "texto" }, el("div", {}, nombre), detalle, extra || null));
      filas[id] = { punto: punto, detalle: detalle };
      return nodo;
    }
    function poner(id, nivel, texto) {
      filas[id].punto.className = "punto " + nivel;
      filas[id].detalle.textContent = texto;
    }

    var barra = el("progress", { max: "100", value: "0", "aria-label": "Uso de la base de datos" });
    var etiqueta = el("span", {}, "En vivo");
    var cuando = el("span", { class: "muted" }, "");
    var puntoVivo = el("span", { class: "punto ok" });
    var pausar = el("button", { type: "button", class: "btn secondary pequeno" }, "Pausar");
    var cabecera = el("div", { class: "en-vivo" }, puntoVivo, etiqueta, cuando, pausar);

    c.appendChild(el("div", { class: "vista" }, cabecera,
      el("div", { class: "lista-simple" },
        fila("servidor", "Conexión con el servidor"),
        fila("bd", "Base de datos", barra),
        fila("auth", "Autenticación del panel"),
        fila("sitio", "Sitio público"),
        fila("cuentas", "Cuentas y sesiones"),
        fila("proteccion", "Protección contra intentos"),
        fila("reloj", "Hora del servidor"))));

    var ultima = 0, pausado = false, enCurso = false;

    function sitioPublico() {
      if (!cfg.sitioPublico) { poner("sitio", "off", "No configurado (campo sitioPublico en js/config.js)."); return Promise.resolve(); }
      var ctl = new AbortController();
      var t = setTimeout(function () { ctl.abort(); }, 5000);
      var t0 = performance.now();
      return fetch(cfg.sitioPublico, { mode: "no-cors", cache: "no-store", signal: ctl.signal }).then(function () {
        poner("sitio", "ok", "Responde (" + Math.round(performance.now() - t0) + " ms).");
      }, function () {
        poner("sitio", "error", "No responde.");
      }).then(function () { clearTimeout(t); });
    }

    function actualizar() {
      if (enCurso || pausado || document.hidden) return;
      enCurso = true;
      Promise.all([api("admin_estado"), sitioPublico()]).then(function (rs) {
        enCurso = false;
        if (g !== generacion) return;
        var e = rs[0];
        if (!e.ok) {
          poner("servidor", "error", e.error === "red" ? "Sin respuesta del servidor." : msg(e));
          ["bd", "cuentas", "proteccion", "reloj"].forEach(function (id) { poner(id, "off", "Sin datos."); });
          poner("auth", "off", "Sin datos.");
          return;
        }
        ultima = Date.now();
        poner("servidor", e.ms < 1000 ? "ok" : "warn", "Respuesta en " + e.ms + " ms.");
        var limite = (cfg.limiteBdMb || 500) * 1048576;
        var pct = Math.min(100, e.db_bytes / limite * 100);
        barra.value = pct;
        poner("bd", pct >= 95 ? "error" : pct >= 80 ? "warn" : "ok",
          "PostgreSQL " + e.version + " · " + fmtBytes(e.db_bytes) + " de " + (cfg.limiteBdMb || 500) + " MB (" + pct.toFixed(1) + " %)");
        poner("auth", "ok", "Sesión de " + (admin ? admin.email : "—") + " · verificación en dos pasos activa.");
        poner("cuentas", "ok", e.usuarios + " cuentas · " + e.sesiones_activas + " sesiones activas.");
        poner("proteccion", e.bloqueos_activos > 0 ? "warn" : "ok",
          e.bloqueos_activos > 0 ? e.bloqueos_activos + " bloqueos activos por intentos fallidos." : "Sin bloqueos activos.");
        var dif = Math.abs(Date.parse(e.hora) - Date.now());
        poner("reloj", dif > 120000 ? "warn" : "ok",
          fmtFecha(e.hora) + (dif > 120000 ? " · el reloj de este equipo difiere más de 2 minutos (afecta a los códigos de 2 pasos)." : ""));
      });
    }

    function refrescarTexto() {
      cuando.textContent = pausado ? "" :
        ultima ? "· actualizado hace " + Math.max(0, Math.round((Date.now() - ultima) / 1000)) + " s" : "· cargando…";
    }

    pausar.addEventListener("click", function () {
      pausado = !pausado;
      pausar.textContent = pausado ? "Reanudar" : "Pausar";
      cabecera.classList.toggle("pausado", pausado);
      etiqueta.textContent = pausado ? "En pausa" : "En vivo";
      refrescarTexto();
      if (!pausado) actualizar();
    });

    var t1 = setInterval(actualizar, cfg.refrescoMs || 5000);
    var t2 = setInterval(refrescarTexto, 1000);
    limpiezas.push(function () { clearInterval(t1); clearInterval(t2); });
    refrescarTexto();
    actualizar();
  }

  /* ---------- Autenticación: crear claves ---------- */
  function vistaAutenticacion(c, g) {
    var nombre = campoTexto({ id: "nombre", etiqueta: "Nombre de identificación:", max: 80, ayuda: "Por ejemplo: YAUYO RAMOS FABIANO LEANDRO" });
    var error = el("p", { class: "f-error", role: "alert" });
    var boton = iconizar(el("button", { type: "submit", class: "btn" }, "Crear clave"), "mas");
    var resultado = el("div", { class: "vista" });
    var pasosCaja = el("div");
    var vistaPrevia = null;      // prefijo calculado en esta página
    var pedido = 0, debounce = null, ocultarT = null;

    var form = el("form", { novalidate: true, class: "card", autocomplete: "off" },
      el("h2", {}, "Nueva clave"),
      nombre.grupo,
      el("p", { class: "f-hint sin-margen" }, "Se agregarán más campos con el tiempo."),
      error, boton);

    c.appendChild(el("div", { class: "vista" },
      el("div", { class: "dos-columnas" },
        el("div", { class: "vista" }, form, resultado),
        el("section", { class: "card" }, el("h2", {}, "Cómo se forma la clave"), pasosCaja))));

    function pintarPasos(p) {
      vaciar(pasosCaja);
      if (!p.normalizado) {
        pasosCaja.appendChild(el("p", { class: "muted" }, "Escribe un nombre para ver, paso a paso, cómo se convierte en clave."));
        return;
      }
      var tabla = el("table", { class: "tabla-pequena mono" },
        el("thead", {}, el("tr", {}, el("th", {}, "Letra"), el("th", {}, "ASCII"), el("th", {}, "Binario"), el("th", {}, "Hex"))),
        el("tbody", {}, p.porLetra.map(function (x) {
          return el("tr", {}, el("td", {}, x.letra), el("td", {}, x.decimal.join(" ")), el("td", {}, x.binario.join(" ")), el("td", {}, x.hex.join(" ")));
        })));
      function paso(n, t, ...cuerpo) {
        return el("li", {}, el("span", { class: "num" }, n), el("div", {}, el("div", { class: "titulo" }, t), cuerpo));
      }
      pasosCaja.appendChild(el("ol", { class: "pasos" },
        paso(1, "Nombre normalizado", el("div", { class: "valor mono" }, p.normalizado),
          p.recortado ? el("div", { class: "f-hint" }, "Solo se usan las primeras " + Clave.MAX_PALABRAS + " palabras para las iniciales.") : null),
        paso(2, "Iniciales (primera letra de cada palabra)",
          el("div", { class: "chips" }, p.iniciales.map(function (l) { return el("span", { class: "chip" }, l); }))),
        paso(3, "Cada inicial: ASCII → binario → hexadecimal", tabla),
        paso(4, "Iniciales en hexadecimal", el("div", { class: "valor mono" }, p.inicialesHex)),
        paso(5, "Nombre completo → ASCII → hexadecimal", el("div", { class: "valor mono" }, p.nombreHex)),
        paso(6, "Huella del nombre (SHA-256 del paso 5, 4 primeros caracteres)", el("div", { class: "valor mono" }, p.huella)),
        paso(7, "Parte aleatoria (la genera el servidor)",
          el("div", { class: "valor mono" }, "•••• •••• •••• •••• •••• •••• •••• ••••"),
          el("div", { class: "f-hint" }, "32 caracteres hexadecimales al azar (128 bits). Es la parte que hace segura la clave: nadie puede calcularla a partir del nombre.")),
        paso("🔒", "Guardado en el servidor",
          el("div", { class: "f-hint" }, "La clave se cifra con AES-256 y se busca por una huella HMAC-SHA256. Solo el ojo de Perfiles puede descifrarla, y cada vez queda registrado.")),
        paso(8, "Clave final (vista previa)", el("div", { class: "valor mono" }, p.vista))));
    }

    function recalcular() {
      var mio = ++pedido;
      Clave.pasos(nombre.input.value).then(function (p) {
        if (mio !== pedido || g !== generacion) return;
        vistaPrevia = p.prefijo;
        pintarPasos(p);
      });
    }
    nombre.input.addEventListener("input", function () {
      clearTimeout(debounce);
      debounce = setTimeout(recalcular, 120);
    });
    limpiezas.push(function () { clearTimeout(debounce); clearTimeout(ocultarT); });
    recalcular();

    form.addEventListener("submit", function (e) {
      e.preventDefault();
      error.textContent = "";
      if (!Clave.nombreValido(nombre.input.value)) { error.textContent = msg({ error: "nombre_formato" }); return; }
      var nombreFinal = nombre.input.value.trim();
      boton.disabled = true;
      pedirMaestra({
        titulo: "Crear clave", texto: "Se creará la clave para «" + nombreFinal + "». Escribe la contraseña maestra para confirmar.",
        boton: "Crear clave",
        ejecutar: function (m) { return api("admin_crear_clave", { p_nombre: nombreFinal, p_maestra: m }); }
      }).then(function (r) {
        boton.disabled = false;
        if (!r || g !== generacion) return;
        nombre.input.value = "";
        recalcular();
        mostrarResultado(r);
      });
    });

    function mostrarResultado(r) {
      vaciar(resultado);
      clearTimeout(ocultarT);
      var copiarBtn = el("button", { type: "button", class: "btn", onclick: function () { copiar(r.codigo, copiarBtn, "Copiar clave"); } }, "Copiar clave");
      var distinta = vistaPrevia && r.vista && r.vista.indexOf(vistaPrevia) !== 0;
      resultado.appendChild(el("section", { class: "card resultado" },
        el("h2", {}, "Clave creada para " + r.etiqueta),
        el("code", { class: "clave-grande" }, r.codigo),
        el("div", { class: "aviso cuidado" }, "Cópiala ahora: no se vuelve a mostrar. En el servidor solo queda su huella."),
        distinta ? el("p", { class: "f-hint" }, "El servidor calculó el identificador con otra regla de mayúsculas (letras especiales). Vale el del servidor.") : null,
        el("div", { class: "fila-botones" }, copiarBtn)));
      ocultarT = setTimeout(function () {
        vaciar(resultado);
        resultado.appendChild(el("div", { class: "aviso" }, "Por seguridad la clave se ocultó. Si no la copiaste, revócala en Perfiles y crea otra."));
      }, 120000);
    }
  }

  /* ---------- Detalle de una clave (Más información) ---------- */
  function elemAvatar(cuenta) {
    var a = el("span", { class: "avatar-adm" });
    if (cuenta && cuenta.avatar) { var i = el("img", { alt: "" }); i.src = cuenta.avatar; a.appendChild(i); }
    else a.appendChild(document.createTextNode(String((cuenta && cuenta.usuario) || "?").charAt(0).toUpperCase()));
    return a;
  }

  function abrirDetalle(k, disparador, alCambiar) {
    var previo = document.activeElement;
    var cuerpo = el("div", { class: "modal-cuerpo" }, el("p", { class: "muted cargando" }, "Cargando…"));
    var cerrarBtn = el("button", { type: "button", class: "btn secondary pequeno", "aria-label": "Cerrar" }, "Cerrar");
    var fondo = el("div", { class: "modal-fondo" },
      el("div", { class: "modal detalle", role: "dialog", "aria-modal": "true", "aria-label": "Más información de " + k.etiqueta },
        el("div", { class: "modal-cab" }, el("h2", {}, k.etiqueta), cerrarBtn), cuerpo));
    var timer = null;
    function cerrar() {
      clearTimeout(timer);
      document.removeEventListener("keydown", tecla, true);
      quitarAnimado(fondo);
      if (previo && previo.focus) previo.focus();
    }
    function tecla(e) { if (e.key === "Escape") { e.stopPropagation(); cerrar(); } }
    document.addEventListener("keydown", tecla, true);
    cerrarBtn.addEventListener("click", cerrar);
    fondo.addEventListener("pointerdown", function (e) { if (e.target === fondo) cerrar(); });
    limpiezas.push(cerrar);
    raiz.appendChild(fondo);
    cerrarBtn.focus();

    api("admin_detalle_clave", { p_id: k.id }).then(function (d) {
      if (!viva(fondo)) return;
      vaciar(cuerpo);
      if (!d.ok) { cuerpo.appendChild(el("p", { class: "f-error", role: "alert" }, msg(d))); return; }

      // Clave con ojo
      var texto = el("span", { class: "mono" }, d.vista);
      var ojo = el("button", { type: "button", class: "ojo", "aria-pressed": "false", "aria-label": "Mostrar la clave", "data-tooltip": "Mostrar la clave" });
      ojo.innerHTML = ICONOS_OJO.abierto;
      function ocultar() {
        clearTimeout(timer);
        texto.textContent = d.vista; texto.classList.remove("revelada");
        ojo.setAttribute("aria-pressed", "false"); ojo.setAttribute("aria-label", "Mostrar la clave");
        ojo.innerHTML = ICONOS_OJO.abierto;
      }
      var errorClave = el("p", { class: "f-error", role: "alert" });
      ojo.addEventListener("click", function () {
        if (ojo.getAttribute("aria-pressed") === "true") { ocultar(); return; }
        ojo.disabled = true;
        api("admin_ver_clave", { p_id: k.id }).then(function (r) {
          ojo.disabled = false;
          if (!r.ok) { errorClave.textContent = msg(r); return; }
          errorClave.textContent = "";
          texto.textContent = r.codigo; texto.classList.add("revelada");
          ojo.setAttribute("aria-pressed", "true"); ojo.setAttribute("aria-label", "Ocultar la clave");
          ojo.innerHTML = ICONOS_OJO.tachado;
          timer = setTimeout(ocultar, 20000);
        });
      });
      function fila(etq, valor) {
        return el("div", { class: "dato" }, el("dt", {}, etq), el("dd", {}, valor));
      }
      cuerpo.appendChild(el("dl", { class: "datos" },
        fila("Clave", el("span", { class: "celda-clave" }, texto, ojo)),
        fila("Fecha de creación", fmtFecha(d.creado)),
        fila("Fecha de uso", d.usado_en ? fmtFecha(d.usado_en) : "Sin usar"),
        fila("Creado por", d.creado_por_email || "—"),
        d.cuenta ? fila("Nombre de visualización", d.cuenta.nombre) : null,
        d.cuenta ? fila("Nombre de usuario", "@" + d.cuenta.usuario) : null,
        d.cuenta ? fila("País de registro", d.cuenta.pais_registro ? bandera(d.cuenta.pais_registro) + " " + nombrePais(d.cuenta.pais_registro) : "Desconocido") : null,
        d.cuenta && d.cuenta.paises && d.cuenta.paises.length ? fila("Países de acceso", d.cuenta.paises.map(function (c) { return (c === "??" ? "" : bandera(c) + " ") + nombrePais(c); }).join(", ")) : null,
        d.cuenta ? fila("Estado de la cuenta", d.cuenta.suspendida ? "Suspendida desde " + fmtFecha(d.cuenta.suspendida_en) : "Activa") : null,
        d.cuenta ? fila("Roles", d.cuenta.roles && d.cuenta.roles.length ? el("span", { class: "fila-insignias" }, insigniasRoles(d.cuenta.roles)) : "Ninguno") : null,
        fila("Foto de perfil", d.cuenta ? elemAvatar(d.cuenta) : "Sin cuenta todavía")));
      cuerpo.appendChild(errorClave);

      // Roles de la cuenta: tocar un rol lo da o lo quita (pide la contraseña maestra)
      if (d.cuenta) {
        var zona = el("div", { class: "roles-asignar" }, el("p", { class: "muted cargando" }, "Cargando roles…"));
        cuerpo.appendChild(el("section", { class: "suspender roles-sec" }, el("h3", {}, "Roles de la cuenta"),
          el("p", { class: "muted" }, "Toca un rol para dárselo o quitárselo. Junto al nombre se muestra el de prioridad más baja."), zona));
        var tiene = {};
        (d.cuenta.roles || []).forEach(function (r) { tiene[r.id] = true; });
        api("admin_listar_roles").then(function (lr) {
          if (!viva(fondo)) return;
          vaciar(zona);
          if (!lr.ok) { zona.appendChild(el("p", { class: "f-error", role: "alert" }, msg(lr))); return; }
          var err = el("p", { class: "f-error", role: "alert" });
          lr.roles.forEach(function (r) {
            var b = el("button", { type: "button", class: "rol-chip" + (tiene[r.id] ? " activo" : ""), "aria-pressed": String(!!tiene[r.id]), title: r.id === "fundador" ? "Solo se asigna desde la Consola" : r.insignia ? "Se da sola según la antigüedad de la cuenta" : null },
              iconoRolNodo(r, 18), el("span", {}, r.nombre), tiene[r.id] ? el("span", { class: "rol-chip-marca", "aria-hidden": "true" }, "✓") : null);
            if (r.id === "fundador" || r.insignia) b.disabled = true;
            b.addEventListener("click", function () {
              var dar = !tiene[r.id];
              pedirMaestra({
                titulo: (dar ? "Dar el rol «" : "Quitar el rol «") + r.nombre + "»",
                texto: (dar ? "La cuenta recibirá este rol y todos verán su icono (si es el de prioridad más baja, junto al nombre)." : "La cuenta perderá este rol y su icono.") + " Escribe la contraseña maestra para confirmar.",
                boton: dar ? "Dar rol" : "Quitar rol", peligro: !dar,
                ejecutar: function (m) { return api("admin_asignar_rol", { p_id: k.id, p_rol: r.id, p_valor: dar, p_maestra: m }); }
              }).then(function (res) {
                if (!res || !viva(fondo)) return;
                if (alCambiar) alCambiar();
                cerrar();
                abrirDetalle(k, disparador, alCambiar);
              });
            });
            zona.appendChild(b);
          });
          zona.appendChild(err);
        });
      }

      // Suspender / reactivar la cuenta
      if (d.cuenta) {
        var susp = !!d.cuenta.suspendida;
        var sBtn = iconizar(el("button", { type: "button", class: susp ? "btn" : "btn danger" }, susp ? "Reactivar cuenta" : "Suspender cuenta"), susp ? "reactivar" : "suspender");
        sBtn.addEventListener("click", function () {
          pedirMaestra({
            titulo: susp ? "Reactivar cuenta" : "Suspender cuenta",
            texto: susp ? "La cuenta podrá volver a iniciar sesión. Escribe la contraseña maestra para confirmar."
                        : "Se cerrarán todas sus sesiones y no podrá volver a entrar. Escribe la contraseña maestra para confirmar.",
            boton: susp ? "Reactivar" : "Suspender", peligro: !susp,
            ejecutar: function (m) { return api("admin_suspender_cuenta", { p_id: k.id, p_suspender: !susp, p_maestra: m }); }
          }).then(function (r) {
            if (!r || !viva(fondo)) return;
            if (alCambiar) alCambiar();
            cerrar();
            abrirDetalle(k, disparador, alCambiar);
          });
        });
        cuerpo.appendChild(el("section", { class: "suspender" }, el("h3", {}, "Suspender cuenta"),
          el("p", { class: "muted" }, susp
            ? "La cuenta no puede iniciar sesión. Sus datos se conservan. Pide la contraseña maestra para reactivarla."
            : "Cierra todas sus sesiones y le impide volver a entrar. Pide la contraseña maestra; puedes reactivarla cuando quieras."),
          sBtn));
      }

      // Restablecer contraseña (necesita la contraseña maestra)
      var sec = el("section", { class: "reset" }, el("h3", {}, "Restablecer contraseña"));
      if (!d.cuenta) {
        sec.appendChild(el("p", { class: "muted" }, "Esta clave todavía no se usó, así que no hay cuenta cuya contraseña restablecer."));
      } else {
        var nueva = campoTexto({ id: "nueva", etiqueta: "Nueva contraseña para la cuenta:", tipo: "password", max: 72, autocomplete: "new-password", ayuda: "Entre 8 y 72 caracteres." });
        var error = el("p", { class: "f-error", role: "alert" });
        var ok = el("p", { class: "f-ok", role: "status" });
        var boton = iconizar(el("button", { type: "submit", class: "btn" }, "Restablecer contraseña"), "clave");
        sec.appendChild(el("form", { novalidate: true, autocomplete: "off", onsubmit: function (e) {
          e.preventDefault(); error.textContent = ""; ok.textContent = "";
          if (nueva.input.value.length < 8) { error.textContent = msg({ error: "clave_formato" }); return; }
          var valor = nueva.input.value;
          pedirMaestra({
            titulo: "Restablecer contraseña", texto: "Se cambiará la contraseña de esta cuenta y se cerrarán sus sesiones. Escribe la contraseña maestra para confirmar.",
            boton: "Restablecer",
            ejecutar: function (m) { return api("admin_restablecer_clave", { p_id: k.id, p_maestra: m, p_nueva: valor }); }
          }).then(function (r) {
            if (!r) return;
            nueva.input.value = "";
            ok.textContent = "Contraseña restablecida. Se cerraron las sesiones de esa cuenta.";
          });
        } }, nueva.grupo, error, ok, boton));
      }
      cuerpo.appendChild(sec);
    });
  }

  /* ---------- Tarjeta flotante para la contraseña maestra ---------- */
  // opciones: { titulo, texto, boton, peligro, ejecutar(maestra) → Promise<respuesta> }
  // Devuelve una promesa con la respuesta correcta, o null si se cancela.
  function pedirMaestra(op) {
    return new Promise(function (resolver) {
      var abridor = document.activeElement;
      var error = el("p", { class: "f-error", role: "alert" });
      var campo = el("input", {
        class: "f-input", type: "password", maxlength: "128", autocomplete: "off", spellcheck: "false",
        placeholder: "Contraseña maestra", "aria-label": "Contraseña maestra"
      });
      var si = el("button", { type: "submit", class: op.peligro ? "btn danger" : "btn" }, op.boton || "Confirmar");
      var no = el("button", { type: "button", class: "btn secondary" }, "Cancelar");
      var form = el("form", { class: "maestra-form", novalidate: true, autocomplete: "off" },
        el("h2", { id: "maestra-titulo" }, op.titulo || "Contraseña maestra"),
        el("p", { class: "muted" }, op.texto || "Esta acción necesita la contraseña maestra."),
        el("div", { class: "f-box" }, campo), error, el("div", { class: "maestra-botones" }, no, si));
      var tarjeta = el("div", { class: "modal maestra-tarjeta", role: "dialog", "aria-modal": "true", "aria-labelledby": "maestra-titulo" }, form);
      var fondo = el("div", { class: "modal-fondo maestra-fondo" }, tarjeta);
      var ocupado = false;
      function cerrar(resultado) {
        window.removeEventListener("keydown", tecla, true);
        campo.value = "";
        quitarAnimado(fondo);
        if (abridor && abridor.focus && document.body.contains(abridor)) abridor.focus();
        resolver(resultado);
      }
      function tecla(e) {
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (!ocupado) cerrar(null); }
        else if (e.key === "Tab") { // el foco se queda dentro de la tarjeta
          var f = [campo, no, si].filter(function (x) { return !x.disabled; });
          var i = f.indexOf(document.activeElement);
          if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
          else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
        }
      }
      window.addEventListener("keydown", tecla, true);
      fondo.addEventListener("pointerdown", function (e) { if (e.target === fondo && !ocupado) cerrar(null); });
      no.addEventListener("click", function () { if (!ocupado) cerrar(null); });
      form.addEventListener("submit", function (e) {
        e.preventDefault(); error.textContent = "";
        if (!campo.value) { error.textContent = "Escribe la contraseña maestra."; campo.focus(); return; }
        ocupado = true; si.disabled = true; no.disabled = true;
        Promise.resolve(op.ejecutar(campo.value)).then(function (r) {
          ocupado = false;
          if (r && r.ok) { cerrar(r); return; }
          si.disabled = false; no.disabled = false; campo.value = "";
          error.textContent = msg(r || { error: "red" }); campo.focus();
        });
      });
      document.body.appendChild(fondo);
      campo.focus();
    });
  }

  /* ---------- Perfiles: todas las claves ---------- */
  function vistaPerfiles(c, g) {
    var enRegistros = /^#\/perfiles\/registros/.test(location.hash);
    var pestana = function (href, texto, activa) {
      var a = el("a", { class: "subtab" + (activa ? " activa" : ""), href: href }, texto);
      if (activa) a.setAttribute("aria-current", "page");
      return a;
    };
    var interior = el("div", {});
    c.appendChild(el("div", { class: "subtabs", role: "navigation", "aria-label": "Secciones de Perfiles" },
      pestana("#/perfiles", "Claves y cuentas", !enRegistros), pestana("#/perfiles/registros", "Registros de perfiles", enRegistros)));
    c.appendChild(interior);
    if (enRegistros) vistaRegistrosPerfiles(interior, g); else vistaClaves(interior, g);
  }

  /* ---------- Perfiles → Registros de perfiles ---------- */
  var ACCIONES_PERFIL = {
    ingreso: "Inició sesión", registro: "Creó su cuenta", fallo: "Intento fallido de inicio de sesión", suspendida: "Intentó entrar con la cuenta suspendida",
    cambio_nombre: "Cambió su nombre", cambio_foto: "Cambió su foto de perfil", cambio_clave: "Cambió su contraseña",
    clave_restablecida: "Contraseña restablecida por un administrador", cierre_sesion: "Cerró sesión", cierre_otras: "Cerró sus otras sesiones"
  };
  function dispositivoCorto(ua) {
    ua = String(ua || "");
    var nav = /Edg\//.test(ua) ? "Edge" : /OPR\/|Opera/.test(ua) ? "Opera" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\/|CriOS/.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "";
    var so = /Windows/.test(ua) ? "Windows" : /Android/.test(ua) ? "Android" : /iPhone|iPad|iPod/.test(ua) ? "iOS" : /Mac OS X|Macintosh/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "";
    return nav && so ? nav + " en " + so : (nav || so || "—");
  }

  function vistaRegistrosPerfiles(c, g) {
    var filas = [], hayMas = false, total = 0;
    var seleccionando = false, marcados = {};
    var buscar = campoTexto({ id: "buscar-reg", max: 60 });
    buscar.input.setAttribute("placeholder", "Buscar por perfil, acción o país"); buscar.input.setAttribute("aria-label", "Buscar");
    var cuenta = el("span", { class: "muted" }, "");
    var btnAct = iconizar(el("button", { type: "button", class: "btn secondary pequeno" }, "Actualizar"), "refresh");
    var btnSel = iconizar(el("button", { type: "button", class: "btn secondary pequeno" }, "Seleccionar"), "seleccionar");
    var btnTodos = iconizar(el("button", { type: "button", class: "btn secondary pequeno" }, "Seleccionar todo"), "todo");
    var btnBorrarSel = iconizar(el("button", { type: "button", class: "btn danger pequeno" }, "Borrar seleccionados"), "borrar");
    var btnBorrarTodos = iconizar(el("button", { type: "button", class: "btn danger pequeno" }, "Borrar todos"), "borrar");
    var aviso = el("p", { class: "f-error", role: "alert" });
    var cuerpo = el("tbody"), vacio = el("div", { class: "vacio" }, "Cargando…");
    var masBtn = iconizar(el("button", { type: "button", class: "btn secondary pequeno" }, "Cargar más"), "mas_filas");
    var cabecera = el("tr");
    var thEl = el("div", { class: "tabla-envoltorio" }, el("table", { class: "tabla tabla-registros" }, el("thead", {}, cabecera), cuerpo), vacio);

    c.appendChild(el("div", { class: "vista" },
      el("p", { class: "muted" }, "Lo que hacen las cuentas: ingresos, cambios y cierres de sesión, con su país y hora."),
      el("div", { class: "barra-herramientas" }, el("div", { class: "f-box" }, buscar.input), btnAct, btnSel, btnTodos, btnBorrarSel, btnBorrarTodos, cuenta),
      aviso, thEl, el("div", { class: "mas-fila" }, masBtn)));

    function visibles() {
      var q = buscar.input.value.trim().toLowerCase();
      if (!q) return filas;
      return filas.filter(function (x) {
        return (x.usuario + " " + x.nombre + " " + (ACCIONES_PERFIL[x.evento] || x.evento) + " " + (x.pais ? nombrePais(x.pais) + " " + x.pais : "desconocido")).toLowerCase().indexOf(q) >= 0;
      });
    }
    function nMarcados() { return Object.keys(marcados).length; }

    function pintar() {
      var v = visibles();
      vaciar(cabecera);
      if (seleccionando) {
        var todo = el("input", { type: "checkbox", "aria-label": "Marcar todos los visibles" });
        todo.checked = v.length > 0 && v.every(function (x) { return marcados[x.id]; });
        todo.addEventListener("change", function () { v.forEach(function (x) { if (todo.checked) marcados[x.id] = true; else delete marcados[x.id]; }); pintar(); });
        cabecera.appendChild(el("th", { class: "col-chk" }, todo));
      }
      ["Hora", "Perfil", "Acción", "País", "Dispositivo"].forEach(function (t) { cabecera.appendChild(el("th", {}, t)); });
      vaciar(cuerpo);
      v.forEach(function (x) {
        var tr = el("tr", { class: marcados[x.id] ? "marcada" : "" });
        if (seleccionando) {
          var chk = el("input", { type: "checkbox", "aria-label": "Marcar registro" });
          chk.checked = !!marcados[x.id];
          chk.addEventListener("change", function () { if (chk.checked) marcados[x.id] = true; else delete marcados[x.id]; pintar(); });
          tr.appendChild(el("td", { class: "col-chk" }, chk));
        }
        var pais = x.pais ? bandera(x.pais) + " " + nombrePais(x.pais) : "Desconocido";
        tr.appendChild(el("td", { class: "nowrap" }, fmtFecha(x.fecha)));
        tr.appendChild(el("td", {}, x.nombre, el("div", { class: "muted pequeno-t" }, "@" + x.usuario)));
        tr.appendChild(el("td", {}, ACCIONES_PERFIL[x.evento] || x.evento));
        tr.appendChild(el("td", { class: "nowrap" }, pais));
        tr.appendChild(el("td", {}, dispositivoCorto(x.dispositivo), el("div", { class: "muted pequeno-t" }, x.ip && x.ip !== "desconocida" ? x.ip : "")));
        cuerpo.appendChild(tr);
      });
      vacio.textContent = filas.length ? "Ningún registro coincide con la búsqueda." : "Todavía no hay registros de perfiles.";
      vacio.hidden = v.length > 0;
      cuenta.textContent = total + (total === 1 ? " registro" : " registros") + (seleccionando ? " · " + nMarcados() + " marcados" : "");
      rotular(btnSel, seleccionando ? "Cancelar selección" : "Seleccionar");
      btnTodos.hidden = !seleccionando; btnBorrarSel.hidden = !seleccionando;
      rotular(btnBorrarSel, "Borrar seleccionados (" + nMarcados() + ")");
      btnBorrarSel.disabled = nMarcados() === 0;
      btnBorrarTodos.disabled = total === 0;
      masBtn.hidden = !hayMas;
    }

    function cargar(mas) {
      aviso.textContent = "";
      var antes = mas && filas.length ? filas[filas.length - 1].id : null;
      var args = { p_limite: 200 }; if (antes) args.p_antes = antes;
      api("admin_registros_perfiles", args).then(function (r) {
        if (g !== generacion) return;
        if (!r.ok) { aviso.textContent = msg(r); vacio.textContent = "No se pudo cargar."; return; }
        var lote = r.registros.slice(0, 200);
        hayMas = r.registros.length > 200; total = Number(r.total);
        filas = mas ? filas.concat(lote) : lote;
        if (!mas) marcados = {};
        pintar();
      });
    }

    function pedirBorrado(descripcion, args) {
      aviso.textContent = "";
      pedirMaestra({
        titulo: "Borrar registros", texto: descripcion + " Esta acción no se puede deshacer. Escribe la contraseña maestra para confirmar.",
        boton: "Borrar", peligro: true,
        ejecutar: function (m) { args.p_maestra = m; return api("admin_borrar_registros_perfiles", args); }
      }).then(function (r) {
        if (!r || g !== generacion) return;
        seleccionando = false; marcados = {}; cargar(false);
      });
    }

    btnAct.addEventListener("click", function () { cargar(false); });
    masBtn.addEventListener("click", function () { cargar(true); });
    buscar.input.addEventListener("input", pintar);
    btnSel.addEventListener("click", function () { seleccionando = !seleccionando; marcados = {}; pintar(); });
    btnTodos.addEventListener("click", function () { visibles().forEach(function (x) { marcados[x.id] = true; }); pintar(); });
    btnBorrarSel.addEventListener("click", function () {
      var ids = Object.keys(marcados).map(Number);
      if (!ids.length) return;
      pedirBorrado("Se borrarán " + ids.length + (ids.length === 1 ? " registro seleccionado." : " registros seleccionados."), { p_ids: ids, p_todos: false });
    });
    btnBorrarTodos.addEventListener("click", function () {
      pedirBorrado("Se borrarán todos los registros de perfiles (" + total + ").", { p_ids: null, p_todos: true });
    });
    pintar(); cargar(false);
  }

  function vistaClaves(c, g) {
    var claves = [];
    var buscar = campoTexto({ id: "buscar", max: 80 });
    buscar.input.setAttribute("placeholder", "Buscar por nombre de identificación");
    buscar.input.setAttribute("aria-label", "Buscar");
    var filtro = el("select", { class: "f-select", "aria-label": "Filtrar por estado" },
      el("option", { value: "" }, "Todas"), el("option", { value: "sin_usar" }, "Sin usar"),
      el("option", { value: "usada" }, "Usadas"), el("option", { value: "suspendida" }, "Suspendidas"));
    var cuenta = el("span", { class: "muted" }, "");
    var actualizarBtn = iconizar(el("button", { type: "button", class: "btn secondary pequeno" }, "Actualizar"), "refresh");
    var aviso = el("p", { class: "f-error", role: "alert" });
    var cuerpo = el("tbody");
    var vacio = el("div", { class: "vacio" }, "Cargando…");

    c.appendChild(el("div", { class: "vista" },
      el("div", { class: "barra-herramientas" },
        el("div", { class: "f-box" }, buscar.input), filtro, actualizarBtn, cuenta),
      aviso,
      el("div", { class: "tabla-envoltorio" },
        el("table", { class: "tabla" },
          el("thead", {}, el("tr", {}, ["Nombre de identificación", "Estado", ""].map(function (t) { return el("th", {}, t); }))),
          cuerpo),
        vacio)));

    function accion(k) {
      var celda = el("td", { class: "acciones" });
      var borrar = el("button", { type: "button", class: "btn secondary pequeno" }, "Borrar");
      var info = el("button", {
        type: "button", class: "icono-btn", title: "Más información", "aria-label": "Más información de " + k.etiqueta
      });
      info.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 8h.01"/></svg>';
      info.addEventListener("click", function () { abrirDetalle(k, info, cargar); });
      var botones = function () { vaciar(celda); celda.appendChild(info); celda.appendChild(borrar); };
      borrar.addEventListener("click", function () {
        pedirMaestra({
          titulo: "Borrar clave", texto: (k.estado === "usada" ? "Se borra también la cuenta que usó esta clave." : "Se borra la clave.") + " Esta acción no se puede deshacer. Escribe la contraseña maestra para confirmar.",
          boton: "Borrar", peligro: true,
          ejecutar: function (m) { return api("admin_borrar_clave", { p_id: k.id, p_maestra: m }); }
        }).then(function (r) { if (r && g === generacion) cargar(); });
      });
      botones();
      return celda;
    }

    function pintar() {
      var q = buscar.input.value.trim().toLowerCase();
      var est = filtro.value;
      var visibles = claves.filter(function (k) {
        if (est === "suspendida" ? !k.suspendida : (est && k.estado !== est)) return false;
        return !q || String(k.etiqueta || "").toLowerCase().indexOf(q) !== -1;
      });
      vaciar(cuerpo);
      visibles.forEach(function (k) {
        cuerpo.appendChild(el("tr", {},
          el("td", {}, k.etiqueta),
          el("td", {}, el("div", { class: "fila-insignias" }, insignia(k.estado), insigniasRoles(k.roles), k.suspendida ? insigniaSuspendida() : null)),
          accion(k)));
      });
      cuenta.textContent = visibles.length + " de " + claves.length;
      vacio.hidden = visibles.length > 0;
      vacio.textContent = claves.length ? "Ninguna clave coincide con la búsqueda." : "Todavía no hay claves.";
    }

    function cargar() {
      aviso.textContent = "";
      return api("admin_listar_claves").then(function (r) {
        if (g !== generacion) return;
        if (!r.ok) { aviso.textContent = msg(r); vacio.hidden = false; vacio.textContent = "No se pudieron cargar las claves."; return; }
        claves = r.claves || [];
        pintar();
      });
    }

    buscar.input.addEventListener("input", pintar);
    filtro.addEventListener("change", pintar);
    actualizarBtn.addEventListener("click", cargar);
    cargar();
  }


  /* ---------- Consola ---------- */
  function vistaConsola(c, g) {
    var salida = el("div", { class: "consola-salida", role: "log", "aria-live": "polite", tabindex: "0" });
    var entrada = el("input", {
      class: "consola-entrada", type: "text", maxlength: "100", autocomplete: "off",
      spellcheck: "false", autocapitalize: "off", "aria-label": "Comando"
    });
    var historial = [], pos = 0, ocupado = false;
    function linea(texto, clase) {
      salida.appendChild(el("div", { class: "consola-linea" + (clase ? " " + clase : "") }, texto));
      salida.scrollTop = salida.scrollHeight;
    }
    linea("Consola de administración. Solo hay comandos seguros: escribe «ayuda» para verlos.", "tenue");
    linea("«cls» limpia la pantalla.", "tenue");

    var form = el("form", { class: "consola-form", novalidate: true, autocomplete: "off" },
      el("span", { class: "consola-prompt", "aria-hidden": "true" }, "›"), entrada);
    c.appendChild(el("div", { class: "vista" }, el("div", { class: "consola" }, salida, form)));

    form.addEventListener("submit", function (e) {
      e.preventDefault();
      var texto = entrada.value.trim();
      if (!texto || ocupado) return;
      entrada.value = "";
      historial.push(texto); pos = historial.length;
      linea("› " + texto, "eco");
      if (texto.toLowerCase() === "cls" || texto.toLowerCase() === "clear") { vaciar(salida); return; }
      ocupado = true;
      api("admin_consola", { p_linea: texto }).then(function (r) {
        ocupado = false;
        if (g !== generacion) return;
        if (!r.ok) { linea(msg(r), "error"); return; }
        (r.lineas || []).forEach(function (t) { linea(String(t)); });
        entrada.focus();
      });
    });
    entrada.addEventListener("keydown", function (e) {
      if (e.key === "ArrowUp" && historial.length) { e.preventDefault(); pos = Math.max(0, pos - 1); entrada.value = historial[pos] || ""; }
      else if (e.key === "ArrowDown" && historial.length) { e.preventDefault(); pos = Math.min(historial.length, pos + 1); entrada.value = historial[pos] || ""; }
    });
    salida.addEventListener("click", function () { if (!getSelection().toString()) entrada.focus(); });
    entrada.focus();
  }

  /* ---------- Registros ---------- */
  // Selector de color propio: js/selector-color.js
  function selectorColor(inicial, etiqueta, alCambiar) { return window.SelectorColor.crear(inicial, etiqueta, alCambiar); }

  /* ---------- Roles ---------- */
  function abrirEditorRol(rol, alGuardar) {
    var RI = window.RolIcono, previo = document.activeElement;
    var est = rol ? { forma: rol.forma, simbolo: rol.simbolo, c1: rol.c1, c2: rol.c2, cs: rol.cs || "#ffffff" }
                  : { forma: "dentado", simbolo: "palomita", c1: "#1d8cf8", c2: "#6c2fe6", cs: "#ffffff" };
    var degradado = rol ? !!rol.c2 : true;
    var nombre = campoTexto({ id: "rol-nombre", etiqueta: "Nombre", max: 30 });
    var desc = campoTexto({ id: "rol-desc", etiqueta: "Descripción (se ve en la página Roles)", max: 200 });
    var prio = campoTexto({ id: "rol-prio", etiqueta: "Prioridad (1 = la más alta)", max: 3, inputmode: "numeric", ayuda: "Junto al nombre se muestra el icono del rol con el número más bajo." });
    nombre.input.value = rol ? rol.nombre : ""; desc.input.value = rol ? rol.descripcion : ""; prio.input.value = rol ? rol.prioridad : "100";
    var vista = el("div", { class: "rol-vista" });
    function aspecto() { return { id: rol ? rol.id : "nuevo", forma: est.forma, simbolo: est.simbolo, c1: est.c1, c2: degradado ? est.c2 : null, cs: est.cs }; }
    function pintarVista() {
      vaciar(vista);
      vista.appendChild(iconoRolNodo(aspecto(), 64));
      vista.appendChild(iconoRolNodo(aspecto(), 32));
      vista.appendChild(iconoRolNodo(aspecto(), 16));
      vista.appendChild(el("span", { class: "muted" }, "Vista previa"));
    }
    function selector(titulo, claves, etiquetas, campo) {
      var grupo = el("div", { class: "rol-sel", role: "radiogroup", "aria-label": titulo });
      claves.forEach(function (k) {
        var b = el("button", { type: "button", class: "rol-op" + (est[campo] === k ? " activo" : ""), role: "radio", "aria-checked": String(est[campo] === k), title: etiquetas[k] });
        var m = {}; m.id = "op"; m.forma = campo === "forma" ? k : "ninguna"; m.simbolo = campo === "simbolo" ? k : "ninguno";
        if (campo === "forma") { m.simbolo = "ninguno"; }
        m.c1 = "#8a8f98"; m.c2 = null;
        if (k === "ninguna" || k === "ninguno") b.appendChild(el("span", { class: "rol-op-nada" }, "∅"));
        else b.appendChild(iconoRolNodo(m, 24));
        b.addEventListener("click", function () {
          est[campo] = k;
          Array.prototype.forEach.call(grupo.children, function (x) { x.classList.remove("activo"); x.setAttribute("aria-checked", "false"); });
          b.classList.add("activo"); b.setAttribute("aria-checked", "true");
          pintarVista();
        });
        grupo.appendChild(b);
      });
      return el("div", { class: "f-group" }, el("span", { class: "f-label" }, titulo), grupo);
    }
    var c1 = selectorColor(est.c1, "Color", function (h) { est.c1 = h; pintarVista(); });
    var c2 = selectorColor(est.c2 || "#6c2fe6", "Segundo color", function (h) { est.c2 = h; pintarVista(); });
    var modoS = el("button", { type: "button", class: "rol-modo" + (degradado ? "" : " activo"), role: "radio", "aria-checked": String(!degradado) }, "Color sólido");
    var modoD = el("button", { type: "button", class: "rol-modo" + (degradado ? " activo" : ""), role: "radio", "aria-checked": String(degradado) }, "Degradado");
    function modo(d) {
      degradado = d;
      modoS.classList.toggle("activo", !d); modoD.classList.toggle("activo", d);
      modoS.setAttribute("aria-checked", String(!d)); modoD.setAttribute("aria-checked", String(d));
      c2.hidden = !d; pintarVista();
    }
    modoS.addEventListener("click", function () { modo(false); }); modoD.addEventListener("click", function () { modo(true); });
    c2.hidden = !degradado;
    var cs = selectorColor(est.cs, "Color del símbolo", function (h) { est.cs = h; pintarVista(); });
    var error = el("p", { class: "f-error", role: "alert" });
    var guardar = iconizar(el("button", { type: "submit", class: "btn" }, rol ? "Guardar cambios" : "Crear rol"), "check");
    var cancelar = el("button", { type: "button", class: "btn secondary" }, "Cancelar");
    var form = el("form", { novalidate: true, autocomplete: "off" },
      el("div", { class: "modal-cab" }, el("h2", {}, rol ? "Editar rol" : "Crear rol")),
      vista, nombre.grupo, desc.grupo, prio.grupo,
      selector("Forma", RI.formas, RI.etqFormas, "forma"),
      selector("Símbolo", RI.simbolos, RI.etqSimbolos, "simbolo"),
      el("div", { class: "f-group" }, el("span", { class: "f-label" }, "Color"),
        el("div", { class: "rol-colores" }, modoS, modoD, c1, c2)),
      el("div", { class: "f-group" }, el("span", { class: "f-label" }, "Color del símbolo (dentro de la forma)"),
        el("div", { class: "rol-colores" }, cs, el("button", { type: "button", class: "btn secondary pequeno", onclick: function () { cs.poner("#ffffff"); } }, "Blanco"))),
      error, el("div", { class: "maestra-botones" }, cancelar, guardar));
    var fondo = el("div", { class: "modal-fondo" }, el("div", { class: "modal rol-editor", role: "dialog", "aria-modal": "true", "aria-label": rol ? "Editar rol" : "Crear rol" }, form));
    function cerrar() { document.removeEventListener("keydown", tecla, true); quitarAnimado(fondo); if (previo && previo.focus) previo.focus(); }
    function tecla(e) { if (e.key === "Escape" && !document.querySelector(".maestra-fondo") && !document.querySelector(".cp-pop:not([hidden])")) { e.stopPropagation(); cerrar(); } }
    document.addEventListener("keydown", tecla, true);
    cancelar.addEventListener("click", cerrar);
    fondo.addEventListener("pointerdown", function (e) { if (e.target === fondo) cerrar(); });
    limpiezas.push(cerrar);
    form.addEventListener("submit", function (e) {
      e.preventDefault(); error.textContent = "";
      var n = nombre.input.value.trim(), p = parseInt(prio.input.value, 10);
      if (!n) { error.textContent = "Escribe un nombre."; nombre.input.focus(); return; }
      if (!(p >= 1 && p <= 999)) { error.textContent = "La prioridad es un número entre 1 y 999."; prio.input.focus(); return; }
      if (est.forma === "ninguna" && est.simbolo === "ninguno") { error.textContent = "Elige al menos una forma o un símbolo."; return; }
      var a = aspecto();
      pedirMaestra({
        titulo: rol ? "Guardar cambios del rol" : "Crear rol", texto: "Escribe la contraseña maestra para confirmar.", boton: rol ? "Guardar" : "Crear",
        ejecutar: function (m) {
          return api("admin_guardar_rol", { p_id: rol ? rol.id : null, p_nombre: n, p_descripcion: desc.input.value.trim(), p_prioridad: p,
            p_forma: a.forma, p_simbolo: a.simbolo, p_c1: a.c1, p_c2: a.c2, p_cs: a.cs, p_maestra: m });
        }
      }).then(function (r) { if (r) { cerrar(); alGuardar(); } });
    });
    pintarVista();
    raiz.appendChild(fondo);
    nombre.input.focus();
  }

  function vistaRoles(c, g) {
    var lista = el("div", { class: "roles-lista" }, el("p", { class: "muted" }, "Cargando…"));
    var crear = iconizar(el("button", { type: "button", class: "btn" }, "Crear rol"), "mas");
    var aviso = el("p", { class: "f-error", role: "alert" });
    c.appendChild(el("div", { class: "vista" },
      el("div", { class: "barra-herramientas" }, crear, el("span", { class: "muted" }, "Los roles del sistema (Fundador y Administrador) se pueden editar pero no borrar.")),
      aviso, lista));
    function cargar() {
      api("admin_listar_roles").then(function (r) {
        if (g !== generacion) return;
        vaciar(lista);
        if (!r.ok) { aviso.textContent = msg(r); return; }
        aviso.textContent = "";
        r.roles.forEach(function (x) {
          var editar = el("button", { type: "button", class: "btn secondary pequeno" }, "Editar");
          editar.addEventListener("click", function () { abrirEditorRol(x, cargar); });
          var borrar = x.sistema ? null : el("button", { type: "button", class: "btn secondary pequeno" }, "Borrar");
          if (borrar) borrar.addEventListener("click", function () {
            pedirMaestra({
              titulo: "Borrar rol «" + x.nombre + "»", boton: "Borrar", peligro: true,
              texto: "Se quita este rol a las " + x.usuarios + " cuenta(s) que lo tienen. Esta acción no se puede deshacer. Escribe la contraseña maestra para confirmar.",
              ejecutar: function (m) { return api("admin_borrar_rol", { p_id: x.id, p_maestra: m }); }
            }).then(function (res) { if (res) cargar(); });
          });
          lista.appendChild(el("div", { class: "rol-fila" },
            iconoRolNodo(x, 40),
            el("div", { class: "rol-datos" },
              el("div", { class: "rol-nombre" }, x.nombre, x.insignia ? el("span", { class: "badge" }, "Insignia automática") : x.sistema ? el("span", { class: "badge" }, "Sistema") : null),
              el("div", { class: "muted" }, x.descripcion || "Sin descripción"),
              el("div", { class: "muted rol-meta" }, "Prioridad " + x.prioridad + " · " + x.usuarios + (x.usuarios === 1 ? " cuenta" : " cuentas"))),
            el("div", { class: "acciones" }, editar, borrar)));
        });
      });
    }
    crear.addEventListener("click", function () { abrirEditorRol(null, cargar); });
    cargar();
  }


  /* ---------- Solicitudes: reportes, eliminación de cuenta y recuperación ---------- */
  var TIPOS_SOL = { reporte: "Reporte", eliminacion: "Eliminación de cuenta", recuperacion: "Recuperación de cuenta" };
  function vistaSolicitudes(c, g) {
    var tipo = null, estado = "pendiente";
    var lista = el("div", { class: "sol-lista" }, el("p", { class: "muted" }, "Cargando…"));
    var aviso = el("p", { class: "f-error", role: "alert" });
    var barraTipo = el("div", { class: "segmented", role: "group", "aria-label": "Tipo de solicitud" });
    var barraEstado = el("div", { class: "segmented", role: "group", "aria-label": "Estado" });
    var botonesTipo = {}, botonesEstado = {};
    var refrescar = iconizar(el("button", { type: "button", class: "btn secondary" }, "Actualizar"), "refresh");
    [["", "Todas"], ["reporte", "Reportes"], ["eliminacion", "Eliminación"], ["recuperacion", "Recuperación"]].forEach(function (p) {
      var b = el("button", { type: "button", class: "seg", "aria-pressed": "false" }, p[1]);
      b.addEventListener("click", function () { tipo = p[0] || null; pintarFiltros(); cargar(); });
      botonesTipo[p[0]] = { b: b, base: p[1] }; barraTipo.appendChild(b);
    });
    [["pendiente", "Pendientes"], ["cerradas", "Cerradas"]].forEach(function (p) {
      var b = el("button", { type: "button", class: "seg", "aria-pressed": "false" }, p[1]);
      b.addEventListener("click", function () { estado = p[0]; pintarFiltros(); cargar(); });
      botonesEstado[p[0]] = b; barraEstado.appendChild(b);
    });
    function pintarFiltros() {
      Object.keys(botonesTipo).forEach(function (k) { var on = (k || null) === tipo; botonesTipo[k].b.classList.toggle("activo", on); botonesTipo[k].b.setAttribute("aria-pressed", String(on)); });
      Object.keys(botonesEstado).forEach(function (k) { var on = k === estado; botonesEstado[k].classList.toggle("activo", on); botonesEstado[k].setAttribute("aria-pressed", String(on)); });
    }
    c.appendChild(el("div", { class: "vista" }, el("div", { class: "barra-herramientas" }, barraTipo, barraEstado, refrescar), aviso, lista));
    // Datos de contacto de una recuperación de cuenta (correo y teléfono obligatorios)
    function contacto(x) {
      if (!x.correo && !x.telefono) return null;
      return el("div", { class: "sol-contacto" },
        x.correo ? el("span", {}, el("span", { class: "muted" }, "Correo: "), el("strong", {}, x.correo)) : null,
        x.telefono ? el("span", {}, el("span", { class: "muted" }, "Teléfono: "), el("strong", {}, x.telefono)) : null);
    }
    // Imágenes adjuntas: se piden solo al pulsar el botón (pueden pesar)
    function galeria(x) {
      var n = x.n_imagenes || 0; if (!n) return null;
      var caja = el("div", { class: "sol-imagenes" });
      var btn = iconizar(el("button", { type: "button", class: "btn secondary" }, "Ver imágenes (" + n + ")"), "imagen");
      var abierto = false;
      btn.addEventListener("click", function () {
        if (abierto) { vaciar(caja); abierto = false; return; }
        btn.disabled = true; aviso.textContent = "";
        api("admin_imagenes_solicitud", { p_id: x.id }).then(function (r) {
          btn.disabled = false;
          if (!r.ok) { aviso.textContent = msg(r); return; }
          vaciar(caja); abierto = true;
          (r.imagenes || []).forEach(function (d) {
            if (typeof d !== "string" || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+\/]+={0,2}$/.test(d)) return;
            var im = el("img", { alt: "Imagen adjunta", class: "sol-img", loading: "lazy" }); im.src = d;
            var a = el("button", { type: "button", class: "sol-img-btn", "aria-label": "Ampliar imagen" }, im);
            a.addEventListener("click", function () { a.classList.toggle("grande"); });
            caja.appendChild(a);
          });
        });
      });
      return el("div", {}, btn, caja);
    }
    function tarjeta(x) {
      var nombre = function (u) { return el("strong", {}, u ? "@" + u : "(cuenta borrada)"); };
      var titulo;
      if (x.tipo === "reporte") titulo = el("div", { class: "sol-titulo" }, nombre(x.de_usuario), " reportó a ", nombre(x.contra_usuario));
      else if (x.tipo === "eliminacion") titulo = el("div", { class: "sol-titulo" }, nombre(x.de_usuario), " pide eliminar su cuenta");
      else titulo = el("div", { class: "sol-titulo" }, "Recuperación de ", nombre(x.de_usuario), x.de_existe ? null : el("span", { class: "badge bloqueo" }, "La cuenta no existe"));
      var acciones = el("div", { class: "acciones" });
      var cierre = function (nuevo) {
        return function () {
          aviso.textContent = "";
          api("admin_cerrar_solicitud", { p_id: x.id, p_estado: nuevo }).then(function (r) {
            if (g !== generacion) return;
            if (!r.ok) { aviso.textContent = r.error === "no_existe" ? "Esa solicitud ya fue atendida." : msg(r); cargar(); return; }
            cargar();
          });
        };
      };
      if (x.estado === "pendiente") {
        var ok = iconizar(el("button", { type: "button", class: "btn secondary" }, "Marcar como resuelta"), "check"); ok.addEventListener("click", cierre("resuelta"));
        var no = iconizar(el("button", { type: "button", class: "btn secondary" }, "Descartar"), "descartar"); no.addEventListener("click", cierre("descartada"));
        acciones.appendChild(ok); acciones.appendChild(no);
        if (x.tipo === "eliminacion" && x.de_existe) {
          var del = iconizar(el("button", { type: "button", class: "btn danger" }, "Eliminar la cuenta"), "borrar");
          del.addEventListener("click", function () {
            pedirMaestra({
              titulo: "Eliminar la cuenta de @" + x.de_usuario, boton: "Eliminar cuenta", peligro: true,
              texto: "Se borra la cuenta y todos sus datos (seguidores, amistades, sesiones…). No se puede deshacer. Escribe la contraseña maestra para confirmar.",
              ejecutar: function (m) { return api("admin_eliminar_cuenta", { p_id: x.id, p_maestra: m }); }
            }).then(function (res) { if (res) cargar(); });
          });
          acciones.appendChild(del);
        }
      }
      return el("article", { class: "sol-card" },
        el("div", { class: "sol-cab" }, el("span", { class: "badge" }, TIPOS_SOL[x.tipo] || x.tipo),
          x.estado !== "pendiente" ? el("span", { class: "badge " + (x.estado === "resuelta" ? "usada" : "") }, x.estado === "resuelta" ? "Resuelta" : "Descartada") : null,
          el("span", { class: "muted" }, fmtFecha(x.creado))),
        titulo,
        el("p", { class: "sol-texto" }, x.texto),
        contacto(x),
        galeria(x),
        el("div", { class: "muted sol-meta" }, (x.ip && x.ip !== "desconocida" ? "IP " + x.ip : "") + (x.cerrada_en ? (x.ip ? " · " : "") + "Cerrada " + fmtFecha(x.cerrada_en) : "")),
        acciones.children.length ? acciones : null);
    }
    function cargar() {
      api("admin_listar_solicitudes", { p_tipo: tipo, p_estado: estado, p_limite: 100 }).then(function (r) {
        if (g !== generacion) return;
        vaciar(lista);
        if (!r.ok) { aviso.textContent = msg(r); return; }
        var p = r.pendientes || {};
        botonesTipo[""].b.textContent = "Todas" + ((p.reporte || 0) + (p.eliminacion || 0) + (p.recuperacion || 0) ? " (" + ((p.reporte || 0) + (p.eliminacion || 0) + (p.recuperacion || 0)) + ")" : "");
        botonesTipo.reporte.b.textContent = "Reportes" + (p.reporte ? " (" + p.reporte + ")" : "");
        botonesTipo.eliminacion.b.textContent = "Eliminación" + (p.eliminacion ? " (" + p.eliminacion + ")" : "");
        botonesTipo.recuperacion.b.textContent = "Recuperación" + (p.recuperacion ? " (" + p.recuperacion + ")" : "");
        marcarPendientes((p.reporte || 0) + (p.eliminacion || 0) + (p.recuperacion || 0));
        if (!r.items.length) { lista.appendChild(el("p", { class: "muted" }, estado === "pendiente" ? "No hay solicitudes pendientes." : "No hay solicitudes cerradas.")); return; }
        r.items.forEach(function (x) { lista.appendChild(tarjeta(x)); });
      });
    }
    refrescar.addEventListener("click", function () { cargar(); });
    var t = setInterval(function () { if (!document.hidden) cargar(); }, 20000);
    limpiezas.push(function () { clearInterval(t); });
    pintarFiltros(); cargar();
  }

  var ACCIONES = {
    acceso_admin: "Entró al panel", crear_clave: "Creó una clave", ver_clave: "Vio una clave",
    borrar_clave: "Borró una clave", cuenta_creada: "Se creó una cuenta", consola: "Comando de consola",
    desbloquear: "Desbloqueó", borrar_registros: "Borró registros", borrar_registros_perfiles: "Borró registros de perfiles",
    suspender_cuenta: "Suspendió una cuenta", reactivar_cuenta: "Reactivó una cuenta",
    asignar_fundador: "Asignó el rol de Fundador", asignar_admin_web: "Hizo administrador de la página", quitar_admin_web: "Quitó administrador de la página",
    crear_rol: "Creó un rol", editar_rol: "Editó un rol", borrar_rol: "Borró un rol", asignar_rol: "Dio un rol", quitar_rol: "Quitó un rol",
    cerrar_solicitud: "Cerró una solicitud", eliminar_cuenta: "Eliminó una cuenta",
    enviar_advertencia: "Envió una advertencia", quitar_advertencia: "Retiró una advertencia",
    crear_actualizacion: "Publicó una actualización", borrar_actualizacion: "Borró una actualización"
  };
  function detalleTexto(d) {
    if (!d || typeof d !== "object") return "";
    var partes = [];
    if (d.etiqueta) partes.push(d.etiqueta);
    if (d.usuario) partes.push("usuario " + d.usuario);
    if (d.comando) partes.push("comando " + d.comando);
    if (d.contra) partes.push("contra " + d.contra);
    if (d.estado) partes.push(d.estado);
    if (d.cuenta_borrada) partes.push("cuenta borrada: " + d.cuenta_borrada);
    if (d.sesiones != null) partes.push(d.sesiones + " sesiones");
    if (d.bloqueos != null) partes.push(d.bloqueos + " bloqueos");
    if (d.tipo) partes.push(d.tipo + ": " + (d.objetivo || ""));
    if (d.cantidad != null) partes.push(d.cantidad + (d.cantidad === 1 ? " registro" : " registros") + (d.todos ? " (todos)" : ""));
    return partes.join(" · ");
  }

  function vistaRegistros(c, g) {
    var datos = [], seleccionando = false, marcados = {};
    var filtro = el("select", { class: "f-select", "aria-label": "Filtrar por acción" }, el("option", { value: "" }, "Todas las acciones"),
      Object.keys(ACCIONES).map(function (k) { return el("option", { value: k }, ACCIONES[k]); }));
    var cuenta = el("span", { class: "muted" }, "");
    var refrescar = iconizar(el("button", { type: "button", class: "btn secondary pequeno" }, "Actualizar"), "refresh");
    var btnSel = iconizar(el("button", { type: "button", class: "btn secondary pequeno" }, "Seleccionar"), "seleccionar");
    var btnTodos = iconizar(el("button", { type: "button", class: "btn secondary pequeno" }, "Seleccionar todo"), "todo");
    var btnBorrarSel = iconizar(el("button", { type: "button", class: "btn danger pequeno" }, "Borrar seleccionados"), "borrar");
    var btnBorrarTodos = iconizar(el("button", { type: "button", class: "btn danger pequeno" }, "Borrar todos"), "borrar");
    var aviso = el("p", { class: "f-error", role: "alert" });
        var cabecera = el("tr");
    var cuerpo = el("tbody");
    var vacio = el("div", { class: "vacio cargando" }, "Cargando…");
    c.appendChild(el("div", { class: "vista" },
      el("div", { class: "barra-herramientas" }, filtro, refrescar, btnSel, btnTodos, btnBorrarSel, btnBorrarTodos, cuenta), aviso,
      el("div", { class: "tabla-envoltorio" },
        el("table", { class: "tabla tabla-registros" }, el("thead", {}, cabecera), cuerpo),
        vacio)));

    function visibles() { var f = filtro.value; return datos.filter(function (x) { return !f || x.accion === f; }); }
    function nMarcados() { return Object.keys(marcados).length; }

    function pintar() {
      var v = visibles();
      vaciar(cabecera);
      if (seleccionando) {
        var todo = el("input", { type: "checkbox", "aria-label": "Marcar todos los visibles" });
        todo.checked = v.length > 0 && v.every(function (x) { return marcados[x.id]; });
        todo.addEventListener("change", function () { v.forEach(function (x) { if (todo.checked) marcados[x.id] = true; else delete marcados[x.id]; }); pintar(); });
        cabecera.appendChild(el("th", { class: "col-chk" }, todo));
      }
      ["Fecha", "Quién", "Acción", "Detalle"].forEach(function (t) { cabecera.appendChild(el("th", {}, t)); });
      vaciar(cuerpo);
      v.forEach(function (x) {
        var tr = el("tr", { class: marcados[x.id] ? "marcada" : "" });
        if (seleccionando) {
          var chk = el("input", { type: "checkbox", "aria-label": "Marcar registro" });
          chk.checked = !!marcados[x.id];
          chk.addEventListener("change", function () { if (chk.checked) marcados[x.id] = true; else delete marcados[x.id]; pintar(); });
          tr.appendChild(el("td", { class: "col-chk" }, chk));
        }
        tr.appendChild(el("td", { class: "nowrap" }, fmtFecha(x.cuando)));
        tr.appendChild(el("td", {}, x.actor_email || "Sistema / web pública"));
        tr.appendChild(el("td", {}, ACCIONES[x.accion] || x.accion));
        tr.appendChild(el("td", { class: "detalle-celda" }, detalleTexto(x.detalle)));
        cuerpo.appendChild(tr);
      });
      cuenta.textContent = v.length + " de " + datos.length + (seleccionando ? " · " + nMarcados() + " marcados" : "");
      vacio.hidden = v.length > 0;
      vacio.classList.remove("cargando");
      vacio.textContent = datos.length ? "Nada con ese filtro." : "Todavía no hay registros.";
      rotular(btnSel, seleccionando ? "Cancelar selección" : "Seleccionar");
      btnTodos.hidden = !seleccionando; btnBorrarSel.hidden = !seleccionando;
      rotular(btnBorrarSel, "Borrar seleccionados (" + nMarcados() + ")");
      btnBorrarSel.disabled = nMarcados() === 0;
      btnBorrarTodos.disabled = datos.length === 0;
    }
    function cargar() {
      aviso.textContent = "";
      return api("admin_registros", { p_limite: 300 }).then(function (r) {
        if (g !== generacion) return;
        if (!r.ok) { aviso.textContent = msg(r); vacio.hidden = false; vacio.textContent = "No se pudieron cargar los registros."; return; }
        datos = r.registros || [];
        var vivos = {}; datos.forEach(function (x) { vivos[x.id] = true; });
        Object.keys(marcados).forEach(function (k) { if (!vivos[k]) delete marcados[k]; });
        pintar();
      });
    }
    function pedirBorrado(descripcion, args) {
      aviso.textContent = "";
      pedirMaestra({
        titulo: "Borrar registros", texto: descripcion + " Esta acción no se puede deshacer. Escribe la contraseña maestra para confirmar.",
        boton: "Borrar", peligro: true,
        ejecutar: function (m) { args.p_maestra = m; return api("admin_borrar_registros", args); }
      }).then(function (r) {
        if (!r || g !== generacion) return;
        seleccionando = false; marcados = {}; cargar();
      });
    }

    filtro.addEventListener("change", pintar);
    refrescar.addEventListener("click", cargar);
    btnSel.addEventListener("click", function () { seleccionando = !seleccionando; marcados = {}; pintar(); });
    btnTodos.addEventListener("click", function () { visibles().forEach(function (x) { marcados[x.id] = true; }); pintar(); });
    btnBorrarSel.addEventListener("click", function () {
      var ids = Object.keys(marcados).map(Number);
      if (!ids.length) return;
      pedirBorrado("Se borrarán " + ids.length + (ids.length === 1 ? " registro seleccionado." : " registros seleccionados."), { p_ids: ids, p_todos: false });
    });
    btnBorrarTodos.addEventListener("click", function () {
      pedirBorrado("Se borrarán todos los registros.", { p_ids: null, p_todos: true });
    });
    pintar(); cargar();
  }

  /* ---------- Mantenimiento: advertencias que se ven como iconos arriba a la derecha de la web ---------- */
  var NIVELES = { critico: "Crítico", moderado: "Moderado" };
  function vistaMantenimiento(c, g) {
    var aviso = el("p", { class: "f-error", role: "alert" });
    var lista = el("div", { class: "sol-lista" }, el("p", { class: "muted" }, "Cargando…"));
    var enviar = el("button", { type: "button", class: "btn" }, "Enviar advertencia");
    c.appendChild(el("section", { class: "card" },
      el("h2", { class: "card-t" }, "Advertencias"),
      el("p", { class: "muted" }, "Una advertencia aparece como un icono arriba a la derecha de toda la página (rojo = crítico, ámbar = moderado). Al pasar el cursor se ve su título y descripción. Máximo 6 a la vez."),
      el("div", { class: "barra-herramientas" }, enviar), aviso, lista));

    function cargar() {
      api("admin_listar_advertencias").then(function (r) {
        if (g !== generacion) return;
        vaciar(lista);
        if (!r.ok) { aviso.textContent = msg(r); return; }
        aviso.textContent = "";
        if (!r.items.length) { lista.appendChild(el("p", { class: "muted" }, "No hay advertencias activas.")); return; }
        r.items.forEach(function (a) {
          var quitar = iconizar(el("button", { type: "button", class: "btn secondary pequeno" }, "Retirar"), "borrar");
          quitar.addEventListener("click", function () {
            quitar.disabled = true;
            api("admin_quitar_advertencia", { p_id: a.id }).then(function (x) {
              if (g !== generacion) return;
              if (!x.ok) { aviso.textContent = msg(x); quitar.disabled = false; return; }
              cargar();
            });
          });
          lista.appendChild(el("div", { class: "sol-card" },
            el("div", { class: "sol-cab" },
              el("span", { class: "badge " + (a.nivel === "critico" ? "usada bloqueo" : "") }, NIVELES[a.nivel] || a.nivel),
              el("strong", { class: "sol-titulo" }, a.titulo),
              el("span", { class: "muted nowrap" }, fmtFecha(a.creado))),
            el("p", { class: "sol-texto" }, a.texto),
            el("div", { class: "barra-herramientas" }, quitar)));
        });
      });
    }

    /* ----- Actualizaciones (novedades que se ven en Principal → botón «Actualizaciones») ----- */
    var avisoAct = el("p", { class: "f-error", role: "alert" });
    var listaAct = el("div", { class: "sol-lista" }, el("p", { class: "muted" }, "Cargando…"));
    var publicar = el("button", { type: "button", class: "btn" }, "Publicar actualización");
    c.appendChild(el("section", { class: "card" },
      el("h2", { class: "card-t" }, "Actualizaciones"),
      el("p", { class: "muted" }, "Novedades de la página con título, descripción y fecha. Se ven en Principal con el botón de iconos «Actualizaciones»."),
      el("div", { class: "barra-herramientas" }, publicar), avisoAct, listaAct));
    function fechaCorta(d) {
      var p = String(d).split("-"), x = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]));
      return isNaN(x) ? String(d) : x.toLocaleDateString("es-ES", { dateStyle: "long", timeZone: "UTC" });
    }
    function cargarAct() {
      api("actualizaciones_lista").then(function (r) {
        if (g !== generacion) return;
        vaciar(listaAct);
        if (!r.ok) { avisoAct.textContent = msg(r); return; }
        avisoAct.textContent = "";
        if (!r.items.length) { listaAct.appendChild(el("p", { class: "muted" }, "No hay actualizaciones publicadas.")); return; }
        r.items.forEach(function (u) {
          var borrar = iconizar(el("button", { type: "button", class: "btn secondary pequeno" }, "Borrar"), "borrar");
          borrar.addEventListener("click", function () {
            if (!borrar.dataset.seguro) { borrar.dataset.seguro = "1"; rotular(borrar, "Pulsa otra vez para borrar"); return; }
            borrar.disabled = true;
            api("admin_borrar_actualizacion", { p_id: u.id }).then(function (x) {
              if (g !== generacion) return;
              if (!x.ok) { avisoAct.textContent = msg(x); borrar.disabled = false; return; }
              cargarAct();
            });
          });
          listaAct.appendChild(el("div", { class: "sol-card" },
            el("div", { class: "sol-cab" }, el("strong", { class: "sol-titulo" }, u.titulo), el("span", { class: "muted nowrap" }, fechaCorta(u.fecha))),
            el("p", { class: "sol-texto" }, u.texto),
            el("div", { class: "barra-herramientas" }, borrar)));
        });
      });
    }
    publicar.addEventListener("click", function () {
      var abridor = document.activeElement;
      var error = el("p", { class: "f-error", role: "alert" });
      var titulo = campoTexto({ id: "act-titulo", max: 80, etiqueta: "Título" });
      var texto = el("textarea", { class: "f-input f-area", id: "act-texto", maxlength: "2000", rows: "5", "aria-label": "Descripción", placeholder: "Descripción" });
      var cuenta = el("span", { class: "muted" }, "0 / 2000");
      texto.addEventListener("input", function () { cuenta.textContent = texto.value.length + " / 2000"; });
      var hoy = new Date(); var iso = hoy.getFullYear() + "-" + String(hoy.getMonth() + 1).padStart(2, "0") + "-" + String(hoy.getDate()).padStart(2, "0");
      var fecha = el("input", { class: "f-input", id: "act-fecha", type: "date", value: iso, min: "2020-01-01", "aria-label": "Fecha" });
      var si = el("button", { type: "submit", class: "btn" }, "Publicar");
      var no = el("button", { type: "button", class: "btn secondary" }, "Cancelar");
      var form = el("form", { class: "maestra-form", novalidate: true, autocomplete: "off" },
        el("h2", { id: "act-t" }, "Publicar actualización"),
        el("p", { class: "muted" }, "Se verá en Principal, también para los invitados."),
        titulo.grupo,
        el("div", { class: "f-group" }, el("label", { class: "f-label", "for": "act-texto" }, "Descripción"), el("div", { class: "f-box" }, texto), cuenta),
        el("div", { class: "f-group" }, el("label", { class: "f-label", "for": "act-fecha" }, "Fecha"), el("div", { class: "f-box" }, fecha)),
        error, el("div", { class: "maestra-botones" }, no, si));
      var tarjeta = el("div", { class: "modal maestra-tarjeta", role: "dialog", "aria-modal": "true", "aria-labelledby": "act-t" }, form);
      var fondo = el("div", { class: "modal-fondo maestra-fondo" }, tarjeta);
      var ocupado = false;
      function cerrar() {
        window.removeEventListener("keydown", tecla, true);
        quitarAnimado(fondo);
        if (abridor && abridor.focus && document.body.contains(abridor)) abridor.focus();
      }
      function tecla(e) {
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (!ocupado) cerrar(); }
        else if (e.key === "Tab") {
          var f = [titulo.input, texto, fecha, no, si].filter(function (x) { return !x.disabled; });
          var i = f.indexOf(document.activeElement);
          if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
          else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
        }
      }
      window.addEventListener("keydown", tecla, true);
      fondo.addEventListener("pointerdown", function (e) { if (e.target === fondo && !ocupado) cerrar(); });
      no.addEventListener("click", function () { if (!ocupado) cerrar(); });
      form.addEventListener("submit", function (e) {
        e.preventDefault(); error.textContent = "";
        if (!titulo.input.value.trim()) { error.textContent = msg({ error: "titulo_vacio" }); titulo.input.focus(); return; }
        if (!texto.value.trim()) { error.textContent = msg({ error: "texto_vacio" }); texto.focus(); return; }
        if (!fecha.value) { error.textContent = msg({ error: "fecha" }); fecha.focus(); return; }
        ocupado = true; si.disabled = true; no.disabled = true;
        api("admin_crear_actualizacion", { p_titulo: titulo.input.value, p_texto: texto.value, p_fecha: fecha.value }).then(function (r) {
          ocupado = false; si.disabled = false; no.disabled = false;
          if (!r.ok) { error.textContent = msg(r); return; }
          cerrar();
          if (g === generacion) cargarAct();
        });
      });
      document.body.appendChild(fondo);
      titulo.input.focus();
    });
    cargarAct();

    enviar.addEventListener("click", function () {
      var abridor = document.activeElement;
      var error = el("p", { class: "f-error", role: "alert" });
      var nivel = el("select", { class: "f-select", id: "adv-nivel", "aria-label": "Categoría" },
        el("option", { value: "critico" }, "Crítico"), el("option", { value: "moderado" }, "Moderado"));
      nivel.value = "moderado";
      var titulo = campoTexto({ id: "adv-titulo", max: 80, etiqueta: "Título" });
      var texto = el("textarea", { class: "f-input f-area", id: "adv-texto", maxlength: "500", rows: "4", "aria-label": "Descripción", placeholder: "Descripción" });
      var cuenta = el("span", { class: "muted" }, "0 / 500");
      texto.addEventListener("input", function () { cuenta.textContent = texto.value.length + " / 500"; });
      var si = el("button", { type: "submit", class: "btn" }, "Enviar");
      var no = el("button", { type: "button", class: "btn secondary" }, "Cancelar");
      var form = el("form", { class: "maestra-form", novalidate: true, autocomplete: "off" },
        el("h2", { id: "adv-t" }, "Enviar advertencia"),
        el("p", { class: "muted" }, "Se mostrará a todos los usuarios, también a los invitados, hasta que la retires."),
        el("div", { class: "f-group" }, el("label", { class: "f-label", "for": "adv-nivel" }, "Categoría"), nivel),
        titulo.grupo,
        el("div", { class: "f-group" }, el("label", { class: "f-label", "for": "adv-texto" }, "Descripción"), el("div", { class: "f-box" }, texto), cuenta),
        error, el("div", { class: "maestra-botones" }, no, si));
      var tarjeta = el("div", { class: "modal maestra-tarjeta", role: "dialog", "aria-modal": "true", "aria-labelledby": "adv-t" }, form);
      var fondo = el("div", { class: "modal-fondo maestra-fondo" }, tarjeta);
      var ocupado = false;
      function cerrar() {
        window.removeEventListener("keydown", tecla, true);
        quitarAnimado(fondo);
        if (abridor && abridor.focus && document.body.contains(abridor)) abridor.focus();
      }
      function tecla(e) {
        if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (!ocupado) cerrar(); }
        else if (e.key === "Tab") {
          var f = [nivel, titulo.input, texto, no, si].filter(function (x) { return !x.disabled; });
          var i = f.indexOf(document.activeElement);
          if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
          else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
        }
      }
      window.addEventListener("keydown", tecla, true);
      fondo.addEventListener("pointerdown", function (e) { if (e.target === fondo && !ocupado) cerrar(); });
      no.addEventListener("click", function () { if (!ocupado) cerrar(); });
      form.addEventListener("submit", function (e) {
        e.preventDefault(); error.textContent = "";
        if (!titulo.input.value.trim()) { error.textContent = msg({ error: "titulo_vacio" }); titulo.input.focus(); return; }
        if (!texto.value.trim()) { error.textContent = msg({ error: "texto_vacio" }); texto.focus(); return; }
        ocupado = true; si.disabled = true; no.disabled = true;
        api("admin_enviar_advertencia", { p_nivel: nivel.value, p_titulo: titulo.input.value, p_texto: texto.value }).then(function (r) {
          ocupado = false; si.disabled = false; no.disabled = false;
          if (!r.ok) { error.textContent = msg(r); return; }
          cerrar();
          if (g === generacion) cargar();
        });
      });
      document.body.appendChild(fondo);
      titulo.input.focus();
    });
    cargar();
  }

  /* ---------- Red ---------- */
  var TIPOS_RED = { cod: "Registro con clave", login: "Inicio de sesión", ip: "Todos los intentos desde esta IP" };

  /* ---------- Países de acceso ---------- */
  function bandera(cod) {
    if (!/^[A-Z]{2}$/.test(cod) || cod === "XX" || cod === "T1") return "🌐";
    return String.fromCodePoint(0x1f1e6 + cod.charCodeAt(0) - 65, 0x1f1e6 + cod.charCodeAt(1) - 65);
  }
  function nombrePais(cod) {
    if (cod === "??" || cod === "XX") return "Desconocido";
    if (cod === "T1") return "Red Tor";
    try { return new Intl.DisplayNames(["es"], { type: "region" }).of(cod) || cod; } catch (e) { return cod; }
  }
  // Globo (arrastrable) o mapa plano con los países coloreados según sus accesos
  function mapaMundial(caja, datos, g) {
    var M = window.Mundo;
    if (!M || !M.paises) return null;
    var porPais = {}, max = 1;
    datos.forEach(function (x) { porPais[x.pais] = x; max = Math.max(max, Number(x.accesos)); });
    var modo = "globo";
    var rot = [-30, -15];
    var top = datos.filter(function (x) { return porPais[x.pais] && x.pais !== "??"; })[0];
    if (top) {
      var f0 = M.paises.filter(function (f) { return f.a2 === top.pais; })[0];
      if (f0) { var c0 = M.geoCentroid(f0); rot = [-c0[0], -c0[1] * .6]; }
    }
    var movimientoReducido = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var arrastrando = false;

    var svg = sv("svg", { class: "mundo-svg", role: "img", "aria-label": "Mapa de países desde los que se accede" });
    var oceano = sv("path", { class: "m-oceano" }), rejilla = sv("path", { class: "m-rejilla" });
    svg.appendChild(oceano); svg.appendChild(rejilla);
    var trazos = M.paises.map(function (f) {
      var d = f.a2 ? porPais[f.a2] : null, p = sv("path", { class: "m-pais" + (d ? " con" : "") });
      if (d) {
        p.setAttribute("fill-opacity", String(.4 + .6 * (Number(d.accesos) / max)));
        p.appendChild(nodoTexto("title", {}, nombrePais(f.a2) + ": " + d.accesos + (Number(d.accesos) === 1 ? " acceso" : " accesos") + " · " + d.cuentas + (Number(d.cuentas) === 1 ? " cuenta" : " cuentas")));
      } else {
        p.appendChild(nodoTexto("title", {}, f.a2 ? nombrePais(f.a2) : (f.nombre || "")));
      }
      svg.appendChild(p);
      return p;
    });

    function dibujar() {
      var W, H, proy;
      if (modo === "globo") {
        W = 520; H = 520;
        proy = M.geoOrthographic().scale(240).translate([W / 2, H / 2]).rotate(rot).clipAngle(90);
      } else {
        W = 900; H = 460;
        proy = M.geoNaturalEarth1().fitExtent([[6, 6], [W - 6, H - 6]], { type: "Sphere" });
      }
      svg.setAttribute("viewBox", "0 0 " + W + " " + H);
      var ruta = M.geoPath(proy);
      oceano.setAttribute("d", ruta({ type: "Sphere" }) || "");
      rejilla.setAttribute("d", ruta(M.geoGraticule10()) || "");
      M.paises.forEach(function (f, i) { trazos[i].setAttribute("d", ruta(f) || ""); });
    }

    var pista = el("span", { class: "muted" }, "Arrastra el globo para girarlo");
    var botGlobo = el("button", { type: "button", class: "seg selected", "aria-pressed": "true" }, "Globo");
    var botMapa = el("button", { type: "button", class: "seg", "aria-pressed": "false" }, "Mapa");
    function poner(m) {
      modo = m;
      botGlobo.classList.toggle("selected", m === "globo"); botGlobo.setAttribute("aria-pressed", String(m === "globo"));
      botMapa.classList.toggle("selected", m === "mapa"); botMapa.setAttribute("aria-pressed", String(m === "mapa"));
      svg.classList.toggle("plano", m === "mapa");
      pista.hidden = m === "mapa";
      dibujar();
    }
    botGlobo.addEventListener("click", function () { poner("globo"); });
    botMapa.addEventListener("click", function () { poner("mapa"); });

    // Arrastrar para girar el globo (ratón, tacto y lápiz). Los eventos de movimiento y de soltar se
    // escuchan en la ventana mientras dura el gesto, así nunca se queda «agarrado» ni bloqueado.
    var ult = null, idPuntero = null, ultimoToque = 0, redibuja = false;
    function programar() {
      if (redibuja) return;
      redibuja = true;
      requestAnimationFrame(function () { redibuja = false; dibujar(); });
    }
    function mover(e) {
      if (!arrastrando || (idPuntero !== null && e.pointerId !== idPuntero)) return;
      if (e.buttons === 0 && e.pointerType === "mouse") { soltar(); return; } // se soltó fuera de la ventana
      var k = 0.35;
      rot = [rot[0] + (e.clientX - ult[0]) * k, Math.max(-85, Math.min(85, rot[1] - (e.clientY - ult[1]) * k))];
      ult = [e.clientX, e.clientY];
      ultimoToque = Date.now();
      programar();
    }
    function soltar() {
      arrastrando = false; idPuntero = null; ultimoToque = Date.now();
      svg.classList.remove("arrastrando");
      window.removeEventListener("pointermove", mover);
      window.removeEventListener("pointerup", fin);
      window.removeEventListener("pointercancel", fin);
      window.removeEventListener("blur", soltar);
    }
    function fin(e) { if (idPuntero === null || e.pointerId === idPuntero) soltar(); }
    svg.addEventListener("pointerdown", function (e) {
      if (modo !== "globo" || (e.pointerType === "mouse" && e.button !== 0)) return;
      if (arrastrando) soltar(); // por si quedó un gesto anterior sin cerrar
      arrastrando = true; idPuntero = e.pointerId; ult = [e.clientX, e.clientY]; ultimoToque = Date.now();
      svg.classList.add("arrastrando");
      window.addEventListener("pointermove", mover);
      window.addEventListener("pointerup", fin);
      window.addEventListener("pointercancel", fin);
      window.addEventListener("blur", soltar);
      e.preventDefault();
    });
    svg.addEventListener("dragstart", function (e) { e.preventDefault(); });
    limpiezas.push(soltar);

    // Giro lento automático: se pausa mientras se arrastra y se reanuda 2,5 s después de soltar
    var raf = null, antes = 0;
    function paso(t) {
      if (g !== generacion || !document.body.contains(svg)) return;
      var dt = antes ? Math.min(t - antes, 64) : 0;
      antes = t;
      if (!movimientoReducido && modo === "globo" && !arrastrando && !document.hidden && Date.now() - ultimoToque > 2500) {
        rot = [rot[0] + dt * 0.006, rot[1]];
        dibujar();
      }
      raf = requestAnimationFrame(paso);
    }
    if (!movimientoReducido) raf = requestAnimationFrame(paso);
    limpiezas.push(function () { if (raf) cancelAnimationFrame(raf); });

    dibujar();
    return el("div", { class: "mundo" },
      el("div", { class: "mundo-barra" }, el("div", { class: "segmented", role: "group", "aria-label": "Vista del mapa" }, botGlobo, botMapa),
        pista),
      svg);
  }

  function pintarPaises(caja, r, g) {
    vaciar(caja);
    if (!r.ok) { caja.appendChild(el("div", { class: "vacio" }, msg(r))); return; }
    if (!r.paises.length) { caja.appendChild(el("div", { class: "vacio" }, "Todavía no hay accesos registrados.")); return; }
    var max = Math.max.apply(null, r.paises.map(function (x) { return Number(x.accesos); }));
    var conocidos = r.paises.filter(function (x) { return x.pais !== "??"; }).length;
    caja.appendChild(el("p", { class: "f-hint" }, conocidos + (conocidos === 1 ? " país" : " países") + " · " + r.total + (Number(r.total) === 1 ? " acceso" : " accesos") +
      ". El país lo informa la red del servidor; los accesos anteriores a esta función aparecen como «Desconocido»."));
    var mapa = mapaMundial(caja, r.paises, g);
    if (mapa) caja.appendChild(mapa);
    var lista = el("div", { class: "paises-lista" });
    r.paises.forEach(function (x) {
      var barra = el("span", { class: "pais-barra" }, el("i", { class: "pais-relleno" }));
      barra.firstChild.style.width = Math.max(3, (Number(x.accesos) / max) * 100) + "%";
      lista.appendChild(el("div", { class: "pais-fila" },
        el("span", { class: "pais-bandera", "aria-hidden": "true" }, bandera(x.pais)),
        el("div", { class: "pais-datos" },
          el("div", { class: "pais-nombre" }, nombrePais(x.pais), el("span", { class: "pais-cod" }, x.pais === "??" ? "" : x.pais)),
          barra),
        el("div", { class: "pais-num" }, el("b", {}, String(x.accesos)), " " + (Number(x.accesos) === 1 ? "acceso" : "accesos") +
          " · " + x.cuentas + (Number(x.cuentas) === 1 ? " cuenta" : " cuentas"))));
    });
    caja.appendChild(lista);
  }

  function vistaRed(c, g) {
    var ipEl = el("div", { class: "stat-num mono-chico" }, "…");
    var blqEl = el("div", { class: "stat-num" }, "…");
    var latEl = el("div", { class: "stat-num" }, "…");
    var tarjeta = function (num, etq) { return el("div", { class: "stat" }, num, el("div", { class: "stat-etq" }, etq)); };
    var NS = "http://www.w3.org/2000/svg";
    var svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 400 80"); svg.setAttribute("class", "grafica"); svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "Latencia reciente hacia el servidor");
    var linea = document.createElementNS(NS, "polyline");
    linea.setAttribute("class", "grafica-linea"); linea.setAttribute("points", "");
    svg.appendChild(linea);
    var aviso = el("p", { class: "f-error", role: "alert" });
    var cuerpo = el("tbody");
    var vacio = el("div", { class: "vacio cargando" }, "Cargando…");
    var paisesCaja = el("section", { class: "card paises" }, el("div", { class: "vacio cargando" }, "Cargando…"));

    c.appendChild(el("div", { class: "vista" },
      el("div", { class: "stats" }, tarjeta(ipEl, "Tu IP (vista por el servidor)"), tarjeta(blqEl, "Bloqueos activos"), tarjeta(latEl, "Latencia al servidor")),
      el("section", { class: "card" }, el("h2", {}, "Latencia en vivo"), svg,
        el("p", { class: "f-hint" }, "Cada punto es una consulta al servidor desde este navegador.")),
      el("h2", { class: "grupo-titulo" }, "Países de acceso"), paisesCaja,
      el("h2", { class: "grupo-titulo" }, "Intentos fallidos (últimos 7 días)"), aviso,
      el("div", { class: "tabla-envoltorio" },
        el("table", { class: "tabla" },
          el("thead", {}, el("tr", {}, ["Tipo", "Objetivo", "Fallos", "Estado", "Última vez", ""].map(function (t) { return el("th", {}, t); }))), cuerpo),
        vacio)));

    api("admin_paises").then(function (r) { if (g === generacion) pintarPaises(paisesCaja, r, g); });

    var muestras = [], pausado = false, enCurso = false;
    function dibujar() {
      var max = Math.max.apply(null, muestras.concat([100]));
      var pts = muestras.map(function (v, i) {
        var x = muestras.length === 1 ? 400 : (i / (muestras.length - 1)) * 400;
        return x.toFixed(1) + "," + (74 - (v / max) * 68).toFixed(1);
      }).join(" ");
      linea.setAttribute("points", pts);
    }
    function desbloquear(i) {
      var b = iconizar(el("button", { type: "button", class: "btn secondary pequeno" }, "Desbloquear"), "desbloquear");
      b.addEventListener("click", function () {
        b.disabled = true;
        api("admin_desbloquear", { p_tipo: i.tipo, p_objetivo: i.objetivo }).then(function (r) {
          if (g !== generacion) return;
          if (!r.ok) aviso.textContent = msg(r);
          actualizar(true);
        });
      });
      return b;
    }
    function actualizar(forzar) {
      if ((enCurso || pausado || document.hidden) && !forzar) return;
      enCurso = true;
      api("admin_red").then(function (r) {
        enCurso = false;
        if (g !== generacion) return;
        if (!r.ok) { aviso.textContent = msg(r); return; }
        aviso.textContent = "";
        ipEl.textContent = r.tu_ip;
        blqEl.textContent = r.bloqueos_activos;
        latEl.textContent = r.ms + " ms";
        muestras.push(r.ms); if (muestras.length > 40) muestras.shift();
        dibujar();
        vaciar(cuerpo);
        (r.intentos || []).forEach(function (i) {
          cuerpo.appendChild(el("tr", {},
            el("td", {}, TIPOS_RED[i.tipo] || i.tipo),
            el("td", { class: "mono" }, i.objetivo),
            el("td", {}, i.bloqueado ? "—" : String(i.fallos)),
            el("td", {}, i.bloqueado ? el("span", { class: "badge usada bloqueo" }, "Bloqueado hasta " + fmtFecha(i.hasta)) : "Libre"),
            el("td", { class: "nowrap" }, fmtFecha(i.actualizado)),
            el("td", { class: "nowrap" }, (i.bloqueado || i.fallos > 0) ? desbloquear(i) : null)));
        });
        vacio.hidden = (r.intentos || []).length > 0;
        vacio.classList.remove("cargando");
        vacio.textContent = "Sin intentos fallidos. Todo tranquilo.";
      });
    }
    var t = setInterval(actualizar, cfg.refrescoMs || 5000);
    limpiezas.push(function () { clearInterval(t); });
    actualizar(true);
  }

  /* ---------- Arranque ---------- */
  function arrancar() {
    if (!window.supabase || !cfg.url || !cfg.clave) {
      pantalla(el("h1", { class: "gate-prompt" }, "Falta configurar el panel"), el("p", { class: "muted" }, "Revisa js/config.js."));
      return;
    }
    if (!sb) {
      sb = window.supabase.createClient(cfg.url, cfg.clave, {
        auth: { flowType: "pkce", persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: "panel-admin-auth" }
      });
      sb.auth.onAuthStateChange(function (evento) {
        // Sin llamar a supabase aquí dentro (puede bloquear): solo se muestra el acceso.
        if (evento === "SIGNED_OUT" && admin) { admin = null; setTimeout(function () { mostrarLogin(); }, 0); }
      });
    }
    var huboError = /[?&#](error|error_description)=/.test(location.search + location.hash);
    pantallaCargando();
    sb.auth.getSession().then(function (r) {
      if (/[?&](code|error|error_description)=/.test(location.search)) {
        history.replaceState(null, "", location.pathname + location.hash);
      }
      var sesion = r.data && r.data.session;
      if (!sesion) { mostrarLogin(huboError ? "El inicio de sesión no se completó." : ""); return; }
      return continuarConSesion();
    }, function () { pantallaError("No se pudo leer la sesión."); });
  }

  arrancar();
})();
