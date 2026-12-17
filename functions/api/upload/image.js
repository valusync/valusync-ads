// Puts one image into the ad account's image library and returns its hash.
// Either the raw file comes from the browser, or { drive_id } names a Drive file.
import { json, bad, isAccountId } from '../../../lib/http.js';
import { canAccount } from '../../../lib/access.js';
import { metaPost } from '../../../lib/meta.js';
import { driveToken, driveBytes, DriveError } from '../../../lib/google.js';
import { toBase64 } from '../../../lib/bytes.js';

const MAX = 30 * 1024 * 1024;

export async function onRequestPost({ request, env, data }) {
  const url = new URL(request.url);
  let account = url.searchParams.get('account');
  let bytes;
  try {
    if ((request.headers.get('Content-Type') || '').includes('application/json')) {
      const body = await request.json().catch(() => ({}));
      account = body.account;
      const t = await driveToken(env, request);
      if (!t) return json({ error: 'Connect Google Drive first', drive: 'disconnected' }, 409);
      bytes = await driveBytes(env, t.t, String(body.drive_id || ''));
    } else {
      bytes = new Uint8Array(await request.arrayBuffer());
    }
  } catch (e) {
    if (e instanceof DriveError) return bad(e.message);
    throw e;
  }
  if (!isAccountId(account) || !canAccount(data.user, account)) return bad('No access to that ad account', 403);
  if (!bytes || !bytes.length) return bad('The image is empty');
  if (bytes.length > MAX) return bad('Images must be under 30 MB');
  try {
    const r = await metaPost(env, `${account}/adimages`, { bytes: toBase64(bytes) });
    const img = Object.values(r.images || {})[0];
    if (!img || !img.hash) return bad("Meta didn't return an image hash");
    return json({ hash: img.hash, url: img.url || null });
  } catch (e) { return bad(`Meta: ${e.message}`, 502); }
}
