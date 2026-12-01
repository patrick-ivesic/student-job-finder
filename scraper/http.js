const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class HttpError extends Error {
  constructor(status, url) { super(`${status} ${url}`); this.status = status; }
}

// fetch with a timeout, a browser-like UA, and (retries > 0) a polite retry on 429/503 that honours Retry-After.
export async function get(url, { json = false, timeout = 20000, method = 'GET', body, headers = {}, retries = 0, retryDelay = 5000 } = {}) {
  const res = await fetch(url, {
    method,
    headers: {
      'User-Agent': UA, 'Accept-Language': 'hr,en;q=0.8',
      ...(json && { Accept: 'application/json' }),
      ...(body && { 'Content-Type': 'application/json' }),
      ...headers,
    },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
  if (!res.ok) {
    if (retries > 0 && (res.status === 429 || res.status === 503)) {
      const after = Number(res.headers.get('retry-after'));
      await sleep(Math.min(Number.isFinite(after) && after > 0 ? after * 1000 : retryDelay, 30000));
      return get(url, { json, timeout, method, body, headers, retries: retries - 1, retryDelay });
    }
    throw new HttpError(res.status, url);
  }
  return json ? res.json() : res.text();
}

export const clean = (s = '') => s.replace(/\s+/g, ' ').trim();
export const stripHtml = (s = '') => clean(s.replace(/<[^>]+>/g, ' ')).slice(0, 600);
