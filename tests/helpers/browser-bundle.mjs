// A tiny CommonJS bundler for the browser tests: compiles the real client components of the core (TypeScript + JSX, with the TypeScript compiler the repository already has)
// and everything they import, adds React and ReactDOM as they ship (production build), and returns ONE script that defines `window.__require(name)`.
// It lets a test run the REAL component (its effects, its observers, its focus handling) in Chromium next to the real core CSS, without a Next build.
//
//   const script = await bundleForBrowser({ Tabs: "src/components/admin/Tabs.tsx" }, { stubs: { "next/navigation": "tests/helpers/stubs/next-navigation.cjs" } });
//   await page.addScriptTag({ content: script });  // then: const { Tabs } = window.__require("Tabs") ; window.__require("react-dom/client")
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const ROOT = path.resolve(import.meta.dirname, "../..");
const req = createRequire(import.meta.url);
const EXT = [".ts", ".tsx", ".js", ".mjs", ".cjs", ".json"];

function resolveFile(spec, from, stubs) {
  if (stubs[spec]) return path.resolve(ROOT, stubs[spec]);
  if (spec.startsWith("@/")) return resolveFile("./" + spec.slice(2), path.join(ROOT, "src", "x"), stubs);
  if (spec.startsWith(".") || path.isAbsolute(spec)) {
    const base = path.resolve(path.dirname(from), spec);
    for (const candidate of [base, ...EXT.map((e) => base + e), ...EXT.map((e) => path.join(base, "index" + e))]) {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
    }
    throw new Error(`browser-bundle: cannot resolve ${spec} from ${from}`);
  }
  return createRequire(from).resolve(spec);
}

export async function bundleForBrowser(entries, { stubs = {} } = {}) {
  const ts = req("typescript");
  const ids = new Map(); // absolute file -> id
  const defs = [];
  const visit = (file) => {
    if (ids.has(file)) return ids.get(file);
    const id = ids.size;
    ids.set(file, id);
    let code = fs.readFileSync(file, "utf8");
    if (/\.(tsx?|jsx)$/.test(file)) {
      code = ts.transpileModule(code, {
        fileName: file,
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true, isolatedModules: true, sourceMap: false },
      }).outputText;
    }
    const deps = {};
    const slot = { id, deps };
    defs.push({ ...slot, code });
    for (const m of code.matchAll(/\brequire\(\s*["']([^"']+)["']\s*\)/g)) {
      const spec = m[1];
      if (deps[spec] !== undefined) continue;
      if (/^(node:|util$|fs$|path$|os$|crypto$|stream$|events$|assert$|buffer$|async_hooks$)/.test(spec)) { deps[spec] = -1; continue; }
      deps[spec] = visit(resolveFile(spec, file, stubs));
    }
    return id;
  };
  const named = {};
  for (const [name, f] of Object.entries(entries)) named[name] = visit(path.resolve(ROOT, f));
  // The libraries a harness needs by name.
  for (const spec of ["react", "react-dom/client"]) named[spec] = visit(createRequire(path.join(ROOT, "x")).resolve(spec));
  const body = defs.map((d) => `${d.id}:[function(module,exports,require,process){${d.code}\n},${JSON.stringify(d.deps)}]`).join(",\n");
  return `(function(){var defs={${body}};var names=${JSON.stringify(named)};var cache={};var process={env:{NODE_ENV:"production"}};
function load(id){if(cache[id])return cache[id].exports;var def=defs[id];var module=cache[id]={exports:{}};
def[0].call(module.exports,module,module.exports,function(spec){var d=def[1][spec];if(d===-1)return {};if(d===undefined)throw new Error("not bundled: "+spec);return load(d);},process);return module.exports;}
window.__require=function(name){if(names[name]===undefined)throw new Error("unknown entry "+name);return load(names[name]);};})();`;
}
