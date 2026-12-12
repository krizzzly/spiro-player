// <spiro-scene>: eine Spiro-Szene in einer Webseite abspielen (WebAssembly und WebGPU). Diese Datei ist nur das Gerüst
// (Element, Laden mit Spinner, Fehlermeldung) und kann zentral liegen; jede Szene ist ein eigener Export.
//
//   <script type="module" src="https://…/spiro-scene.js"></script>
//   <spiro-scene src="szenen/detroit/"></spiro-scene>
//
// `src` ist der Ordner einer exportierten Szene (tools/web-export.sh: scene.js und scene_bg.wasm, die Szene darin
// eingebacken, nur mit dem, was sie braucht). Zum Entwickeln geht auch eine Szene als JSON (`src="szene.json"`), dann
// spielt sie der volle Abspieler aus pkg/ neben dieser Datei (tools/web-build.sh).
// Ohne Höhe hat das Element das Format der Szene (quadratisch, bis sie geladen ist). Bis die Szene wirklich bereit ist
// (geladen, übersetzt, die ersten Bilder auf der Grafikkarte gerechnet), zeigt das Element einen Spinner; dann blendet
// sie ein.

/// Längstens so lange auf «bereit» warten, dann trotzdem zeigen (ms)
const READY_TIMEOUT = 30000;

// Jeder Abspieler (Export bzw. der volle) wird auf einer Seite nur einmal geladen; wer wartet, bekommt den Fortschritt
const players = new Map();

/// Abspieler laden: `js` = seine JavaScript-Anbindung, `wasm` = seine WebAssembly-Datei; gibt das Modul zurück
function load(js, wasm, progress) {
  const key = js.href;
  let p = players.get(key);
  if (!p) {
    const listeners = new Set();
    p = { listeners, done: fetchPlayer(js, wasm, listeners) };
    players.set(key, p);
  }
  p.listeners.add(progress);
  return p.done.finally(() => p.listeners.delete(progress));
}

async function fetchPlayer(js, wasm, listeners) {
  const mod = await import(js.href);
  {
    const res = await fetch(wasm);
    if (!res.ok) throw new Error(`${wasm}: ${res.status}`);
    const total = Number(res.headers.get("content-length")) || 0;
    const reader = res.body.getReader();
    const parts = [];
    let got = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      parts.push(value);
      got += value.length;
      if (total) listeners.forEach((f) => f(got / total));
    }
    listeners.forEach((f) => f(1));
    const bytes = new Uint8Array(got);
    let at = 0;
    for (const p of parts) {
      bytes.set(p, at);
      at += p.length;
    }
    await mod.default({ module_or_path: bytes });
  }
  return mod;
}

const STYLE = `
  .spiro-wait { position: absolute; inset: 0; display: grid; place-items: center; align-content: center; gap: 12px;
    color: #9a9a9a; font: 13px/1.4 system-ui, sans-serif; background: #0b0b0d; transition: opacity .5s; pointer-events: none }
  .spiro-wait i { width: 28px; height: 28px; border-radius: 50%; border: 2px solid #333; border-top-color: #bbb;
    animation: spiro-turn .9s linear infinite }
  @keyframes spiro-turn { to { transform: rotate(1turn) } }
  spiro-scene canvas { opacity: 0; transition: opacity .6s }
  spiro-scene.spiro-ready canvas { opacity: 1 }
`;

class SpiroSceneElement extends HTMLElement {
  connectedCallback() {
    if (this.canvas) return;
    if (!document.getElementById("spiro-scene-style")) {
      const style = document.createElement("style");
      style.id = "spiro-scene-style";
      style.textContent = STYLE;
      document.head.append(style);
    }
    if (!this.style.display) this.style.display = "block";
    this.autoRatio = !this.style.height && !this.style.aspectRatio;
    if (this.autoRatio) this.style.aspectRatio = "1";
    this.style.position ||= "relative";
    this.style.background ||= "#0b0b0d";
    const canvas = document.createElement("canvas");
    Object.assign(canvas.style, { position: "absolute", inset: "0", width: "100%", height: "100%", display: "block" });
    const wait = document.createElement("div");
    wait.className = "spiro-wait";
    wait.innerHTML = "<i></i><span>Lädt …</span>";
    this.append(canvas, wait);
    this.canvas = canvas;
    this.wait = wait;
    this.start().catch((e) => this.fail(e));
  }

  say(text) {
    const span = this.wait?.querySelector("span");
    if (span) span.textContent = text;
  }

  async start() {
    const progress = (p) => this.say(p < 1 ? `Lädt … ${Math.round(p * 100)} %` : "Bereitet vor …");
    const src = new URL(this.getAttribute("src") || "./", document.baseURI);
    const dev = src.pathname.endsWith(".json");
    // Export: scene.js und scene_bg.wasm im Ordner der Szene; Entwicklung: der volle Abspieler neben dieser Datei
    const [js, wasm] = dev
      ? [new URL("./pkg/spiro_web.js", import.meta.url), new URL("./pkg/spiro_web_bg.wasm", import.meta.url)]
      : [new URL("scene.js", src.href.endsWith("/") ? src : src.href + "/"), new URL("scene_bg.wasm", src.href.endsWith("/") ? src : src.href + "/")];
    const mod = await load(js, wasm, progress);
    this.say("Bereitet vor …");
    const json = dev ? await (await fetch(src)).text() : undefined;
    if (!this.canvas) return;
    const ratio = mod.scene_ratio(json);
    if (this.autoRatio && ratio > 0) this.style.aspectRatio = String(ratio);
    this.scene = new mod.SpiroScene();
    await this.scene.start(this.canvas, json);
    // Erst zeigen, wenn die Grafikkarte die ersten Bilder fertig hat
    const since = performance.now();
    while (this.scene && !this.scene.ready() && performance.now() - since < READY_TIMEOUT) {
      await new Promise((r) => requestAnimationFrame(r));
    }
    this.show();
  }

  show() {
    this.classList.add("spiro-ready");
    const wait = this.wait;
    if (!wait) return;
    wait.style.opacity = "0";
    setTimeout(() => wait.remove(), 600);
    this.wait = null;
  }

  fail(e) {
    console.error("Spiro:", e);
    this.wait?.querySelector("i")?.remove();
    this.say(
      navigator.gpu
        ? "Spiro konnte die Szene nicht abspielen."
        : "Diese Szene braucht WebGPU (aktuelles Chrome, Edge, Safari oder Firefox) und eine sichere Verbindung (https).",
    );
    if (this.wait) Object.assign(this.wait.style, { padding: "16px", textAlign: "center" });
  }

  disconnectedCallback() {
    this.scene?.stop();
    this.scene = null;
    this.canvas?.remove();
    this.canvas = null;
    this.wait?.remove();
    this.wait = null;
  }
}

customElements.define("spiro-scene", SpiroSceneElement);
