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

// Graph API batch: up to 50 GET requests in one call. Returns one parsed body
// (or { error }) per request, in order. Replaces the "ids" parameter, which Meta
// no longer accepts.
export async function metaBatch(env, relativeUrls) {
  const out = [];
  for (let i = 0; i < relativeUrls.length; i += 50) {
    const chunk = relativeUrls.slice(i, i + 50);
    const body = new URLSearchParams({
      access_token: env.META_TOKEN,
      include_headers: 'false',
      batch: JSON.stringify(chunk.map((u) => ({ method: 'GET', relative_url: u })))
    });
    const res = await fetch(`${env.META_GRAPH_URL || GRAPH}/${version(env)}/`, { method: 'POST', body });
    const data = await res.json().catch(() => null);
    if (!Array.isArray(data)) {
      const msg = (data && data.error && data.error.message) || 'Meta batch request failed';
      chunk.forEach(() => out.push({ error: { message: msg } }));
      continue;
    }
    for (const item of data) {
      let parsed = null;
      try { parsed = item && item.body ? JSON.parse(item.body) : null; } catch { parsed = null; }
      out.push(parsed || { error: { message: 'Empty response' } });
    }
  }
  return out;
}

// ---------- writing to Meta (used by the bulk launcher) ----------
// POSTs form fields; objects and arrays are sent as JSON, which is what Meta expects.
export async function metaPost(env, path, fields = {}, { host } = {}) {
  const form = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) {
    if (v === undefined || v === null) continue;
    form.set(k, typeof v === 'string' ? v : JSON.stringify(v));
  }
  const base = host || env.META_GRAPH_URL || GRAPH;
  const res = await fetch(`${base}/${version(env)}/${path}`, {
    method: 'POST', body: form, headers: { Authorization: `Bearer ${env.META_TOKEN}` }
  });
  return readWrite(res);
}

// Sends multipart form data (used for video chunks).
export async function metaPostForm(env, path, formData, { host } = {}) {
  const base = host || env.META_VIDEO_URL || env.META_GRAPH_URL || 'https://graph-video.facebook.com';
  const res = await fetch(`${base}/${version(env)}/${path}`, {
    method: 'POST', body: formData, headers: { Authorization: `Bearer ${env.META_TOKEN}` }
  });
  return readWrite(res);
}

async function readWrite(res) {
  const data = await res.json().catch(() => ({}));
  if (data.error) {
    const e = data.error;
    const msg = [e.error_user_title, e.error_user_msg || e.message].filter(Boolean).join(': ');
    const err = new MetaError(msg || 'Meta API error', e.code, e.error_subcode);
    err.raw = e;
    throw err;
  }
  return data;
}

export const videoHost = (env) => env.META_VIDEO_URL || env.META_GRAPH_URL || 'https://graph-video.facebook.com';
