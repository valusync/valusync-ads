// "Sign in with Google", limited to company email addresses.
// Sessions are a signed cookie, so no user table is needed.

const COOKIE = 'vs_session';
const enc = new TextEncoder();

function b64url(bytes) {
  let s = btoa(String.fromCharCode(...new Uint8Array(bytes)));
  return s.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlText(str) { return b64url(enc.encode(str)); }
function fromB64url(s) {
  s = s.replace(/-/g, '+').replace(/_/g, '/');
  while (s.length % 4) s += '=';
  return new TextDecoder().decode(Uint8Array.from(atob(s), (c) => c.charCodeAt(0)));
}

async function hmac(secret, data) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}

export function getCookie(request, name) {
  const raw = request.headers.get('Cookie') || '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return v.join('=');
  }
  return null;
}

export async function makeSession(env, user) {
  const body = b64urlText(JSON.stringify({ ...user, exp: Date.now() + 30 * 24 * 3600 * 1000 }));
  return `${body}.${await hmac(env.SESSION_SECRET, body)}`;
}

export async function readSession(env, request) {
  const v = getCookie(request, COOKIE);
  if (!v || !env.SESSION_SECRET) return null;
  const [body, sig] = v.split('.');
  if (!body || !sig || (await hmac(env.SESSION_SECRET, body)) !== sig) return null;
  try {
    const user = JSON.parse(fromB64url(body));
    return user.exp > Date.now() ? user : null;
  } catch { return null; }
}

export function sessionCookie(value, maxAge = 30 * 24 * 3600) {
  return `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

export function isAllowed(env, email) {
  email = String(email || '').toLowerCase();
  const extra = String(env.ALLOWED_EMAILS || '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);
  if (extra.includes(email)) return true;
  const domain = String(env.ALLOWED_DOMAIN || '').toLowerCase().trim();
  return !!domain && email.endsWith('@' + domain);
}

export function isAdmin(env, email) {
  const admins = String(env.ADMIN_EMAILS || '').toLowerCase().split(',').map((s) => s.trim()).filter(Boolean);
  return admins.includes(String(email || '').toLowerCase());
}
