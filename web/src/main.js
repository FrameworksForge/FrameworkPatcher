import { loadPyodide } from "pyodide";
import { loadEngine } from "./engine.js";
import { loadPatcher } from "./patcher.js";
import { patchJar, buildModule } from "./pipeline.js";

const BASE = import.meta.env.BASE_URL;
const logEl = document.getElementById("log");
const runBtn = document.getElementById("run");
const downloadEl = document.getElementById("download");
const log = (msg) => {
  logEl.textContent += `${msg}\n`;
  logEl.scrollTop = logEl.scrollHeight;
};

const JARS = ["framework.jar", "services.jar", "miui-services.jar", "miui-framework.jar"];
const TEMPLATE_FILES = [
  "META-INF/com/google/android/update-binary",
  "META-INF/com/google/android/updater-script",
  "common/functions.sh",
  "customize.sh",
  "module.prop",
  "service.sh",
  "system.prop",
  "uninstall.sh",
];

let ready;

async function init() {
  const [wasm, patchesPy] = await Promise.all([
    fetch(`${BASE}fp_engine.wasm`).then((r) => r.arrayBuffer()),
    fetch(`${BASE}patches.py`).then((r) => r.text()),
  ]);
  const engine = await loadEngine(wasm);
  const patcher = await loadPatcher(loadPyodide, patchesPy, `${BASE}pyodide/`);
  const templateFiles = {};
  await Promise.all(
    TEMPLATE_FILES.map(async (p) => {
      const res = await fetch(`${BASE}module-template/${p}`);
      if (!res.ok) throw new Error(`template missing: ${p}`);
      templateFiles[p] = new Uint8Array(await res.arrayBuffer());
    }),
  );
  return { engine, patcher, templateFiles };
}

async function readJar(name) {
  const key = name.replace(/\.jar$/, "").replace(/_/g, "-");
  const file = document.getElementById(`file-${key}`)?.files?.[0];
  if (file) return { name, bytes: new Uint8Array(await file.arrayBuffer()) };
  const url = document.getElementById(`url-${key}`)?.value.trim();
  if (url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`${name}: fetch ${url} -> HTTP ${res.status}`);
    return { name, bytes: new Uint8Array(await res.arrayBuffer()) };
  }
  return null;
}

async function run() {
  runBtn.disabled = true;
  logEl.textContent = "";
  downloadEl.style.display = "none";
  try {
    const { engine, patcher, templateFiles } = await ready;
    const features = [];
    if (document.getElementById("feat-signature").checked) features.push("disable_signature_verification");

    const patchedJars = {};
    let any = false;
    for (const name of JARS) {
      const jar = await readJar(name);
      if (!jar) continue;
      any = true;
      log(`--- ${name} (${(jar.bytes.length / 1048576).toFixed(1)} MB) ---`);
      const started = performance.now();
      patchedJars[name] = patchJar({ jarBytes: jar.bytes, jarName: name, features, engine, patcher, log });
      log(`${name}: done in ${((performance.now() - started) / 1000).toFixed(1)}s`);
    }
    if (!any) throw new Error("select at least one JAR");
    if (!patchedJars["framework.jar"]) log("warn: framework.jar not provided - signature patches will be skipped");

    log("packaging module ZIP");
    const device = document.getElementById("meta-device").value.trim();
    const version = document.getElementById("meta-version").value.trim() || "local-dev";
    const zip = buildModule({ patchedJars, templateFiles, meta: { device, version } });

    const blob = new Blob([zip], { type: "application/zip" });
    downloadEl.href = URL.createObjectURL(blob);
    downloadEl.download = `Framework-Patcher-${device || "local"}-${version}.zip`;
    downloadEl.style.display = "inline-block";
    downloadEl.textContent = `Download ${downloadEl.download} (${(zip.length / 1048576).toFixed(1)} MB)`;
    log("done");
  } catch (err) {
    log(`ERROR: ${err.message || err}`);
    console.error(err);
  } finally {
    runBtn.disabled = false;
  }
}

runBtn.addEventListener("click", run);
log("loading WASM engine + Pyodide...");
ready = init();
ready.then(() => log("ready")).catch((err) => log(`init failed: ${err.message || err}`));

// ---------------------------------------------------------------- PWA install
const installBtn = document.getElementById("install");
const isStandalone = () =>
  window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
let deferredPrompt = null;

window.addEventListener("beforeinstallprompt", (event) => {
  event.preventDefault();
  deferredPrompt = event;
  if (!isStandalone()) installBtn.hidden = false;
});

installBtn.addEventListener("click", async () => {
  if (!deferredPrompt) {
    log(
      "To install: use your browser menu -> 'Install app' (Chrome/Edge), or Share -> 'Add to Home Screen' (Safari).",
    );
    return;
  }
  deferredPrompt.prompt();
  const { outcome } = await deferredPrompt.userChoice;
  log(`install prompt: ${outcome}`);
  deferredPrompt = null;
  installBtn.hidden = true;
});

window.addEventListener("appinstalled", () => {
  installBtn.hidden = true;
  log("app installed - it now works offline from your home screen");
});

if (isStandalone()) installBtn.hidden = true;
else installBtn.hidden = false;

if ("serviceWorker" in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register(`${BASE}sw.js`).catch((err) => console.warn("service worker:", err));
}
