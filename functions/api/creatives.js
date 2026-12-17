// Every creative with delivery in the chosen date range, with summed metrics,
// plus account totals for the range and the period before it.
import { json, bad, isYmd, isAccountId } from '../../lib/http.js';
import { addDays } from '../../lib/sync.js';
import { canAccount } from '../../lib/access.js';

const SUMS = `SUM(spend) AS spend, SUM(impressions) AS impressions, SUM(link_clicks) AS link_clicks,
  SUM(purchases) AS purchases, SUM(revenue) AS revenue, SUM(video_3s) AS video_3s, SUM(thruplays) AS thruplays`;

function daysBetween(a, b) {
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000) + 1;
}

export async function onRequestGet({ request, env, data }) {
  const u = new URL(request.url);
  const account = u.searchParams.get('account');
  const since = u.searchParams.get('since');
  const until = u.searchParams.get('until');
  if (!isAccountId(account) || !isYmd(since) || !isYmd(until) || since > until) return bad('Bad account or dates');

  if (!canAccount(data.user, account)) return bad('No access to that ad account', 403);
  const acct = await env.DB.prepare('SELECT * FROM accounts WHERE id = ? AND enabled = 1').bind(account).first();
  if (!acct) return bad('Unknown account', 404);

  const len = daysBetween(since, until);
  const prevUntil = addDays(since, -1);
  const prevSince = addDays(since, -len);

  const [ads, cur, prev, first] = await env.DB.batch([
    env.DB.prepare(`SELECT a.id, a.name, a.status, a.effective_status, a.format, a.thumbnail_url, a.image_url, a.video_id, a.post_id,
        a.campaign_name, a.adset_name, s.* FROM
        (SELECT ad_id, ${SUMS} FROM daily WHERE account_id = ? AND date BETWEEN ? AND ? GROUP BY ad_id) s
        LEFT JOIN ads a ON a.id = s.ad_id
        WHERE s.impressions > 0 ORDER BY s.spend DESC`).bind(account, since, until),
    env.DB.prepare(`SELECT ${SUMS} FROM daily WHERE account_id = ? AND date BETWEEN ? AND ?`).bind(account, since, until),
    env.DB.prepare(`SELECT ${SUMS} FROM daily WHERE account_id = ? AND date BETWEEN ? AND ?`).bind(account, prevSince, prevUntil),
    env.DB.prepare('SELECT MIN(date) AS d FROM daily WHERE account_id = ?').bind(account)
  ]);

  // The Page most of this account's ads run from: used as the picture when an ad has none.
  const pg = await env.DB.prepare(`SELECT substr(post_id, 1, instr(post_id, '_') - 1) AS p, COUNT(*) AS c FROM ads
    WHERE account_id = ? AND instr(post_id, '_') > 1 GROUP BY p ORDER BY c DESC LIMIT 1`).bind(account).first();
  const tags = await env.DB.prepare(`SELECT t.ad_id, t.tag FROM tags t JOIN ads a ON a.id = t.ad_id WHERE a.account_id = ?`).bind(account).all();
  const tagMap = {};
  for (const t of tags.results) (tagMap[t.ad_id] ||= []).push(t.tag);

  return json({
    account: acct,
    range: { since, until, prevSince, prevUntil, firstDate: first.results[0] && first.results[0].d },
    default_page: pg ? pg.p : null,
    totals: cur.results[0],
    previous: prev.results[0],
    ads: ads.results.map((a) => ({ ...a, id: a.id || a.ad_id, name: a.name || `Ad ${a.ad_id}`, tags: tagMap[a.ad_id] || [] }))
  });
}
