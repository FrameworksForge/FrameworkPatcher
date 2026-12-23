# FrameworkPatcher - local mode (web)

Client-side patcher: JARs never leave the browser. Built on
`fp-engine` (pulse-dex compiled to WASM) + Pyodide (the patch scripts) + fflate (zip).

> Beta. The WASM dex engine does not preserve hiddenapi flags yet, so output is for test builds only.

## Setup

```sh
npm install
# runtime assets
cp node_modules/pyodide/{pyodide.asm.wasm,pyodide.asm.mjs,python_stdlib.zip,pyodide-lock.json,pyodide.mjs} public/pyodide/
cp -r ../templates/framework-patcher-module/. public/module-template/
# build the dex engine
cd engine && cargo build --release --target wasm32-unknown-unknown && cp target/wasm32-unknown-unknown/release/fp_engine.wasm ../public/
```

## Run

```sh
npm run dev     # browser UI on :5173
npm run e2e     # headless end-to-end test (same modules as the UI)
```

`e2e/run.mjs` patches a real framework.jar, rebuilds it, verifies the patches survived
assembly, and writes a module ZIP to `/tmp/opencode/wasmtest` (override with `E2E_OUT`).
Set `E2E_JAR` to test another JAR.
