import { defineConfig } from "vite";

export default defineConfig({
  // the worker imports Pyodide, which needs code splitting -> ES modules, not IIFE
  worker: { format: "es" },
});
