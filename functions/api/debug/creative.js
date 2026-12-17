// Admin-only: shows the raw creative data Meta returns for one ad, to diagnose thumbnails.
import { json, bad } from '../../../lib/http.js';
import { metaGet } from '../../../lib/meta.js';

export async function onRequestGet({ request, env, data }) {
  if (!data.user.admin) return bad('Admins only', 403);
  const ad = new URL(request.url).searchParams.get('ad') || '';
  if (!/^\d{5,25}$/.test(ad)) return bad('Bad ad id');
  const out = {};
  const tryIt = async (k, fn) => { try { out[k] = await fn(); } catch (e) { out[k] = { error: e.message, code: e.code }; } };
  await tryIt('ad', () => metaGet(env, ad, { fields: 'id,name,creative{id,name,object_type,thumbnail_url,image_url,image_hash,video_id,object_story_id,effective_object_story_id,object_story_spec,asset_feed_spec,instagram_permalink_url}' }));
  const cid = out.ad && out.ad.creative && out.ad.creative.id;
  if (cid) {
    await tryIt('thumb_single', () => metaGet(env, cid, { fields: 'thumbnail_url', thumbnail_width: '600', thumbnail_height: '600' }));
    await tryIt('thumb_batch', () => metaGet(env, '', { ids: cid, fields: 'thumbnail_url', thumbnail_width: '600', thumbnail_height: '600' }));
  }
  const story = out.ad && out.ad.creative && (out.ad.creative.effective_object_story_id || out.ad.creative.object_story_id);
  if (story) await tryIt('story', () => metaGet(env, story, { fields: 'full_picture,attachments{media_type,media,subattachments}' }));
  const vid = out.ad && out.ad.creative && out.ad.creative.video_id;
  if (vid) await tryIt('video', () => metaGet(env, vid, { fields: 'picture,thumbnails{uri,is_preferred,width},length' }));
  return json(out);
}
