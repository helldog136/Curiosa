/**
 * What `ctx.api.fonts.library()` gives a module (docs/MODULES.md, docs/POLICES.md): the families of the core's embedded LIBRARY with the public addresses the core already serves
 * (`/fonts/<family>-<weight>-<subset>.<hash>.woff2`). Read only, no permission.
 *
 * NEVER in it: the fonts a person uploaded (`/fonts/u-…`), a path on disk, a family outside the library, the full SHA-256 (only the ten characters that already are in the public address).
 * Built from `loadLibrary()` (one source of truth with the service of `/fonts/…`): a file that the service would not serve is not listed.
 */
import { fontUrl, loadLibrary, urlNameOf } from "./library";

export type ModuleFontFile = { weight: number; subset: string; url: string };
export type ModuleFontFamily = { id: string; family: string; weights: number[]; files: ModuleFontFile[] };

export function libraryForModules(): ModuleFontFamily[] {
  return loadLibrary().families.map((f) => ({
    id: f.id,
    family: f.name,
    weights: [...new Set(f.files.map((x) => x.weight))].sort((a, b) => a - b),
    files: f.files.map((x) => ({ weight: x.weight, subset: x.subset, url: fontUrl(urlNameOf(x)) })),
  }));
}
