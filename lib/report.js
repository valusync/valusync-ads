// Weekly reports: a snapshot of one ad account's numbers for a date range, stored with
// the report so it doesn't change after it's presented (unless someone presses Refresh).

const SUMS = `SUM(spend) AS spend, SUM(impressions) AS impressions, SUM(link_clicks) AS link_clicks,
  SUM(purchases) AS purchases, SUM(revenue) AS revenue, SUM(video_3s) AS video_3s, SUM(thruplays) AS thruplays`;

function addDays(ymd, n) {
  const d = new Date(ymd + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}
const daysBetween = (a, b) => Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000) + 1;

export async function buildSnapshot(env, account, since, until) {
  const len = daysBetween(since, until);
  const prevUntil = addDays(since, -1);
  const prevSince = addDays(since, -len);
  const trendSince = addDays(until, -27);

  const [acct, cur, prev, daily, ads, prevAds, flags, openFlags, launches, settings] = await env.DB.batch([
    env.DB.prepare('SELECT id, name, currency, timezone FROM accounts WHERE id = ?').bind(account),
    env.DB.prepare(`SELECT ${SUMS} FROM daily WHERE account_id = ? AND date BETWEEN ? AND ?`).bind(account, since, until),
    env.DB.prepare(`SELECT ${SUMS} FROM daily WHERE account_id = ? AND date BETWEEN ? AND ?`).bind(account, prevSince, prevUntil),
    env.DB.prepare(`SELECT date, ${SUMS} FROM daily WHERE account_id = ? AND date BETWEEN ? AND ? GROUP BY date ORDER BY date`).bind(account, trendSince, until),
    env.DB.prepare(`SELECT a.id, a.name, a.format, a.video_id, a.thumbnail_url, a.post_id, a.campaign_name, a.effective_status, a.created_time, s.*
      FROM (SELECT ad_id, ${SUMS} FROM daily WHERE account_id = ? AND date BETWEEN ? AND ? GROUP BY ad_id) s
      LEFT JOIN ads a ON a.id = s.ad_id WHERE s.impressions > 0 ORDER BY s.spend DESC LIMIT 300`).bind(account, since, until),
    env.DB.prepare(`SELECT ad_id, SUM(spend) AS spend, SUM(revenue) AS revenue FROM daily WHERE account_id = ? AND date BETWEEN ? AND ? GROUP BY ad_id`).bind(account, prevSince, prevUntil),
    env.DB.prepare(`SELECT id, object_type, object_id, object_name, campaign_name, campaign_kind, action, label, reason, status, note, resolved_at, resolved_by
      FROM flags WHERE account_id = ? AND status IN ('done', 'ignored') AND substr(resolved_at, 1, 10) BETWEEN ? AND ? ORDER BY resolved_at`).bind(account, since, addDays(until, 1)),
    env.DB.prepare(`SELECT action, COUNT(*) AS n FROM flags WHERE account_id = ? AND status = 'open' GROUP BY action`).bind(account),
    env.DB.prepare(`SELECT id, created_by, created_at, status, plan, state FROM launches WHERE account_id = ? AND substr(created_at, 1, 10) BETWEEN ? AND ? ORDER BY id`).bind(account, since, addDays(until, 1)),
    env.DB.prepare('SELECT settings FROM account_settings WHERE account_id = ?').bind(account)
  ]);

  const pageCount = {};
  for (const a of ads.results) {
    const p = String(a.post_id || '').split('_')[0];
    if (/^\d{5,}$/.test(p)) pageCount[p] = (pageCount[p] || 0) + 1;
  }
  const defaultPage = Object.entries(pageCount).sort((x, y) => y[1] - x[1])[0]?.[0] || null;
  const prevMap = Object.fromEntries(prevAds.results.map((r) => [r.ad_id, r]));

  const perf = Object.fromEntries(ads.results.map((a) => [a.ad_id, a]));
  const launched = launches.results.map((l) => {
    const plan = JSON.parse(l.plan || '{}');
    const st = JSON.parse(l.state || '{}');
    const items = (plan.ads || []).map((ad, i) => {
      const it = (st.items || [])[i] || {};
      const p = it.ad_id ? perf[it.ad_id] : null;
      return { name: ad.name, ad_id: it.ad_id || null, ok: it.status === 'done', spend: p ? p.spend : 0, revenue: p ? p.revenue : 0, purchases: p ? p.purchases : 0 };
    });
    return { id: l.id, created_at: l.created_at, created_by: l.created_by, campaign: st.campaign_name || null, target: plan.target, items };
  });

  let targets = {};
  try { targets = settings.results[0] ? JSON.parse(settings.results[0].settings) : {}; } catch { targets = {}; }

  return {
    built_at: new Date().toISOString(),
    account: acct.results[0] || { id: account },
    range: { since, until, prevSince, prevUntil, trendSince },
    totals: cur.results[0] || {},
    previous: prev.results[0] || {},
    daily: daily.results,
    default_page: defaultPage,
    ads: ads.results.map((a) => ({
      id: a.id || a.ad_id, name: a.name || `Ad ${a.ad_id}`, format: a.format, video: !!a.video_id || a.format === 'video',
      thumb: a.thumbnail_url, post_id: a.post_id, campaign: a.campaign_name, status: a.effective_status,
      spend: a.spend, revenue: a.revenue, purchases: a.purchases, impressions: a.impressions, link_clicks: a.link_clicks,
      video_3s: a.video_3s, thruplays: a.thruplays,
      prev_spend: prevMap[a.ad_id] ? prevMap[a.ad_id].spend : 0, prev_revenue: prevMap[a.ad_id] ? prevMap[a.ad_id].revenue : 0
    })),
    flags: flags.results,
    open_flags: Object.fromEntries(openFlags.results.map((r) => [r.action, r.n])),
    launches: launched,
    targets: { target_cpa: targets.target_cpa ?? null, target_roas: targets.target_roas ?? null, breakeven_roas: targets.breakeven_roas ?? null }
  };
}

// The last full Monday-to-Sunday week in the account's time zone.
export function lastWeek(tz) {
  let today;
  try { today = new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'UTC' }).format(new Date()); } catch { today = new Date().toISOString().slice(0, 10); }
  const dow = (new Date(today + 'T00:00:00Z').getUTCDay() + 6) % 7; // Monday = 0
  const until = addDays(today, -dow - 1);
  return { since: addDays(until, -6), until };
}
