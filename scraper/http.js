const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

export async function get(url, { json = false, timeout = 20000, method = 'GET', body, headers = {} } = {}) {
  const res = await fetch(url, {
    method,
    headers: { 'User-Agent': UA, 'Accept-Language': 'hr,en;q=0.8', ...(body && { 'Content-Type': 'application/json' }), ...headers },
    body: body && JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
  });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return json ? res.json() : res.text();
}

export const clean = (s = '') => s.replace(/\s+/g, ' ').trim();
export const stripHtml = (s = '') => clean(s.replace(/<[^>]+>/g, ' ')).slice(0, 600);
