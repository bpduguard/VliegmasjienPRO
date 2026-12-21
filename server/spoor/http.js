// Small outbound-HTTP helper for the train mode. Kept inside server/spoor/ so the
// mode can later be lifted out into its own app without pulling in the rest.
// Only fixed, built-in upstream hosts are called (no user-supplied URLs), always
// with a timeout and without following redirects.

const UA = 'SpoormasjienPRO (self-hosted train map; part of VliegmasjienPRO)';

export class UpstreamError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.status = status;
  }
}

export async function getJson(url, { headers = {}, timeoutMs = 10000 } = {}) {
  let res;
  try {
    res = await fetch(url, {
      headers: { accept: 'application/json', 'user-agent': UA, ...headers },
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs)
    });
  } catch (e) {
    throw new UpstreamError(e?.name === 'TimeoutError' ? 'timeout' : (e?.message || 'network error'));
  }
  if (!res.ok) throw new UpstreamError(`HTTP ${res.status}`, res.status);
  try { return await res.json(); } catch { throw new UpstreamError('invalid JSON', res.status); }
}

// A tiny TTL cache with single-flight: concurrent callers for the same key share
// one upstream request, and a failed refresh keeps serving the last good value
// (marked stale) instead of emptying the map.
export function createCache(now = () => Date.now()) {
  const entries = new Map(); // key -> { value, ts, error, pending }
  async function get(key, ttlMs, load) {
    let e = entries.get(key);
    if (!e) { e = { value: undefined, ts: 0, error: null, pending: null }; entries.set(key, e); }
    if (e.value !== undefined && now() - e.ts < ttlMs) return { value: e.value, ts: e.ts, stale: false, error: null };
    if (!e.pending) {
      e.pending = (async () => {
        try {
          e.value = await load();
          e.ts = now();
          e.error = null;
        } catch (err) {
          e.error = err?.message || String(err);
          if (e.value === undefined) throw err;
        } finally {
          e.pending = null;
        }
      })();
    }
    await e.pending;
    return { value: e.value, ts: e.ts, stale: !!e.error, error: e.error };
  }
  return { get, clear: () => entries.clear() };
}
