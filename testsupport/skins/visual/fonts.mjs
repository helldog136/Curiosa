// Fonts reserved for module parts (`skin:check --visual`, `kit-font-not-used`). The demonstration site installs no module, so a rule such as
// `[data-skin-part="blog-cards.title"] { font-family: "Some Face" }` is never drawn there and its font is never fetched by the page itself.
// Such a font is not "unused": the browser level loads it on purpose (to still catch an unreadable file, `kit-font-not-loaded`) and does not warn.
// Pure helpers (no browser): read on the SANITIZED sheet, the one the site would apply.

const norm = (s) => s.trim().replace(/^["']|["']$/g, "").replace(/\\(.)/g, "$1").replace(/\s+/g, " ").toLowerCase();

/** Splits `text` on `sep` outside quotes and parentheses. */
function splitTop(text, sep) {
  const out = [];
  let depth = 0, quote = null, cur = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) { cur += c; if (c === "\\") { cur += text[++i] ?? ""; } else if (c === quote) quote = null; continue; }
    if (c === '"' || c === "'") { quote = c; cur += c; continue; }
    if (c === "(") depth++;
    else if (c === ")") depth = Math.max(0, depth - 1);
    if (c === sep && depth === 0) { out.push(cur); cur = ""; continue; }
    cur += c;
  }
  out.push(cur);
  return out;
}

/** The style rules of a sheet, inside `@media`/`@supports`/`@container`/`@layer` too: `[{ selector, declarations: [[prop, value]] }]`. */
export function sheetRules(sheet) {
  const rules = [];
  let i = 0, buf = "", quote = null;
  const GROUP = /^@(media|supports|container|layer|scope|starting-style)\b/i;
  while (i < sheet.length) {
    const c = sheet[i];
    if (quote) { buf += c; if (c === "\\") buf += sheet[++i] ?? ""; else if (c === quote) quote = null; i++; continue; }
    if (c === '"' || c === "'") { quote = c; buf += c; i++; continue; }
    if (c === "/" && sheet[i + 1] === "*") { const end = sheet.indexOf("*/", i + 2); i = end < 0 ? sheet.length : end + 2; continue; }
    if (c === "{") {
      const head = buf.trim(); buf = "";
      if (GROUP.test(head)) { i++; continue; }          // a group: its rules follow, its closing brace is skipped below
      // a block of declarations: read up to its matching brace
      let j = i + 1, depth = 1, q = null, body = "";
      while (j < sheet.length && depth > 0) {
        const d = sheet[j];
        if (q) { body += d; if (d === "\\") body += sheet[++j] ?? ""; else if (d === q) q = null; j++; continue; }
        if (d === '"' || d === "'") q = d;
        else if (d === "{") depth++;
        else if (d === "}" && --depth === 0) break;
        body += d; j++;
      }
      const declarations = [];
      for (const part of splitTop(body, ";")) {
        const k = part.indexOf(":");
        if (k > 0) declarations.push([part.slice(0, k).trim().toLowerCase(), part.slice(k + 1).replace(/!important\s*$/i, "").trim()]);
      }
      rules.push({ selector: head, declarations });
      i = j + 1;
      continue;
    }
    if (c === "}") { buf = ""; i++; continue; }        // end of a group
    if (c === ";" && buf.trim().startsWith("@")) { buf = ""; i++; continue; } // `@import …;`, `@layer a, b;`
    buf += c; i++;
  }
  return rules;
}

/** The families named by a `font-family` value (lower case, without quotes). */
export function familiesOf(value) {
  return splitTop(value, ",").map(norm).filter(Boolean);
}

/** The families named by a `font` shorthand: what follows the size (and its optional `/line-height`). */
export function shorthandFamilies(value) {
  const pieces = splitTop(value, ",");
  const first = pieces[0].trim();
  const q = first.search(/["']/);
  let head;
  if (q >= 0) head = first.slice(q);
  else {
    // words outside parentheses; the families start after the LAST size-like word (`1rem`, `1rem/1.2`, `clamp(…)/var(…)`, `large`)
    const words = splitTop(first.replace(/\s*\/\s*/g, "/"), " ").filter(Boolean);
    const size = /^(?:\d*\.?\d+(?:[a-z]+|%)?|(?:x{1,3}-)?(?:small|large)|medium|smaller|larger|(?:var|calc|clamp|min|max)\(.*\))(?:\/.+)?$/i;
    let last = -1;
    words.forEach((w, k) => { if (size.test(w)) last = k; });
    if (last < 0 || last === words.length - 1) return [];
    head = words.slice(last + 1).join(" ");
  }
  return familiesOf([head, ...pieces.slice(1)].join(","));
}

/**
 * Families cited by a rule of the sheet whose selector targets a module part (`[data-skin-part="<module>.<part>"]`, as the core accepts it).
 * `partRe`: the core's module part pattern (`MODULE_PART_RE`). A `var(--name)` is followed one step, to the custom properties declared in the sheet.
 * @returns {Set<string>} lower-case family names
 */
export function moduleFontFamilies(sheet, partRe) {
  const rules = sheetRules(sheet);
  const custom = new Map();
  for (const r of rules) for (const [p, v] of r.declarations) if (p.startsWith("--")) (custom.get(p) ?? custom.set(p, []).get(p)).push(v);
  const expand = (value) => value.replace(/var\(\s*(--[\w-]+)\s*(?:,([^()]*))?\)/g, (_, name, fallback) => (custom.get(name.toLowerCase()) ?? []).concat(fallback ? [fallback] : []).join(", ") || "");
  const out = new Set();
  const attr = /\[data-skin-part="([^"]+)"\]/g;
  for (const r of rules) {
    const parts = [...r.selector.matchAll(attr)].map((m) => m[1]);
    if (!parts.some((p) => partRe.test(p))) continue;
    for (const [p, v] of r.declarations) {
      if (p === "font-family") for (const f of familiesOf(expand(v))) out.add(f);
      else if (p === "font") for (const f of shorthandFamilies(expand(v))) out.add(f);
    }
  }
  return out;
}

/** Same spelling as `moduleFontFamilies` (compare a declared `family` with it). */
export const familyKey = norm;

/**
 * The verdict for one declared font: `null` (fine), `"kit-font-not-loaded"` or `"kit-font-not-used"`.
 * `statuses`: the `document.fonts` statuses seen for it (or undefined); `modulePart`: a module part rule cites it.
 */
export function fontVerdict(statuses, { modulePart = false } = {}) {
  if (statuses?.has("loaded")) return null;
  if (statuses?.has("error")) return "kit-font-not-loaded";
  return modulePart ? null : "kit-font-not-used";
}
