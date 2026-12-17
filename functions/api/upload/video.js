// Uploads a video to the ad account in pieces, so large files work. The browser calls
// this once to start, once per piece, and once to finish. Pieces come either from the
// browser (a file on the computer) or straight from Google Drive.
import { json, bad, isAccountId } from '../../../lib/http.js';
import { canAccount } from '../../../lib/access.js';
import { metaPost, metaPostForm, metaGet, videoHost } from '../../../lib/meta.js';
import { driveToken, driveBytes, DriveError } from '../../../lib/google.js';

export async function onRequestPost({ request, env, data }) {
  const url = new URL(request.url);
  const isJson = (request.headers.get('Content-Type') || '').includes('application/json');
  const body = isJson ? await request.json().catch(() => ({})) : Object.fromEntries(url.searchParams);
  const account = body.account;
  if (!isAccountId(account) || !canAccount(data.user, account)) return bad('No access to that ad account', 403);
  const host = videoHost(env);
  try {
    if (body.phase === 'start') {
      const r = await metaPost(env, `${account}/advideos`, { upload_phase: 'start', file_size: String(Number(body.size) || 0) }, { host });
      return json({ session: r.upload_session_id, video_id: r.video_id, start: Number(r.start_offset), end: Number(r.end_offset) });
    }
    if (body.phase === 'chunk') {
      const start = Number(body.start), end = Number(body.end);
      let bytes;
      if (body.drive_id) {
        const t = await driveToken(env, request);
        if (!t) return json({ error: 'Connect Google Drive first', drive: 'disconnected' }, 409);
        bytes = await driveBytes(env, t.t, String(body.drive_id), start, end);
      } else {
        bytes = new Uint8Array(await request.arrayBuffer());
      }
      const fd = new FormData();
      fd.set('upload_phase', 'transfer');
      fd.set('upload_session_id', String(body.session));
      fd.set('start_offset', String(start));
      fd.set('video_file_chunk', new Blob([bytes]), 'chunk');
      const r = await metaPostForm(env, `${account}/advideos`, fd, { host });
      return json({ start: Number(r.start_offset), end: Number(r.end_offset) });
    }
    if (body.phase === 'finish') {
      await metaPost(env, `${account}/advideos`, { upload_phase: 'finish', upload_session_id: String(body.session), title: String(body.name || '').slice(0, 200) }, { host });
      return json({ ok: true });
    }
    if (body.phase === 'status') {
      const v = await metaGet(env, String(body.video_id).replace(/\D/g, ''), { fields: 'status,length,thumbnails{uri,is_preferred,width,height}' });
      const st = v.status || {};
      const thumbs = (v.thumbnails && v.thumbnails.data) || [];
      const thumb = (thumbs.find((t) => t.is_preferred) || thumbs[0] || {}).uri || null;
      const state = st.video_status || 'processing';
      return json({ ready: state === 'ready', state, error: state === 'error' ? 'Meta could not process this video' : null, thumb, length: v.length || null });
    }
    return bad('Unknown step');
  } catch (e) {
    if (e instanceof DriveError) return bad(e.message);
    return bad(`Meta: ${e.message}`, 502);
  }
}
