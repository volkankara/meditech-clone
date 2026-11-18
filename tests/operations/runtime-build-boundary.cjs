// Test-only instrumentation: fail if production loads a vulnerable build-time glob chain.
// This does not patch dependencies or suppress npm audit findings.
// Node preloads this CommonJS fixture before ESM startup so the guard is installed first.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const Module = require("node:module");
const load = Module._load;
const blocked = new Set(["braces", "picomatch", "micromatch", "fast-glob", "vite-plugin-commonjs", "vite-plugin-dynamic-import", "@next/eslint-plugin-next"]);
Module._load = function (specifier, ...args) {
  if (typeof specifier === "string") {
    const normalized = specifier.replaceAll("\\", "/");
    if ([...blocked].some((name) => normalized === name || normalized.startsWith(`${name}/`) || normalized.includes(`/node_modules/${name}/`))) {
      throw new Error(`Production runtime crossed build-only dependency boundary: ${specifier}`);
    }
  }
  return load.call(this, specifier, ...args);
};
