// Shared request helpers. Every request can be cancelled, has a time limit and sends no credentials.

function aborted(signal) {
  if (signal?.aborted) throw new DOMException('Request cancelled.', 'AbortError');
}

export async function within(parent, milliseconds, operation) {
  aborted(parent);
  const controller = new AbortController();
  const stop = () => controller.abort();
  const timer = setTimeout(stop, milliseconds);
  parent?.addEventListener('abort', stop, { once: true });
  try {
    return await operation(controller.signal);
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener('abort', stop);
    controller.abort();
  }
}

async function request(url, signal, timeout, read) {
  return within(signal, timeout, async inner => {
    const response = await fetch(url, { signal: inner, credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!response.ok) throw Object.assign(new Error('The service answered ' + response.status + '.'), { status: response.status });
    return read(response);
  });
}

export const getJSON = (url, { signal, timeout = 8000 } = {}) => request(url, signal, timeout, r => r.json());
export const getText = (url, { signal, timeout = 8000 } = {}) => request(url, signal, timeout, r => r.text());

// Waits for shared work, giving up early when this caller's signal aborts. The work itself goes on.
function waitFor(promise, signal) {
  if (!signal) return promise;
  return new Promise((resolve, reject) => {
    const stop = () => reject(new DOMException('Request cancelled.', 'AbortError'));
    signal.addEventListener('abort', stop, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop));
  });
}

/**
 * A small time-limited memo. Callers asking for the same key at once share one request, and one
 * caller giving up does not cancel it for the others. Failures are remembered for ten minutes so a
 * broken service is not polled.
 */
export function memo(limit = 24) {
  const entries = new Map(), pending = new Map();
  return function remember(key, ttl, load, { signal } = {}) {
    if (signal?.aborted) return Promise.reject(new DOMException('Request cancelled.', 'AbortError'));
    const hit = entries.get(key);
    if (hit && Date.now() < hit.until) return hit.error ? Promise.reject(hit.error) : Promise.resolve(hit.value);
    let job = pending.get(key);
    if (!job) {
      job = Promise.resolve().then(load).then(value => {
        entries.delete(key);
        entries.set(key, { value, until: Date.now() + ttl });
        return value;
      }, error => {
        entries.set(key, { error, until: Date.now() + 10 * 60000 });
        throw error;
      }).finally(() => {
        pending.delete(key);
        while (entries.size > limit) entries.delete(entries.keys().next().value);
      });
      pending.set(key, job);
    }
    return waitFor(job, signal);
  };
}
