// Copies runtime assets that are not committed to the repo.
// Runs automatically on `npm install` (postinstall) and is idempotent.
import { cp, mkdir, access, readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const web = fileURLToPath(new URL("..", import.meta.url));
const pyodideSrc = join(web, "node_modules/pyodide");
const pyodideDest = join(web, "public/pyodide");
const PYODIDE_FILES = [
  "pyodide.mjs",
  "pyodide.asm.mjs",
  "pyodide.asm.wasm",
  "python_stdlib.zip",
  "pyodide-lock.json",
];

const exists = (p) => access(p).then(() => true, () => false);

let copied = 0;
if (await exists(pyodideSrc)) {
  await mkdir(pyodideDest, { recursive: true });
  for (const file of PYODIDE_FILES) {
    if (await exists(join(pyodideSrc, file))) {
      await cp(join(pyodideSrc, file), join(pyodideDest, file));
      copied++;
    }
  }
  console.log(`[setup] copied ${copied} Pyodide runtime files to public/pyodide`);
} else {
  console.warn("[setup] node_modules/pyodide not found - run npm install first");
}

const template = join(web, "public/module-template");
const entries = (await exists(template)) ? await readdir(template) : [];
if (entries.length === 0) {
  console.warn(
    "[setup] public/module-template is empty; copy templates/framework-patcher-module into it",
  );
}
