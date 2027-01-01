// (core 0.69.0) Pages and sheets now carry the base of the `--ov-*` tokens in one CSS layer (`@layer ov-base{<selector>{...}}`, overlays/baseTokens.ts).
// The migration tests compare a page or a sheet with what an older core wrote: they compare it WITHOUT that layer, which proves that nothing else changed.
// (A page also carries a skin's sheet as data in its script: there the line break after the layer is the two characters backslash and n.)
export const withoutBase = (text) => String(text).replace(/@layer ov-base\{[^{}]*\{[^{}]*\}\}(?:\\n|\n)?/g, "");
