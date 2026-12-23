// End-to-end test of the local pipeline, using the same modules as the browser app.
import { readFile, readdir, writeFile, mkdir } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { loadPyodide } from "pyodide";
import { unzipSync } from "fflate";
import { loadEngine } from "../src/engine.js";
import { loadPatcher } from "../src/patcher.js";
import { patchJar, buildModule, listDexEntries } from "../src/pipeline.js";

const root = fileURLToPath(new URL("..", import.meta.url));
const outDir = process.env.E2E_OUT || "/tmp/opencode/wasmtest";
const jarPath = process.env.E2E_JAR || join(root, "public/testdata-framework.jar");

async function walk(dir) {
  const out = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name.startsWith(".git")) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(full)));
    else out.push(relative(join(root, "public/module-template"), full));
  }
  return out;
}

const t0 = performance.now();
const engine = await loadEngine(await readFile(join(root, "public/fp_engine.wasm")));
const patcher = await loadPatcher(loadPyodide, await readFile(join(root, "public/patches.py"), "utf8"));
console.log(`engine + pyodide ready in ${((performance.now() - t0) / 1000).toFixed(1)}s`);

const templateFiles = {};
for (const rel of await walk(join(root, "public/module-template"))) {
  templateFiles[rel] = new Uint8Array(await readFile(join(root, "public/module-template", rel)));
}

const jar = new Uint8Array(await readFile(jarPath));
const patchLog = [];
const t1 = performance.now();
const patchedJar = patchJar({
  jarBytes: jar,
  jarName: "framework.jar",
  features: ["disable_signature_verification"],
  engine,
  patcher,
  log: (m) => {
    patchLog.push(m);
    console.log(m);
  },
});
const patchSeconds = (performance.now() - t1) / 1000;

const moduleZip = buildModule({
  patchedJars: { "framework.jar": patchedJar },
  templateFiles,
  meta: { device: "e2e-device", version: "e2e" },
});

await mkdir(outDir, { recursive: true });
await writeFile(join(outDir, "e2e-patched-framework.jar"), patchedJar);
await writeFile(join(outDir, "e2e-module.zip"), moduleZip);

const failures = patchLog.filter((l) => l.includes("not found") || l.startsWith("warn"));
console.log("----------------------------------------");
console.log(`patched JAR: ${(patchedJar.length / 1048576).toFixed(1)} MB in ${patchSeconds.toFixed(1)}s`);
console.log(`module ZIP:  ${(moduleZip.length / 1048576).toFixed(1)} MB -> ${join(outDir, "e2e-module.zip")}`);
console.log(`patch warnings: ${failures.length}`);
if (failures.length) {
  failures.forEach((f) => console.log("  " + f));
  process.exitCode = 1;
}

// ---------------------------------------------------------------- verification
// Re-disassemble the *assembled* dex and check the patches survived the roundtrip.
const rebuilt = unzipSync(patchedJar);
const byClass = new Map();
for (const name of listDexEntries(rebuilt)) {
  for (const src of engine.disassemble(rebuilt[name])) {
    const m = src.match(/^\.class[^\n]* L([^;\n]+);/m);
    if (m) byClass.set(`${m[1]}.smali`, src);
  }
}
const failures2 = [];
const check = (cond, msg) => {
  console.log(`${cond ? "PASS" : "FAIL"}: ${msg}`);
  if (!cond) failures2.push(msg);
};

const verifier = byClass.get("android/util/apk/ApkSignatureVerifier.smali") || "";
const vLines = verifier.split("\n");
check(
  vLines.some((l, i) => l.includes("invoke") && l.includes("ApkSignatureVerifier;->verifyV1Signature") && /const p3, (?:0x)?0\b/.test(vLines[i - 1] || "")),
  "ApkSignatureVerifier verifyV1Signature patch survived assembly",
);
check(
  /\.method[^\n]*getMinimumSignatureSchemeVersionForTargetSdk[^\n]*\n(?:[^\n]*\n){0,3}?\s+const\/4 v0, (?:0x)?0\b\n\s+return v0/.test(verifier),
  "ApkSignatureVerifier getMinimumSignatureSchemeVersionForTargetSdk stubbed",
);
const signing = byClass.get("android/content/pm/SigningDetails.smali") || "";
const stubs = signing.match(/\.(?:registers|locals) \d+\n\s+const\/4 v0, (?:0x)?1\n\s+return v0/g)?.length || 0;
check(stubs >= 3, `SigningDetails has ${stubs} forced-return stubs (expected >= 3)`);
const pkgParser = byClass.get("android/content/pm/PackageParser.smali") || "";
check(/const\/4 v1, (?:0x)?1\b/.test(pkgParser), "PackageParser unsafeGetCerts patch survived assembly");

const moduleFiles = Object.keys(unzipSync(moduleZip));
check(moduleFiles.includes("module.prop"), "module ZIP contains module.prop");
check(moduleFiles.includes("system/framework/framework.jar"), "module ZIP contains system/framework/framework.jar");
check(moduleFiles.includes("META-INF/com/google/android/update-binary"), "module ZIP contains update-binary");

if (failures2.length) process.exitCode = 1;
console.log(failures2.length ? `verification FAILED (${failures2.length})` : "verification PASSED");
