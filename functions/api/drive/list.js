// Lists the images and videos behind a Google Drive file or folder link.
import { json, bad } from '../../../lib/http.js';
import { driveToken, listDriveLink, DriveError } from '../../../lib/google.js';

export async function onRequestPost({ request, env }) {
  const t = await driveToken(env, request);
  if (!t) return json({ error: 'Connect Google Drive first', drive: 'disconnected' }, 409);
  const body = await request.json().catch(() => ({}));
  try {
    return json(await listDriveLink(env, t.t, body.link));
  } catch (e) {
    if (e instanceof DriveError) return bad(e.message);
    throw e;
  }
}
