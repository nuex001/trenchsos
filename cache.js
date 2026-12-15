// TTL cache + singleflight: concurrent calls for the same key share one upstream request.
const store = new Map();    // key -> { value, expires }
const inflight = new Map(); // key -> Promise

export function cached(key, ttlMs, fetcher) {
  const hit = store.get(key);
  if (hit && hit.expires > Date.now()) return Promise.resolve(hit.value);
  if (inflight.has(key)) return inflight.get(key);

  const p = fetcher()
    .then((value) => {
      store.set(key, { value, expires: Date.now() + ttlMs });
      return value;
    })
    .finally(() => inflight.delete(key));

  inflight.set(key, p);
  return p;
}