// Double de next/headers : pas de requête HTTP dans un test. Les tests peuvent poser des en-têtes/cookies.
// `set` / `delete` (Server Functions) write into the same map; the options of the last `set` of each cookie are kept in `state.cookieOptions`.
export const state = { headers: new Map(), cookies: new Map(), cookieOptions: new Map() };
export async function headers() {
  return { get: (k) => state.headers.get(String(k).toLowerCase()) ?? null };
}
export async function cookies() {
  return {
    get: (k) => (state.cookies.has(k) ? { name: k, value: state.cookies.get(k) } : undefined),
    set: (k, v, opts = {}) => { state.cookies.set(k, String(v)); state.cookieOptions.set(k, opts); },
    delete: (k) => { state.cookies.delete(k); state.cookieOptions.delete(k); },
  };
}
