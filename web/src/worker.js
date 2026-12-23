// Runs the whole patch pipeline off the main thread so the UI stays responsive.
import { loadPyodide } from "pyodide";
import { loadEngine } from "./engine.js";
import { loadPatcher } from "./patcher.js";
import { patchJar } from "./pipeline.js";

let engine;
let patcher;

self.onmessage = async (event) => {
  const msg = event.data;
  if (msg.type === "init") {
    try {
      const base = msg.base;
      const [wasm, patchesPy] = await Promise.all([
        fetch(`${base}fp_engine.wasm`).then((r) => r.arrayBuffer()),
        fetch(`${base}patches.py`).then((r) => r.text()),
      ]);
      engine = await loadEngine(wasm);
      patcher = await loadPatcher(loadPyodide, patchesPy, `${base}pyodide/`);
      self.postMessage({ type: "ready" });
    } catch (err) {
      self.postMessage({ type: "init-error", message: String(err?.message || err) });
    }
    return;
  }

  if (msg.type === "patch") {
    try {
      const bytes = new Uint8Array(msg.bytes);
      const out = patchJar({
        jarBytes: bytes,
        jarName: msg.jarName,
        features: msg.features,
        engine,
        patcher,
        log: (text) => self.postMessage({ type: "log", text }),
      });
      self.postMessage({ type: "result", name: msg.jarName, bytes: out.buffer }, [out.buffer]);
    } catch (err) {
      self.postMessage({ type: "error", name: msg.jarName, message: String(err?.message || err) });
    }
  }
};
