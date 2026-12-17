// One creative: details, totals for the range, and its day-by-day numbers.
import { json, bad, isYmd } from '../../../lib/http.js';
import { canAccount } from '../../../lib/access.js';

export async function onRequestGet({ request, env, params, data }) {
  const id = String(params.id || '');
  const u = new URL(request.url);
  const since = u.searchParams.get('since');
  const until = u.searchParams.get('until');
  if (!/^\d{5,25}$/.test(id) || !isYmd(since) || !isYmd(until)) return bad('Bad ad or dates');

  const ad = await env.DB.prepare(`SELECT a.*, c.name AS account_name, c.currency, c.timezone FROM ads a
    JOIN accounts c ON c.id = a.account_id WHERE a.id = ? AND c.enabled = 1`).bind(id).first();
  if (ad && !canAccount(data.user, ad.account_id)) return bad('No access to that ad account', 403);
  if (!ad) return bad('Creative not found', 404);

  const [days, tot, tags] = await env.DB.batch([
    env.DB.prepare('SELECT * FROM daily WHERE ad_id = ? AND date BETWEEN ? AND ? ORDER BY date').bind(id, since, until),
    env.DB.prepare(`SELECT SUM(spend) AS spend, SUM(impressions) AS impressions, SUM(link_clicks) AS link_clicks,
      SUM(purchases) AS purchases, SUM(revenue) AS revenue, SUM(video_3s) AS video_3s, SUM(thruplays) AS thruplays,
      SUM(p25) AS p25, SUM(p50) AS p50, SUM(p75) AS p75, SUM(p100) AS p100
      FROM daily WHERE ad_id = ? AND date BETWEEN ? AND ?`).bind(id, since, until),
    env.DB.prepare('SELECT tag FROM tags WHERE ad_id = ?').bind(id)
  ]);

  return json({ ad, totals: tot.results[0], days: days.results, tags: tags.results.map((t) => t.tag) });
}

// Add or remove a manual tag: { tag, remove: true|false }
export async function onRequestPost({ request, env, params, data }) {
  const id = String(params.id || '');
  if (!/^\d{5,25}$/.test(id)) return bad('Bad ad');
  const owner = await env.DB.prepare('SELECT account_id FROM ads WHERE id = ?').bind(id).first();
  if (!owner || !canAccount(data.user, owner.account_id)) return bad('No access to that ad', 403);
  const body = await request.json().catch(() => ({}));
  const tag = String(body.tag || '').trim().slice(0, 60);
  if (!tag) return bad('Empty tag');
  const sql = body.remove ? 'DELETE FROM tags WHERE ad_id = ? AND tag = ?' : 'INSERT OR IGNORE INTO tags (ad_id, tag) VALUES (?, ?)';
  await env.DB.prepare(sql).bind(id, tag).run();
  return json({ ok: true });
}
