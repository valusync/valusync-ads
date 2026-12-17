// Gets a fresh, playable link for a video ad (Meta's links expire, so we ask each time).
import { json, bad } from '../../../lib/http.js';
import { metaGet } from '../../../lib/meta.js';
import { canAccount } from '../../../lib/access.js';

export async function onRequestGet({ env, params, data }) {
  const id = String(params.id || '');
  if (!/^\d{5,25}$/.test(id)) return bad('Bad video');
  // Only serve videos that belong to an ad we track.
  const known = await env.DB.prepare('SELECT a.account_id FROM ads a JOIN accounts c ON c.id = a.account_id WHERE a.video_id = ? AND c.enabled = 1 LIMIT 1').bind(id).first();
  if (!known || !canAccount(data.user, known.account_id)) return bad('Unknown video', 404);
  try {
    const v = await metaGet(env, id, { fields: 'source,picture,length' });
    return json({ source: v.source || null, picture: v.picture || null, length: v.length || null });
  } catch (e) {
    return json({ source: null, error: e.message });
  }
}
