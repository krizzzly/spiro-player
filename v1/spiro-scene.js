// <spiro-scene>: eine Spiro-Szene in einer Webseite abspielen (WebAssembly und WebGPU). Diese Datei ist nur das Gerüst
// (Element, Laden mit Spinner, Ton, Fehlermeldung) und kann zentral liegen; jede Szene ist ein eigener Export.
//
//   <script type="module" src="https://…/spiro-scene.js"></script>
//   <spiro-scene src="szenen/detroit/"></spiro-scene>
//
// `src` ist der Ordner einer exportierten Szene (tools/web-export.sh: scene.js und scene_bg.wasm, die Szene darin
// eingebacken, nur mit dem, was sie braucht). `version` (Hash der WebAssembly-Datei, schreibt der Export) kommt an beide
// Adressen: Eine neue Fassung hat so neue Adressen und wird nicht aus dem Zwischenspeicher genommen (GitHub Pages
// speichert 10 Minuten), und JavaScript und WebAssembly passen immer zusammen. Zum Entwickeln geht auch eine Szene als JSON (`src="szene.json"`), dann
// spielt sie der volle Abspieler aus pkg/ neben dieser Datei (tools/web-build.sh), ohne Musik.
// Ohne Höhe hat das Element das Format der Szene (quadratisch, bis sie geladen ist). Bis die Szene wirklich bereit ist
// (geladen, übersetzt, die ersten Bilder auf der Grafikkarte gerechnet), zeigt das Element einen Spinner; dann blendet
// sie ein. Hat sie Musik, erscheint ein Knopf «Ton an»: Browser spielen Ton erst nach einem Klick. Die Engine rechnet
// dann in einem AudioWorklet (dieselbe WebAssembly-Datei, eigene Instanz) und meldet den Takt an die Bilder.

/// Längstens so lange auf «bereit» warten, dann trotzdem zeigen (ms)
const READY_TIMEOUT = 30000;
/// Abtastrate des Tons (die Engine rechnet damit; der Browser rechnet bei Bedarf um)
const SAMPLE_RATE = 48000;

// Jeder Abspieler (Export bzw. der volle) wird auf einer Seite nur einmal geladen und übersetzt; wer wartet, bekommt den
// Fortschritt. Ergebnis: { mod: JavaScript-Anbindung, module: übersetzte WebAssembly (fürs AudioWorklet), js: Adresse }
const players = new Map();

function load(js, wasm, progress) {
  let p = players.get(js.href);
  if (!p) {
    const listeners = new Set();
    p = { listeners, done: fetchPlayer(js, wasm, listeners) };
    players.set(js.href, p);
  }
  p.listeners.add(progress);
  return p.done.finally(() => p.listeners.delete(progress));
}

async function fetchPlayer(js, wasm, listeners) {
  const mod = await import(js.href);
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
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  const module = await WebAssembly.compile(bytes);
  await mod.default({ module_or_path: module });
  return { mod, module, js };
}

// Im AudioWorklet fehlen TextDecoder und TextEncoder, die die JavaScript-Anbindung braucht: kleiner Ersatz (UTF-8)
const POLYFILL = `
if (!globalThis.TextDecoder) globalThis.TextDecoder = class {
  decode(b) {
    if (!b) return "";
    const a = b instanceof Uint8Array ? b : new Uint8Array(b.buffer ?? b, b.byteOffset ?? 0, b.byteLength);
    let s = "", i = 0;
    while (i < a.length) {
      const c = a[i++];
      if (c < 128) s += String.fromCharCode(c);
      else if (c < 224) s += String.fromCharCode(((c & 31) << 6) | (a[i++] & 63));
      else if (c < 240) s += String.fromCharCode(((c & 15) << 12) | ((a[i++] & 63) << 6) | (a[i++] & 63));
      else {
        const p = (((c & 7) << 18) | ((a[i++] & 63) << 12) | ((a[i++] & 63) << 6) | (a[i++] & 63)) - 0x10000;
        s += String.fromCharCode(0xd800 + (p >> 10), 0xdc00 + (p & 1023));
      }
    }
    return s;
  }
};
if (!globalThis.TextEncoder) globalThis.TextEncoder = class {
  encode(s = "") {
    const o = [];
    for (const ch of s) {
      const c = ch.codePointAt(0);
      if (c < 128) o.push(c);
      else if (c < 2048) o.push(192 | (c >> 6), 128 | (c & 63));
      else if (c < 65536) o.push(224 | (c >> 12), 128 | ((c >> 6) & 63), 128 | (c & 63));
      else o.push(240 | (c >> 18), 128 | ((c >> 12) & 63), 128 | ((c >> 6) & 63), 128 | (c & 63));
    }
    return new Uint8Array(o);
  }
  encodeInto(s, a) {
    const b = this.encode(s);
    a.set(b.subarray(0, a.length));
    return { read: s.length, written: Math.min(b.length, a.length) };
  }
};
`;

/// Das AudioWorklet: lädt die Anbindung der Szene, nimmt die übersetzte WebAssembly mit und rechnet je Block den Ton
function workletUrl(js) {
  const polyfill = URL.createObjectURL(new Blob([POLYFILL], { type: "text/javascript" }));
  const code = `
import ${JSON.stringify(polyfill)};
import * as glue from ${JSON.stringify(js.href)};
class SpiroAudioProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    glue.initSync({ module: options.processorOptions.module });
    this.audio = new glue.SpiroAudio(sampleRate);
    this.n = 0;
  }
  process(_inputs, outputs) {
    const out = outputs[0];
    const left = out[0], right = out[1] ?? out[0];
    this.audio.process(left, right);
    const r = this.audio.report();
    if (r) this.port.postMessage(++this.n % 3 ? { r } : { r, w: this.audio.wave() });
    return true;
  }
}
registerProcessor("spiro-audio", SpiroAudioProcessor);
`;
  return URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
}

const SPEAKER_OFF =
  '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H3v6h3l5 4z"/><path d="m22 9-6 6M16 9l6 6"/></svg>';
const SPEAKER_ON =
  '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5 6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/></svg>';

const STYLE = `
  .spiro-wait { position: absolute; inset: 0; display: grid; place-items: center; align-content: center; gap: 12px;
    color: #9a9a9a; font: 13px/1.4 system-ui, sans-serif; background: #0b0b0d; transition: opacity .5s; pointer-events: none }
  .spiro-wait i { width: 28px; height: 28px; border-radius: 50%; border: 2px solid #333; border-top-color: #bbb;
    animation: spiro-turn .9s linear infinite }
  @keyframes spiro-turn { to { transform: rotate(1turn) } }
  spiro-scene canvas { opacity: 0; transition: opacity .6s }
  spiro-scene.spiro-ready canvas { opacity: 1 }
  .spiro-sound { position: absolute; right: 10px; bottom: 10px; display: flex; align-items: center; gap: 6px;
    padding: 6px 10px; border: 0; border-radius: 16px; background: rgba(0,0,0,.55); color: #eee; cursor: pointer;
    font: 12px/1 system-ui, sans-serif; backdrop-filter: blur(6px); opacity: .85; transition: opacity .2s }
  .spiro-sound:hover { opacity: 1 }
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
    const dir = src.href.endsWith("/") ? src : new URL(src.href + "/");
    const [js, wasm] = dev
      ? [new URL("./pkg/spiro_web.js", import.meta.url), new URL("./pkg/spiro_web_bg.wasm", import.meta.url)]
      : [new URL("scene.js", dir), new URL("scene_bg.wasm", dir)];
    const version = this.getAttribute("version");
    if (version && !dev) {
      js.searchParams.set("v", version);
      wasm.searchParams.set("v", version);
    }
    this.player = await load(js, wasm, progress);
    const { mod } = this.player;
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
    if (this.scene && !dev && this.scene.has_music()) this.soundButton();
  }

  show() {
    this.classList.add("spiro-ready");
    const wait = this.wait;
    if (!wait) return;
    wait.style.opacity = "0";
    setTimeout(() => wait.remove(), 600);
    this.wait = null;
  }

  soundButton() {
    const b = document.createElement("button");
    b.className = "spiro-sound";
    b.type = "button";
    const paint = () => {
      b.innerHTML = this.audio ? `${SPEAKER_ON}<span>Ton aus</span>` : `${SPEAKER_OFF}<span>Ton an</span>`;
      b.title = this.audio ? "Ton ausschalten" : "Musik der Szene abspielen";
    };
    paint();
    b.addEventListener("click", async () => {
      b.disabled = true;
      try {
        if (this.audio) await this.stopSound();
        else await this.startSound();
      } catch (e) {
        console.error("Spiro: Ton", e);
        await this.stopSound();
      }
      b.disabled = false;
      paint();
    });
    this.append(b);
    this.button = b;
  }

  /// Ton an: eigener AudioContext, das Worklet mit der Engine der Szene, ihre Meldungen an die Bilder
  async startSound() {
    const ctx = new AudioContext({ sampleRate: SAMPLE_RATE, latencyHint: "interactive" });
    const url = workletUrl(this.player.js);
    await ctx.audioWorklet.addModule(url);
    const node = new AudioWorkletNode(ctx, "spiro-audio", {
      numberOfInputs: 0,
      outputChannelCount: [2],
      processorOptions: { module: this.player.module },
    });
    node.port.onmessage = (e) => {
      if (!this.scene) return;
      if (e.data.r) this.scene.music_report(e.data.r);
      if (e.data.w) this.scene.music_wave(e.data.w);
    };
    node.connect(ctx.destination);
    await ctx.resume();
    this.audio = { ctx, node };
    this.scene?.music_on(true, (ctx.outputLatency || 0) + (ctx.baseLatency || 0));
  }

  async stopSound() {
    const a = this.audio;
    this.audio = null;
    this.scene?.music_on(false, 0);
    if (a) {
      a.node.port.onmessage = null;
      await a.ctx.close();
    }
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
    this.stopSound();
    this.scene?.stop();
    this.scene = null;
    this.canvas?.remove();
    this.canvas = null;
    this.wait?.remove();
    this.wait = null;
    this.button?.remove();
    this.button = null;
  }
}

customElements.define("spiro-scene", SpiroSceneElement);

// Für Tests: das AudioWorklet einer geladenen Szene (etwa in einem OfflineAudioContext, ohne Ausgabe)
export { workletUrl };
