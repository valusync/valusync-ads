// Meta's own rendered preview of an ad (the same one Ads Manager shows), with a
// playable video. Used when Meta won't hand over the raw video file.
import { json, bad } from '../../../lib/http.js';
import { metaGet } from '../../../lib/meta.js';
import { canAccount } from '../../../lib/access.js';

const FORMATS = ['MOBILE_FEED_STANDARD', 'INSTAGRAM_STANDARD', 'INSTAGRAM_REELS', 'INSTAGRAM_STORY', 'FACEBOOK_REELS_MOBILE'];

export async function onRequestGet({ request, env, params, data }) {
  const id = String(params.id || '');
  if (!/^\d{5,25}$/.test(id)) return bad('Bad ad');
  const known = await env.DB.prepare('SELECT a.account_id FROM ads a JOIN accounts c ON c.id = a.account_id WHERE a.id = ? AND c.enabled = 1').bind(id).first();
  if (!known || !canAccount(data.user, known.account_id)) return bad('Unknown ad', 404);
  let fmt = new URL(request.url).searchParams.get('format') || FORMATS[0];
  if (!FORMATS.includes(fmt)) fmt = FORMATS[0];
  try {
    const r = await metaGet(env, `${id}/previews`, { ad_format: fmt });
    const body = (r.data && r.data[0] && r.data[0].body) || '';
    const m = body.match(/src="([^"]+)"/);
    const src = m ? m[1].replace(/&amp;/g, '&') : null;
    if (!src || !/^https:\/\/([a-z0-9-]+\.)*facebook\.com\//.test(src)) return json({ src: null, error: 'Meta returned no preview for this placement' });
    const w = (body.match(/width="(\d+)"/) || [])[1];
    const h = (body.match(/height="(\d+)"/) || [])[1];
    return json({ src, width: w ? +w : null, height: h ? +h : null, format: fmt });
  } catch (e) {
    return json({ src: null, error: e.message });
  }
}
