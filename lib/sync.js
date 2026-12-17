// Pulls ads and daily performance from Meta into the database.
import { metaGet, metaGetAll, metaBatch } from './meta.js';
import { evaluateAccount } from './rules.js';

const PURCHASE_TYPES = ['omni_purchase', 'purchase', 'offsite_conversion.fb_pixel_purchase', 'onsite_web_purchase'];
const LIVE_STATUSES = ['ACTIVE', 'PAUSED', 'CAMPAIGN_PAUSED', 'ADSET_PAUSED', 'PENDING_REVIEW', 'WITH_ISSUES',
  'IN_PROCESS', 'DISAPPROVED', 'PREAPPROVED', 'PENDING_BILLING_INFO'];
const AD_FIELDS = 'id,name,status,effective_status,created_time,preview_shareable_link,' +
  'campaign{id,name},adset{id,name},' +
  'creative{id}';
const CREATIVE_FIELDS = 'id,object_type,thumbnail_url,image_url,image_hash,video_id,body,title,call_to_action_type,' +
  'object_story_spec,asset_feed_spec,instagram_permalink_url,effective_object_story_id';
const INSIGHT_FIELDS = 'ad_id,date_start,spend,impressions,inline_link_clicks,actions,action_values,' +
  'video_thruplay_watched_actions,video_p25_watched_actions,video_p50_watched_actions,' +
  'video_p75_watched_actions,video_p100_watched_actions';
const MAX_HISTORY_DAYS = 1110; // Meta keeps roughly 37 months of insights

// ---------- date helpers (dates are in the ad account's own time zone) ----------
export function todayIn(tz) {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'UTC' }).format(new Date()); }
  catch { return new Date().toISOString().slice(0, 10); }
}
export function addDays(ymd, n) {
  const d = new Date(ymd + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// ---------- parsing Meta's responses ----------
function pickAction(list, types) {
  if (!Array.isArray(list)) return 0;
  for (const t of types) {
    const hit = list.find((a) => a.action_type === t);
    if (hit) return Number(hit.value) || 0;
  }
  return 0;
}
function firstVal(list) {
  if (!Array.isArray(list) || !list.length) return 0;
  return Number(list[0].value) || 0;
}

export function parseCreative(c = {}) {
  const oss = c.object_story_spec || {};
  const link = oss.link_data || {};
  const vid = oss.video_data || {};
  const afs = c.asset_feed_spec || null;
  const kids = Array.isArray(link.child_attachments) ? link.child_attachments : [];

  const videoId = c.video_id || vid.video_id || (afs && afs.videos && afs.videos[0] && afs.videos[0].video_id) || null;
  let format = 'other';
  if (videoId) format = 'video';
  else if (kids.length > 1) format = 'carousel';
  else if (afs) format = 'flexible';
  else if (c.image_url || c.image_hash || link.picture || link.image_hash) format = 'image';

  const hash = c.image_hash || vid.image_hash || link.image_hash || (kids[0] && kids[0].image_hash) ||
    (afs && afs.images && afs.images[0] && afs.images[0].hash) || null;
  const image = vid.image_url || c.image_url || link.picture || (kids[0] && kids[0].picture) ||
    (afs && afs.videos && afs.videos[0] && afs.videos[0].thumbnail_url) ||
    (afs && afs.images && afs.images[0] && afs.images[0].url) || null;

  return {
    format,
    video_id: videoId,
    image_hash: hash,
    image_url: image,
    thumbnail_url: image || c.thumbnail_url,
    body: c.body || link.message || vid.message || (afs && afs.bodies && afs.bodies[0] && afs.bodies[0].text) || null,
    title: c.title || link.name || vid.title || (afs && afs.titles && afs.titles[0] && afs.titles[0].text) || null,
    cta: c.call_to_action_type || (link.call_to_action && link.call_to_action.type) ||
      (vid.call_to_action && vid.call_to_action.type) || (afs && afs.call_to_action_types && afs.call_to_action_types[0]) || null,
    link_url: link.link || (vid.call_to_action && vid.call_to_action.value && vid.call_to_action.value.link) ||
      (afs && afs.link_urls && afs.link_urls[0] && afs.link_urls[0].website_url) || null
  };
}

function adRow(accountId, ad) {
  const p = parseCreative(ad.creative || {});
  return [
    ad.id, accountId, ad.name || '', ad.status || '', ad.effective_status || '',
    ad.campaign && ad.campaign.id, ad.campaign && ad.campaign.name,
    ad.adset && ad.adset.id, ad.adset && ad.adset.name,
    ad.creative && ad.creative.id, p.format, p.thumbnail_url, p.image_url, p.video_id,
    p.body, p.title, p.cta, p.link_url, ad.preview_shareable_link || null,
    ad.created_time || null, new Date().toISOString(),
    (ad.creative && ad.creative.effective_object_story_id) || null,
    (ad.creative && ad.creative.instagram_permalink_url) || null
  ];
}

const UPSERT_AD = `INSERT INTO ads (id, account_id, name, status, effective_status, campaign_id, campaign_name,
  adset_id, adset_name, creative_id, format, thumbnail_url, image_url, video_id, body, title, cta, link_url,
  preview_link, created_time, updated_at, post_id, ig_permalink) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  ON CONFLICT(id) DO UPDATE SET name=excluded.name, status=excluded.status, effective_status=excluded.effective_status,
  campaign_id=excluded.campaign_id, campaign_name=excluded.campaign_name, adset_id=excluded.adset_id,
  adset_name=excluded.adset_name, creative_id=excluded.creative_id, format=excluded.format,
  thumbnail_url=excluded.thumbnail_url, image_url=excluded.image_url, video_id=excluded.video_id,
  body=excluded.body, title=excluded.title, cta=excluded.cta, link_url=excluded.link_url,
  preview_link=excluded.preview_link, created_time=excluded.created_time, updated_at=excluded.updated_at,
  post_id=COALESCE(excluded.post_id, ads.post_id), ig_permalink=COALESCE(excluded.ig_permalink, ads.ig_permalink)`;

const UPSERT_DAY = `INSERT INTO daily (ad_id, account_id, date, spend, impressions, link_clicks, purchases, revenue,
  video_3s, thruplays, p25, p50, p75, p100) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
  ON CONFLICT(ad_id, date) DO UPDATE SET spend=excluded.spend, impressions=excluded.impressions,
  link_clicks=excluded.link_clicks, purchases=excluded.purchases, revenue=excluded.revenue,
  video_3s=excluded.video_3s, thruplays=excluded.thruplays, p25=excluded.p25, p50=excluded.p50,
  p75=excluded.p75, p100=excluded.p100`;

async function runBatches(db, sql, rows, size = 40) {
  for (let i = 0; i < rows.length; i += size) {
    await db.batch(rows.slice(i, i + size).map((r) => db.prepare(sql).bind(...r)));
  }
}

// ---------- the sync steps ----------
async function refreshAccountInfo(env, accountId) {
  const info = await metaGet(env, accountId, { fields: 'name,currency,timezone_name,created_time' });
  await env.DB.prepare('UPDATE accounts SET name=?, currency=?, timezone=? WHERE id=?')
    .bind(info.name || accountId, info.currency || 'USD', info.timezone_name || 'UTC', accountId).run();
  return info;
}

// Full creative details, fetched separately (in batches of 50) because the ads list
// leaves some creative fields out. Adds a 600px thumbnail and full-size image URLs.
async function fetchCreatives(env, accountId, creativeIds) {
  const ids = [...new Set(creativeIds.filter(Boolean))];
  const bodies = await metaBatch(env, ids.map((id) =>
    `${id}?fields=${CREATIVE_FIELDS}&thumbnail_width=600&thumbnail_height=600`));
  const map = {};
  ids.forEach((id, i) => { if (bodies[i] && !bodies[i].error) map[id] = bodies[i]; });

  // Image ads: turn image hashes into full-size image links.
  const hashes = [...new Set(Object.values(map).map((c) => parseCreative(c).image_hash).filter(Boolean))];
  const byHash = {};
  for (let i = 0; i < hashes.length; i += 50) {
    try {
      const imgs = await metaGetAll(env, `${accountId}/adimages`, { hashes: hashes.slice(i, i + 50), fields: 'hash,url,permalink_url' }, 5);
      for (const im of imgs) byHash[im.hash] = im.url || im.permalink_url;
    } catch { /* fall back to other image sources */ }
  }
  return { map, byHash };
}

// Meta returns the Page's profile picture as the "thumbnail" when it can't check the
// Page's privacy (object_type PRIVACY_CHECK_FAIL). Those are never real thumbnails.
function isProfilePic(url) { return /\/t39\.30808-1\//.test(String(url || '')); }

// Ads built from an existing Page post carry no image of their own; the post has it.
// Reading posts needs the Page assigned to the system user and the
// pages_read_engagement permission on the key. Without them this quietly does nothing.
async function fetchPosts(env, storyIds) {
  const ids = [...new Set(storyIds.filter(Boolean))];
  if (!ids.length) return {};
  const bodies = await metaBatch(env, ids.map((id) =>
    `${id}?fields=full_picture,attachments{media_type,target{id}}`));
  const out = {};
  ids.forEach((id, i) => {
    const b = bodies[i];
    if (!b || b.error) return;
    const att = b.attachments && b.attachments.data && b.attachments.data[0];
    const type = att && String(att.media_type || '').toLowerCase();
    out[id] = {
      picture: b.full_picture || null,
      format: type === 'video' ? 'video' : type === 'album' ? 'carousel' : type === 'photo' ? 'image' : null,
      video_id: type === 'video' && att.target ? att.target.id : null
    };
  });
  return out;
}

async function storeAds(env, accountId, ads) {
  const { map, byHash } = await fetchCreatives(env, accountId, ads.map((a) => a.creative && a.creative.id));
  const prepared = ads.map((ad) => {
    const full = (ad.creative && map[ad.creative.id]) || ad.creative || {};
    const p = parseCreative(full);
    const hashImg = p.image_hash && byHash[p.image_hash];
    const thumb = [hashImg, p.image_url, full.thumbnail_url].filter((u) => u && !isProfilePic(u))[0] || null;
    return { ad, full, p, hashImg, thumb };
  });
  const needPost = prepared.filter((x) => !x.thumb || x.p.format === 'other').map((x) => x.full.effective_object_story_id);
  const posts = await fetchPosts(env, needPost);
  const rows = prepared.map(({ ad, full, p, hashImg, thumb }) => {
    const post = posts[full.effective_object_story_id] || {};
    const r = adRow(accountId, { ...ad, creative: full });
    if (p.format === 'other' && post.format) r[10] = post.format; // format
    r[11] = thumb || post.picture || null;                          // thumbnail_url
    r[12] = hashImg || p.image_url || post.picture || thumb;        // image_url
    if (!r[13] && post.video_id) r[13] = post.video_id;             // video_id
    return r;
  });
  await runBatches(env.DB, UPSERT_AD, rows);
}

async function syncAds(env, accountId) {
  const ads = await metaGetAll(env, `${accountId}/ads`, {
    fields: AD_FIELDS, limit: '200', effective_status: LIVE_STATUSES
  });
  await storeAds(env, accountId, ads);
  return ads.length;
}

// Ads that show up in performance data but not in our ads table (e.g. archived ones).
async function fillMissingAds(env, accountId, adIds) {
  if (!adIds.length) return;
  const known = new Set();
  for (let i = 0; i < adIds.length; i += 90) {
    const chunk = adIds.slice(i, i + 90);
    const r = await env.DB.prepare(`SELECT id FROM ads WHERE id IN (${chunk.map(() => '?').join(',')})`).bind(...chunk).all();
    r.results.forEach((x) => known.add(x.id));
  }
  const missing = adIds.filter((id) => !known.has(id));
  if (!missing.length) return;
  const bodies = await metaBatch(env, missing.map((id) => `${id}?fields=${encodeURIComponent(AD_FIELDS)}`));
  const found = bodies.filter((b) => b && !b.error && b.id);
  if (found.length) await storeAds(env, accountId, found);
}

async function syncInsights(env, accountId, since, until) {
  const rows = await metaGetAll(env, `${accountId}/insights`, {
    level: 'ad', time_increment: '1', time_range: { since, until },
    fields: INSIGHT_FIELDS, use_unified_attribution_setting: 'true', limit: '500'
  }, 200);
  const dayRows = rows.map((r) => [
    r.ad_id, accountId, r.date_start,
    Number(r.spend) || 0, Number(r.impressions) || 0, Number(r.inline_link_clicks) || 0,
    pickAction(r.actions, PURCHASE_TYPES), pickAction(r.action_values, PURCHASE_TYPES),
    pickAction(r.actions, ['video_view']), firstVal(r.video_thruplay_watched_actions),
    firstVal(r.video_p25_watched_actions), firstVal(r.video_p50_watched_actions),
    firstVal(r.video_p75_watched_actions), firstVal(r.video_p100_watched_actions)
  ]);
  await runBatches(env.DB, UPSERT_DAY, dayRows);
  await fillMissingAds(env, accountId, [...new Set(rows.map((r) => r.ad_id))]);
  return rows.length;
}

// Called by the Sync button (days=3) and by the 3-hourly auto-sync (days=7, recent
// days keep changing as late conversions come in).
export async function syncAccount(env, accountId, { days = 3 } = {}) {
  try {
    const info = await refreshAccountInfo(env, accountId);
    const today = todayIn(info.timezone_name);
    const adCount = await syncAds(env, accountId);
    const rowCount = await syncInsights(env, accountId, addDays(today, -(days - 1)), today);
    const acct = await env.DB.prepare('SELECT backfilled_until FROM accounts WHERE id=?').bind(accountId).first();
    if (!acct.backfilled_until) {
      await env.DB.prepare('UPDATE accounts SET backfilled_until=? WHERE id=?').bind(addDays(today, -(days - 1)), accountId).run();
    }
    let flagNote = '';
    try { const ev = await evaluateAccount(env, accountId, today); flagNote = ev.added ? `, ${ev.added} new flags` : ''; }
    catch (e) { flagNote = ` · rules check failed: ${e.message}`; }
    const status = `ok · ${adCount} ads, ${rowCount} day-rows${flagNote}`;
    await env.DB.prepare('UPDATE accounts SET last_synced_at=?, last_sync_status=? WHERE id=?')
      .bind(new Date().toISOString(), status, accountId).run();
    return { ok: true, status };
  } catch (e) {
    const status = `error · ${e.message}`.slice(0, 300);
    await env.DB.prepare('UPDATE accounts SET last_sync_status=? WHERE id=?').bind(status, accountId).run();
    return { ok: false, status };
  }
}

// Imports older history 30 days at a time, until the account's start (or Meta's limit).
export async function backfillStep(env, accountId) {
  const acct = await env.DB.prepare('SELECT * FROM accounts WHERE id=?').bind(accountId).first();
  if (!acct || acct.backfill_done || !acct.backfilled_until) return { done: !!(acct && acct.backfill_done) };
  const info = await metaGet(env, accountId, { fields: 'created_time,timezone_name' });
  const today = todayIn(info.timezone_name);
  const created = (info.created_time || '').slice(0, 10);
  let floor = addDays(today, -MAX_HISTORY_DAYS);
  if (created && created > floor) floor = created;

  const until = addDays(acct.backfilled_until, -1);
  if (until < floor) {
    await env.DB.prepare('UPDATE accounts SET backfill_done=1 WHERE id=?').bind(accountId).run();
    return { done: true };
  }
  let since = addDays(until, -29);
  if (since < floor) since = floor;
  await syncInsights(env, accountId, since, until);
  await env.DB.prepare('UPDATE accounts SET backfilled_until=? WHERE id=?').bind(since, accountId).run();
  return { done: false, since, until };
}
