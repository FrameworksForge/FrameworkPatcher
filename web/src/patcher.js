// Loads patches.py into Pyodide and exposes the patch function.

export async function loadPatcher(loadPyodide, patchesPy, indexURL) {
  const py = await loadPyodide(indexURL ? { indexURL } : undefined);
  py.runPython(patchesPy);
  return {
    targets() {
      return JSON.parse(py.runPython("import json as _json; _json.dumps(targets())"));
    },
    apply(sources, features) {
      py.globals.set("_sources", sources);
      py.globals.set("_features", features);
      // JSON keeps the return value a plain JS object (nested PyProxies otherwise leak through)
      const json = py.runPython(
        "import json as _json; _json.dumps(apply(_sources, _features))",
      );
      py.globals.delete("_sources");
      py.globals.delete("_features");
      return JSON.parse(json);
    },
    destroy() {
      py.destroy?.();
    },
  };
}
