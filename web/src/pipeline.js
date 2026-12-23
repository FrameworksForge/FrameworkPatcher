// Platform-agnostic pipeline: JAR -> patch -> dex -> module zip.
import { unzipSync, zipSync, strToU8 } from "fflate";

const dexOrder = (a, b) => {
  const n = (s) => Number(s.match(/(\d+)/)?.[1] || 1);
  return n(a) - n(b);
};

export function listDexEntries(files) {
  return Object.keys(files)
    .filter((n) => /^classes\d*\.dex$/.test(n))
    .sort(dexOrder);
}

/** Patch every dex inside a JAR and return the rebuilt JAR bytes. */
export function patchJar({ jarBytes, jarName, features, engine, patcher, log = () => {} }) {
  const files = unzipSync(jarBytes);
  const outFiles = { ...files };
  const dexes = listDexEntries(files);
  if (!dexes.length) throw new Error(`${jarName}: no classes*.dex inside`);
  // A class lives in exactly one dex, so merge results across all of them
  // and only report a target as missing if no dex had it.
  const best = new Map();
  const targetPaths = patcher.targets();
  const targetDescriptors = new Set(targetPaths.map((p) => `L${p.replace(/\.smali$/, "")};`));
  for (const name of dexes) {
    // Cheap check first: if this dex contains none of the classes we patch,
    // keep the original bytes. That avoids disassembling/assembling a whole
    // dex (hundreds of MB of WASM heap) for nothing.
    const present = new Set(engine.classes(files[name]).filter((d) => targetDescriptors.has(d)));
    if (present.size === 0) {
      log(`${jarName}/${name}: no patch targets, keeping as-is`);
      continue;
    }
    log(`${jarName}/${name}: disassembling`);
    const sources = engine.disassemble(files[name]);
    // only send the target classes through Python, not thousands of others
    const selected = [];
    sources.forEach((src, i) => {
      const m = src.match(/^\.class[^\n]* (L[^;\n]+;)/m);
      if (m && present.has(m[1])) selected.push({ i, src });
    });
    log(`${jarName}/${name}: ${sources.length} classes, patching ${selected.length}`);
    const { sources: patched, results } = patcher.apply(selected.map((x) => x.src), features);
    patched.forEach((src, k) => {
      sources[selected[k].i] = src;
    });
    for (const [path, fn, status] of results) {
      const key = `${path}|${fn}`;
      const cur = best.get(key);
      if (!cur || status < cur.status) best.set(key, { path, fn, status });
    }
    log(`${jarName}/${name}: assembling`);
    // system JAR dex entries are normally stored uncompressed; keep that property
    outFiles[name] = [engine.assemble(sources), { level: 0 }];
  }
  const names = { 0: "ok", 3: "pattern not found" };
  for (const { path, fn, status } of best.values()) {
    // status 4 = the class isn't in this JAR at all, which is normal for cross-JAR patch tables
    if (status === 4) continue;
    const line = `${path}: ${fn} -> ${names[status] ?? status}`;
    log(status === 0 ? `  ${line}` : `  warn: ${line}`);
  }
  return zipSync(outFiles, { level: 6 });
}

/** Build a flashable module ZIP from patched JARs and the module template. */
export function buildModule({ patchedJars, templateFiles, meta }) {
  const files = {};
  for (const [path, content] of Object.entries(templateFiles)) {
    files[path] = typeof content === "string" ? strToU8(content) : content;
  }
  if (files["module.prop"]) {
    let prop = new TextDecoder().decode(files["module.prop"]);
    prop = prop
      .replace(/^version=.*$/m, `version=${meta.version}`)
      .replace(/^versionCode=.*$/m, `versionCode=${meta.version}`)
      .replace(/^description=.*$/m, `description=Framework patcher compatible with Magisk, KernelSU (KSU), and SUFS. Patched locally in the browser${meta.device ? ` for ${meta.device}` : ""}`);
    files["module.prop"] = strToU8(prop);
  }
  for (const [name, bytes] of Object.entries(patchedJars)) {
    files[`system/framework/${name}`] = bytes;
  }
  return zipSync(files, { level: 6 });
}
