"use strict";
(() => {
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const root = document.body, frames = $$(".frame"), notes = JSON.parse($("#notes").textContent), last = frames.length - 1;
  const steps = frames.map((f) => $$("[data-step]", f));
  let at = 0, step = 0, all = false, digits = "", speaker, started = Date.now(), idle;

  /* Reduce el texto de cada bloque hasta que quepa. */
  const over = (e) => e.scrollHeight > e.clientHeight + 2 || e.scrollWidth > e.clientWidth + 2;
  function fit() {
    root.classList.add("fitting");
    for (const e of $$(".fit")) for (let k = Number(e.dataset.max || 1); k > 0.42; k -= 0.04) { e.style.setProperty("--k", k.toFixed(2)); if (!over(e) && !$$(".tight", e).some((t) => t.scrollHeight > t.clientHeight + 2)) break; }
    root.classList.remove("fitting");
  }
  function size() {
    root.style.setProperty("--scale", Math.min(innerWidth / 1920, innerHeight / 1080));
    if (root.classList.contains("over")) root.style.setProperty("--mini", frames[0].clientWidth / 1920);
  }
  const toast = (text) => { const t = $("#toast"); t.textContent = text; t.classList.add("show"); clearTimeout(t.timer); t.timer = setTimeout(() => t.classList.remove("show"), 2600); };
  function render() {
    frames.forEach((f, i) => { const on = i === at; f.classList.toggle("on", on); f.inert = !on && !root.classList.contains("over"); });
    steps[at].forEach((e, i) => e.classList.toggle("shown", all || i < step));
    $("#count").textContent = `${at + 1} / ${last + 1}`;
    $("#bar").style.width = `${((at + (steps[at].length ? step / steps[at].length : 1)) / (last + 1)) * 100}%`;
    $("#live").textContent = `Diapositiva ${at + 1} de ${last + 1}: ${frames[at].getAttribute("aria-label")}`;
    hideTip();
    try { history.replaceState(null, "", `#${at + 1}`); } catch { /* vista previa aislada */ }
    syncSpeaker();
  }
  function go(i, end = false) { at = Math.max(0, Math.min(last, i)); step = end || all ? steps[at].length : Math.min(1, steps[at].length); render(); }
  function next() { if (!all && step < steps[at].length) { step++; render(); } else if (at < last) go(at + 1); }
  function prev() { if (!all && step > 1) { step--; render(); } else if (at > 0) go(at - 1, true); }

  const press = (name, on) => $(`#tools [data-do=${name}]`)?.setAttribute("aria-pressed", on);
  const toggle = (cls, name = cls) => { const on = root.classList.toggle(cls); press(name, on); return on; };
  function overview() {
    const on = toggle("over");
    size(); render();
    if (on) frames[at].scrollIntoView({ block: "center" }); else scrollTo(0, 0);
  }
  const dialog = (id) => { const d = $(id), open = !d.classList.contains("open"); $$(".dialog").forEach((x) => x.classList.remove("open")); if (open) { d.classList.add("open"); $("button", d)?.focus(); } };
  function index() {
    $("#index ol").replaceChildren(...frames.map((f, i) => { const li = document.createElement("li"), b = document.createElement("button"), n = document.createElement("span"); n.textContent = i + 1; b.append(n, f.getAttribute("aria-label")); if (i === at) b.setAttribute("aria-current", "true"); b.onclick = () => { dialog("#index"); go(i); }; li.append(b); return li; }));
    dialog("#index");
  }
  const full = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.().catch(() => toast("El navegador no permitió la pantalla completa.")));

  /* Ventana del orador */
  function present() {
    if (speaker && !speaker.closed) { speaker.focus(); return; }
    speaker = window.open("", "", "width=1100,height=720");
    if (!speaker) { toast("Descarga la presentación y ábrela en el navegador para usar la vista del orador. Permite las ventanas emergentes."); return; }
    const d = speaker.document;
    d.documentElement.lang = "es"; d.title = "Vista del orador";
    d.head.innerHTML = `<style>${$("style").textContent}
      html,body{overflow:hidden;background:#1c252d;color:#fff}body{display:grid;grid-template:auto 1fr auto/3fr 2fr;gap:18px;padding:18px;height:100vh}
      header,footer{grid-column:1/-1;display:flex;align-items:center;gap:18px;font-size:22px}header b{font-size:34px;font-variant-numeric:tabular-nums}
      .view{position:relative;aspect-ratio:16/9;overflow:hidden;border-radius:8px;background:#000;container-type:inline-size}
      .view .slide{width:1920px;height:1080px;inset:auto;left:0;top:0;transform-origin:0 0}
      #side{display:flex;flex-direction:column;gap:12px;min-height:0}#side .view{width:62%}#text{flex:1;overflow:auto;font-size:26px;line-height:1.45;white-space:pre-wrap;background:#fff;color:#11181e;border-radius:8px;padding:18px}
      footer button,header button{background:#ffffff24;color:#fff;border-radius:8px;padding:10px 22px}.view *{animation:none!important;pointer-events:none}.view [data-step]:not(.shown){opacity:.25;transform:none}</style>`;
    d.body.innerHTML = `<header><b id="timer">00:00</b><button id="reset">Reiniciar tiempo</button><span id="clock" style="margin-left:auto"></span><span id="n"></span></header><div class="view" id="now"></div><div id="side"><span>Siguiente</span><div class="view" id="then"></div><div id="text"></div></div><footer><button id="p">Anterior</button><button id="q">Siguiente</button></footer>`;
    d.body.className = root.classList.contains("plain") ? "plain" : "";
    d.body.style.cssText = root.style.cssText;
    $("#p", d).onclick = prev; $("#q", d).onclick = next; $("#reset", d).onclick = () => { started = Date.now(); tick(); };
    d.addEventListener("keydown", keys);
    speaker.addEventListener("resize", syncSpeaker);
    started = Date.now(); tick(); syncSpeaker();
  }
  const two = (n) => String(n).padStart(2, "0");
  function tick() {
    if (!speaker || speaker.closed) return;
    const s = Math.floor((Date.now() - started) / 1000), d = speaker.document;
    $("#timer", d).textContent = `${s >= 3600 ? `${Math.floor(s / 3600)}:` : ""}${two(Math.floor(s / 60) % 60)}:${two(s % 60)}`;
    $("#clock", d).textContent = new Date().toLocaleTimeString("es-CO", { hour: "2-digit", minute: "2-digit" });
  }
  setInterval(tick, 500);
  function syncSpeaker() {
    if (!speaker || speaker.closed) return;
    const d = speaker.document, put = (id, f) => { const v = $(id, d); v.replaceChildren(); if (!f) return; const s = d.importNode($(".slide", f), true); s.style.transform = `scale(${v.clientWidth / 1920})`; v.append(s); };
    put("#now", frames[at]); put("#then", frames[at + 1]);
    $$("#then [data-step]", d).forEach((e) => e.classList.add("shown"));
    $("#n", d).textContent = `${at + 1} / ${last + 1}`;
    $("#text", d).textContent = notes[at] || "Sin notas para esta diapositiva.";
  }

  /* Interacción dentro de las diapositivas */
  const results = new Map();
  function score() {
    const total = $$("[data-right]").length, ok = [...results.values()].filter(Boolean).length;
    $$(".score").forEach((e) => { e.textContent = results.size ? `Aciertos: ${ok} de ${total}` : ""; });
  }
  document.addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.matches(".option")) {
      const q = b.closest("[data-right]"), right = Number(q.dataset.right), chosen = Number(b.dataset.n), ok = chosen === right;
      $$(".option", q).forEach((o, i) => { o.disabled = true; o.classList.toggle("good", i === right); o.classList.toggle("bad", i === chosen && !ok && right >= 0); if (i === right) $("i", o).textContent = "✓"; else if (i === chosen && right >= 0) $("i", o).textContent = "✕"; });
      if (right >= 0) results.set(q, ok);
      $(".answer", q).style.visibility = "visible";
      $(".verdict", q).textContent = right < 0 ? "Respuesta registrada. " : ok ? "¡Correcto! " : `La respuesta es la ${"ABCDE"[right]}. `;
      score(); syncSpeaker();
    } else if (b.matches(".again")) {
      const q = b.closest("[data-right]"); results.delete(q);
      $$(".option", q).forEach((o, i) => { o.disabled = false; o.classList.remove("good", "bad"); $("i", o).textContent = "ABCDE"[i]; });
      $(".answer", q).style.visibility = "hidden"; score(); syncSpeaker();
    } else if (b.matches(".card")) { b.setAttribute("aria-expanded", b.classList.toggle("turned")); syncSpeaker(); }
    else if (b.matches(".tab")) tab(b);
    else if (b.matches(".see")) { const on = $(".data", b.closest(".slide")).classList.toggle("open"); b.textContent = on ? "Ver gráfico" : "Ver datos"; }
  });
  function tab(b) {
    const s = b.closest(".slide"), n = $$(".tab", s).indexOf(b);
    $$(".tab", s).forEach((t, i) => { t.setAttribute("aria-selected", i === n); t.tabIndex = i === n ? 0 : -1; });
    $$(".panels>div", s).forEach((p, i) => p.classList.toggle("open", i === n));
    b.focus(); syncSpeaker();
  }
  const tipBox = $("#tip"), hideTip = () => { tipBox.style.display = "none"; };
  function showTip(e, x, y) {
    const d = JSON.parse(e.dataset.tip);
    tipBox.replaceChildren(Object.assign(document.createElement("strong"), { textContent: d.t }), ...d.r.map(([c, n, v]) => { const r = document.createElement("div"), i = document.createElement("i"), b = document.createElement("b"); i.style.background = c; b.textContent = v; r.append(i, n, b); return r; }));
    tipBox.style.display = "block";
    const w = tipBox.offsetWidth, h = tipBox.offsetHeight;
    tipBox.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, x + 18))}px`; tipBox.style.top = `${y - h - 14 < 8 ? y + 20 : y - h - 14}px`;
  }
  document.addEventListener("focusin", (e) => { const m = e.target.closest?.("[data-tip]"); if (m) { const r = m.getBoundingClientRect(); showTip(m, r.left + r.width / 2, r.top); } else hideTip(); });

  /* Teclado, ratón y pantalla táctil */
  const wake = () => { root.classList.remove("idle"); clearTimeout(idle); idle = setTimeout(() => root.classList.add("idle"), 2600); };
  document.addEventListener("pointermove", (e) => {
    if (e.pointerType !== "touch") wake();
    const l = $("#laser"); l.style.left = `${e.clientX}px`; l.style.top = `${e.clientY}px`;
    const m = e.target.closest?.("[data-tip]"); if (m) showTip(m, e.clientX, e.clientY); else hideTip();
  });
  let down;
  document.addEventListener("pointerdown", (e) => { down = { x: e.clientX, y: e.clientY }; });
  $("#stage").addEventListener("click", (e) => {
    if (root.classList.contains("over")) { const i = frames.indexOf(e.target.closest(".frame")); if (i >= 0) { overview(); go(i); } return; }
    if (e.target.closest("button,a,[data-tip],.data") || String(getSelection())) return;
    const x = e.clientX / innerWidth;
    if (e.pointerType === "touch" && x > 0.3 && x < 0.7) { wake(); return; }
    if (x < 0.2) prev(); else next();
  });
  document.addEventListener("touchend", (e) => {
    const t = e.changedTouches[0]; if (!down || root.classList.contains("over")) return;
    const dx = t.clientX - down.x, dy = t.clientY - down.y;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) { if (dx < 0) next(); else prev(); }
  });
  $("#black").onclick = () => toggle("black");
  $$(".dialog").forEach((d) => { d.onclick = (e) => { if (e.target === d) d.classList.remove("open"); }; });
  const actions = { prev, next, over: overview, index, full, present, laser: () => toggle("laser"), black: () => toggle("black"), print: () => window.print(), help: () => dialog("#help"), all: () => { all = !all; go(at, all); toast(all ? "Se muestra todo el contenido de una vez." : "El contenido aparece por pasos."); } };
  $("#tools").addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) { actions[b.dataset.do](); if (e.detail) b.blur(); } });
  const KEYS = { ArrowRight: next, ArrowDown: next, PageDown: next, ArrowLeft: prev, ArrowUp: prev, PageUp: prev, Backspace: prev, Home: () => go(0), End: () => go(last), f: full, F5: full, o: overview, i: index, b: actions.black, ".": actions.black, l: actions.laser, n: present, s: present, p: actions.print, a: actions.all, h: actions.help, "?": actions.help };
  function keys(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const el = e.target, k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (k === "Escape") { if (root.classList.contains("over")) overview(); else if ($(".dialog.open")) $$(".dialog").forEach((d) => d.classList.remove("open")); else if (root.classList.contains("black")) actions.black(); else if (root.classList.contains("laser")) actions.laser(); return; }
    if ($(".dialog.open") && !["i", "h", "?"].includes(k)) return;
    if (el.matches?.(".tab") && ["ArrowRight", "ArrowLeft"].includes(k)) { const t = $$(".tab", el.parentElement); e.preventDefault(); tab(t[(t.indexOf(el) + (k === "ArrowRight" ? 1 : t.length - 1)) % t.length]); return; }
    if ((k === " " || k === "Enter") && el.closest?.("button")) return;
    if (/^\d$/.test(k)) { digits = (digits + k).slice(-3); toast(`Ir a la diapositiva ${digits}: pulsa Enter`); clearTimeout(keys.timer); keys.timer = setTimeout(() => (digits = ""), 2600); return; }
    if (k === "Enter" && digits) { const n = Number(digits); digits = ""; $("#toast").classList.remove("show"); if (root.classList.contains("over")) overview(); go(n - 1); return; }
    if (k === "Enter" && root.classList.contains("over")) { overview(); return; }
    const run = k === " " ? (e.shiftKey ? prev : next) : k === "Enter" ? next : KEYS[k];
    if (run) { e.preventDefault(); run(); if (root.classList.contains("over")) frames[at].scrollIntoView({ block: "nearest" }); }
  }
  document.addEventListener("keydown", keys);
  addEventListener("resize", size);
  // Dentro de otra página, el marco puede cargar antes de tener tamaño.
  new ResizeObserver(size).observe(document.documentElement);
  addEventListener("beforeunload", () => speaker?.close());
  addEventListener("hashchange", () => { const n = parseInt(location.hash.slice(1), 10); if (n && n - 1 !== at) go(n - 1); });
  size(); go((parseInt(location.hash.slice(1), 10) || 1) - 1); wake();
  document.fonts.ready.then(() => { fit(); root.dataset.ready = "1"; });
})();
