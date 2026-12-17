// Google Drive access for the bulk launcher. Read-only, and short-lived: the access
// token sits in an encrypted cookie for under an hour and is never stored anywhere else.
import { getCookie } from './auth.js';

const DRIVE_COOKIE = 'vs_drive';
const SCOPE = 'https://www.googleapis.com/auth/drive.readonly';
const enc = new TextEncoder();

async function key(env) {
  const raw = await crypto.subtle.digest('SHA-256', enc.encode('drive:' + env.SESSION_SECRET));
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
const b64 = (u8) => btoa(String.fromCharCode(...u8)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (s) => { s = s.replace(/-/g, '+').replace(/_/g, '/'); while (s.length % 4) s += '='; return Uint8Array.from(atob(s), (c) => c.charCodeAt(0)); };

async function seal(env, obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await key(env), enc.encode(JSON.stringify(obj))));
  return b64(iv) + '.' + b64(ct);
}
async function unseal(env, v) {
  try {
    const [iv, ct] = v.split('.');
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv) }, await key(env), unb64(ct));
    return JSON.parse(new TextDecoder().decode(pt));
  } catch { return null; }
}

export function driveConnectUrl(env, origin, email) {
  const state = 'drive.' + crypto.randomUUID();
  const params = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: `${origin}/api/auth/callback`,
    response_type: 'code',
    scope: SCOPE,
    include_granted_scopes: 'true',
    access_type: 'online',
    state
  });
  if (email) params.set('login_hint', email);
  return { url: `https://accounts.google.com/o/oauth2/v2/auth?${params}`, state };
}

export async function finishDriveConnect(env, url, code) {
  const res = await fetch(env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code, client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: `${url.origin}/api/auth/callback`, grant_type: 'authorization_code'
    })
  });
  const tok = await res.json().catch(() => ({}));
  const headers = new Headers({ Location: '/drive-done.html?ok=' + (tok.access_token ? '1' : '0') });
  if (tok.access_token && String(tok.scope || '').includes('drive')) {
    const life = Math.min(Number(tok.expires_in) || 3600, 3600) - 120;
    const sealed = await seal(env, { t: tok.access_token, exp: Date.now() + life * 1000 });
    headers.append('Set-Cookie', `${DRIVE_COOKIE}=${sealed}; Path=/api/; HttpOnly; Secure; SameSite=Lax; Max-Age=${life}`);
  }
  headers.append('Set-Cookie', 'vs_dstate=; Path=/; Max-Age=0');
  return new Response(null, { status: 302, headers });
}

export async function driveToken(env, request) {
  const v = getCookie(request, DRIVE_COOKIE);
  if (!v) return null;
  const o = await unseal(env, v);
  return o && o.exp > Date.now() ? o : null;
}

export class DriveError extends Error {}

const API = 'https://www.googleapis.com/drive/v3';
const FIELDS = 'id,name,mimeType,size,thumbnailLink,imageMediaMetadata(width,height),videoMediaMetadata(width,height,durationMillis)';

async function dget(env, token, path, params) {
  const u = new URL(`${env.GOOGLE_DRIVE_URL || API}/${path}`);
  for (const [k, v] of Object.entries(params || {})) u.searchParams.set(k, v);
  const res = await fetch(u, { headers: { Authorization: `Bearer ${token}` } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = (data.error && data.error.message) || `Google Drive said ${res.status}`;
    throw new DriveError(res.status === 404 ? "Drive couldn't find that file or folder, or your Google account can't open it." : msg);
  }
  return data;
}

// Accepts a Drive file or folder link (or a bare ID) and returns the ID.
export function driveIdFrom(link) {
  const s = String(link || '').trim();
  const m = s.match(/\/folders\/([\w-]{10,})/) || s.match(/\/file\/d\/([\w-]{10,})/) || s.match(/[?&]id=([\w-]{10,})/) || s.match(/^([\w-]{20,})$/);
  return m ? m[1] : null;
}

const MEDIA = (f) => /^(image|video)\//.test(f.mimeType || '');
function shape(f, folder) {
  const meta = f.videoMediaMetadata || f.imageMediaMetadata || {};
  return {
    id: f.id, name: f.name, mime: f.mimeType, size: Number(f.size) || 0,
    kind: String(f.mimeType).startsWith('video/') ? 'video' : 'image',
    w: meta.width || null, h: meta.height || null,
    duration: f.videoMediaMetadata && f.videoMediaMetadata.durationMillis ? Number(f.videoMediaMetadata.durationMillis) / 1000 : null,
    thumb: f.thumbnailLink || null, folder: folder || null
  };
}

async function children(env, token, folderId) {
  const out = [];
  let pageToken = '';
  for (let i = 0; i < 20; i++) {
    const r = await dget(env, token, 'files', {
      q: `'${folderId}' in parents and trashed = false`, fields: `nextPageToken,files(${FIELDS})`,
      pageSize: '200', orderBy: 'name', supportsAllDrives: 'true', includeItemsFromAllDrives: 'true',
      ...(pageToken ? { pageToken } : {})
    });
    out.push(...(r.files || []));
    if (!r.nextPageToken) break;
    pageToken = r.nextPageToken;
  }
  return out;
}

// Lists the images and videos behind a link. A folder's subfolders are read one level
// deep, so "4x5" and "9x16" subfolders work too.
export async function listDriveLink(env, token, link) {
  const id = driveIdFrom(link);
  if (!id) throw new DriveError("That doesn't look like a Google Drive file or folder link.");
  const item = await dget(env, token, `files/${id}`, { fields: FIELDS, supportsAllDrives: 'true' });
  if (item.mimeType !== 'application/vnd.google-apps.folder') {
    if (!MEDIA(item)) throw new DriveError(`${item.name} isn't an image or video.`);
    return { folder: null, files: [shape(item)] };
  }
  const kids = await children(env, token, id);
  const files = kids.filter(MEDIA).map((f) => shape(f));
  for (const sub of kids.filter((f) => f.mimeType === 'application/vnd.google-apps.folder').slice(0, 10)) {
    const inner = await children(env, token, sub.id);
    files.push(...inner.filter(MEDIA).map((f) => shape(f, sub.name)));
  }
  return { folder: item.name, files };
}

export async function driveFileInfo(env, token, id) {
  return shape(await dget(env, token, `files/${id}`, { fields: FIELDS, supportsAllDrives: 'true' }));
}

// Reads part of a Drive file (start inclusive, end exclusive) as bytes.
export async function driveBytes(env, token, id, start, end) {
  const u = `${env.GOOGLE_DRIVE_URL || API}/files/${id}?alt=media&supportsAllDrives=true`;
  const headers = { Authorization: `Bearer ${token}` };
  if (start != null) headers.Range = `bytes=${start}-${end - 1}`;
  const res = await fetch(u, { headers });
  if (!res.ok && res.status !== 206) throw new DriveError(`Couldn't read the file from Drive (${res.status}).`);
  return new Uint8Array(await res.arrayBuffer());
}
