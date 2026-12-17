// Talks to Meta's Marketing API. The key (META_TOKEN) is stored as an encrypted
// secret in Cloudflare and never leaves the server.

const GRAPH = 'https://graph.facebook.com';

export class MetaError extends Error {
  constructor(message, code, subcode) { super(message); this.code = code; this.subcode = subcode; }
}

function version(env) { return env.META_API_VERSION || 'v25.0'; }

export async function metaGet(env, path, params = {}) {
  const url = new URL(`${env.META_GRAPH_URL || GRAPH}/${version(env)}/${path}`);
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, typeof v === 'string' ? v : JSON.stringify(v));
  }
  return fetchJson(env, url.toString());
}

async function fetchJson(env, url, attempt = 0) {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${env.META_TOKEN}` } });
  const data = await res.json().catch(() => ({}));
  if (data.error) {
    const e = data.error;
    // 4, 17, 32, 613, 80000-80014: rate limits. Wait and try again a couple of times.
    const rateLimited = [4, 17, 32, 613].includes(e.code) || (e.code >= 80000 && e.code <= 80014);
    if (rateLimited && attempt < 2) {
      await new Promise((r) => setTimeout(r, 4000 * (attempt + 1)));
      return fetchJson(env, url, attempt + 1);
    }
    throw new MetaError(e.message || 'Meta API error', e.code, e.error_subcode);
  }
  return data;
}

// Follows Meta's "next page" links and returns every row.
export async function metaGetAll(env, path, params = {}, maxPages = 50) {
  let page = await metaGet(env, path, params);
  const rows = [...(page.data || [])];
  let n = 1;
  while (page.paging && page.paging.next && n < maxPages) {
    page = await fetchJson(env, page.paging.next);
    rows.push(...(page.data || []));
    n++;
  }
  return rows;
}
