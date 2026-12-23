import { buildModule } from "./pipeline.js";

const BASE = import.meta.env.BASE_URL;
const logEl = document.getElementById("log");
const runBtn = document.getElementById("run");
const cancelBtn = document.getElementById("cancel");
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

// ---------------------------------------------------------------- worker glue
// All heavy work (WASM assembly + Pyodide) runs in a worker so the UI never freezes.
let worker;
let readyResolve;
let readyReject;
let jobResolve = null;

function spawnWorker() {
  worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
  const ready = new Promise((resolve, reject) => {
    readyResolve = resolve;
    readyReject = reject;
  });
  worker.onmessage = ({ data: m }) => {
    if (m.type === "ready") return readyResolve();
    if (m.type === "init-error") return readyReject(new Error(m.message));
    if (m.type === "log") return log(m.text);
    if (m.type === "result") {
      const done = jobResolve;
      jobResolve = null;
      return done?.({ ok: true, name: m.name, bytes: new Uint8Array(m.bytes) });
    }
    if (m.type === "error") {
      const done = jobResolve;
      jobResolve = null;
      return done?.({ ok: false, error: new Error(m.message) });
    }
  };
  worker.onerror = (e) => log(`worker error: ${e.message || e}`);
  worker.postMessage({ type: "init", base: BASE });
  return ready;
}

function patchInWorker(jarName, bytes, features) {
  return new Promise((resolve) => {
    jobResolve = resolve;
    worker.postMessage({ type: "patch", jarName, bytes, features }, [bytes.buffer]);
  });
}

function cancel() {
  if (!jobResolve) return;
  worker.terminate();
  const done = jobResolve;
  jobResolve = null;
  done({ ok: false, error: new Error("cancelled") });
  log("cancelled - restarting engine");
  spawnWorker()
    .then(() => log("ready"))
    .catch((err) => log(`init failed: ${err.message}`));
}

// ---------------------------------------------------------------- app logic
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

async function loadTemplate() {
  const files = {};
  await Promise.all(
    TEMPLATE_FILES.map(async (p) => {
      const res = await fetch(`${BASE}module-template/${p}`);
      if (!res.ok) throw new Error(`template missing: ${p}`);
      files[p] = new Uint8Array(await res.arrayBuffer());
    }),
  );
  return files;
}

async function run() {
  runBtn.disabled = true;
  cancelBtn.hidden = false;
  downloadEl.style.display = "none";
  try {
    await ready;
    const features = [];
    if (document.getElementById("feat-signature").checked) features.push("disable_signature_verification");

    const templateFiles = await loadTemplate();
    const patchedJars = {};
    for (const name of JARS) {
      const jar = await readJar(name);
      if (!jar) continue;
      log(`--- ${name} (${(jar.bytes.length / 1048576).toFixed(1)} MB) ---`);
      const started = performance.now();
      const res = await patchInWorker(name, jar.bytes, features);
      if (!res.ok) throw res.error;
      patchedJars[name] = res.bytes;
      log(`${name}: done in ${((performance.now() - started) / 1000).toFixed(1)}s`);
    }
    if (!Object.keys(patchedJars).length) throw new Error("select at least one JAR");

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
    cancelBtn.hidden = true;
  }
}

runBtn.addEventListener("click", run);
cancelBtn.addEventListener("click", cancel);

log("loading WASM engine + Pyodide...");
const ready = spawnWorker();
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
