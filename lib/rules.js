// Rules & KPIs: after every sync, each live ad (and each live campaign, for budget rules)
// is checked against the account's rules. Anything that matches becomes a flag on the
// Action list. Nothing is ever switched off or changed in Meta automatically.

export const DEFAULT_SETTINGS = {
  target_cpa: 6, breakeven_roas: 1.6, target_roas: 2.2,
  proven_min_spend: 200, test_prefix: '[TEST]', scale_prefix: '[SCALE]', campaign_kinds: {}
};

export const ACTIONS = {
  turn_off: { label: 'Turn off', tone: 'bad', who: 'Media buyer' },
  cut_budget: { label: 'Cut budget 20%', tone: 'bad', who: 'Media buyer' },
  raise_budget: { label: 'Raise budget 20%', tone: 'good', who: 'Media buyer' },
  winner: { label: 'Winner: move to Scaling', tone: 'good', who: 'Media buyer' },
  rework_hook: { label: 'Weak hook: rework first 3 sec', tone: 'warn', who: 'Creative team' },
  weak_body: { label: 'Weak body or offer', tone: 'warn', who: 'Creative team' },
  review: { label: 'Review', tone: 'warn', who: 'Media buyer' }
};

// m = metric, op, v = value, u = unit: abs | x_cpa | x_roas | x_be | pct
const c = (m, op, v, u = 'abs') => ({ m, op, v, u });
export const DEFAULT_RULES = [
  { kind: 'testing', rule: { level: 'ad', window: 'lifetime', conds: [c('spend', '>=', 2.5, 'x_cpa'), c('purchases', '=', 0)], action: 'turn_off' } },
  { kind: 'testing', rule: { level: 'ad', window: 'lifetime', conds: [c('spend', '>=', 2.5, 'x_cpa'), c('cpa', '>=', 1.5, 'x_cpa')], action: 'turn_off' } },
  { kind: 'testing', rule: { level: 'ad', window: 'lifetime', conds: [c('impressions', '>=', 3000), c('hook', '<', 20, 'pct')], action: 'rework_hook' } },
  { kind: 'testing', rule: { level: 'ad', window: 'lifetime', conds: [c('hook', '>=', 30, 'pct'), c('ctr', '<', 0.8, 'pct')], action: 'weak_body' } },
  { kind: 'testing', rule: { level: 'ad', window: 'lifetime', conds: [c('purchases', '>=', 3), c('cpa', '<=', 1, 'x_cpa')], action: 'winner' } },
  { kind: 'scaling', rule: { level: 'campaign', window: '3d', conds: [c('roas', '>=', 1, 'x_roas'), c('purchases', '>=', 5)], action: 'raise_budget', hold_hours: 48 } },
  { kind: 'scaling', rule: { level: 'campaign', window: '3d', conds: [c('roas', '<', 1, 'x_be'), c('spend', '>=', 3, 'x_cpa')], action: 'cut_budget', hold_hours: 48 } },
  { kind: 'scaling', rule: { level: 'ad', window: '7d', conds: [c('roas', '<', 1, 'x_be'), c('spend', '>=', 3, 'x_cpa')], action: 'turn_off' } }
];

export const METRICS = {
  spend: { label: 'Spend', money: true },
  purchases: { label: 'Purchases' },
  cpa: { label: 'CPA', money: true },
  roas: { label: 'ROAS', ratio: true },
  impressions: { label: 'Impressions' },
  ctr: { label: 'Link CTR', rate: true },
  hook: { label: 'Hook rate', rate: true, video: true },
  hold: { label: 'Hold rate', rate: true, video: true }
};

export async function getAccountSettings(env, account) {
  const r = await env.DB.prepare('SELECT settings FROM account_settings WHERE account_id = ?').bind(account).first();
  let s = {};
  try { s = r ? JSON.parse(r.settings) : {}; } catch { s = {}; }
  return { ...DEFAULT_SETTINGS, ...s, campaign_kinds: { ...(s.campaign_kinds || {}) } };
}

export async function saveAccountSettings(env, account, s) {
  await env.DB.prepare('INSERT INTO account_settings (account_id, settings) VALUES (?, ?) ON CONFLICT(account_id) DO UPDATE SET settings = excluded.settings')
    .bind(account, JSON.stringify(s)).run();
}

export async function getRules(env, account) {
  let r = await env.DB.prepare('SELECT * FROM rules WHERE account_id = ? ORDER BY kind DESC, position, id').bind(account).all();
  if (!r.results.length) {
    let pos = 0;
    for (const d of DEFAULT_RULES) {
      await env.DB.prepare('INSERT INTO rules (account_id, kind, position, enabled, rule) VALUES (?,?,?,1,?)').bind(account, d.kind, pos++, JSON.stringify(d.rule)).run();
    }
    r = await env.DB.prepare('SELECT * FROM rules WHERE account_id = ? ORDER BY kind DESC, position, id').bind(account).all();
  }
  return r.results.map((x) => ({ ...x, rule: JSON.parse(x.rule) }));
}

// ---------- reading a rule ----------
function threshold(cond, s) {
  const v = Number(cond.v);
  if (cond.u === 'x_cpa') return v * s.target_cpa;
  if (cond.u === 'x_roas') return v * s.target_roas;
  if (cond.u === 'x_be') return v * s.breakeven_roas;
  if (cond.u === 'pct') return v / 100;
  return v;
}
function metricValue(m, t) {
  switch (m) {
    case 'spend': return t.spend;
    case 'purchases': return t.purchases;
    case 'impressions': return t.impressions;
    case 'cpa': return t.purchases ? t.spend / t.purchases : null;
    case 'roas': return t.spend ? t.revenue / t.spend : null;
    case 'ctr': return t.impressions ? t.link_clicks / t.impressions : null;
    case 'hook': return t.impressions && t.video_3s ? t.video_3s / t.impressions : null;
    case 'hold': return t.impressions && t.video_3s ? t.thruplays / t.impressions : null;
    default: return null;
  }
}
const OPS = { '>=': (a, b) => a >= b, '>': (a, b) => a > b, '<=': (a, b) => a <= b, '<': (a, b) => a < b, '=': (a, b) => a === b };

function fmt(m, v, cur) {
  if (v == null) return '—';
  if (v === Infinity) return 'no purchases yet';
  const d = METRICS[m] || {};
  if (d.money) return `${cur ? cur + ' ' : ''}${v.toFixed(2)}`;
  if (d.ratio) return v.toFixed(2) + 'x';
  if (d.rate) return (v * 100).toFixed(1) + '%';
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

export function describeCond(cond, s, cur) {
  const d = METRICS[cond.m] || { label: cond.m };
  const unit = { x_cpa: ' × target CPA', x_roas: ' × target ROAS', x_be: ' × break-even ROAS', pct: '%', abs: '' }[cond.u || 'abs'];
  const th = threshold(cond, s);
  const extra = ['x_cpa', 'x_roas', 'x_be'].includes(cond.u) ? ` (${fmt(cond.m === 'roas' ? 'roas' : 'spend', th, cond.m === 'roas' ? '' : cur)})` : '';
  return `${d.label} ${cond.op === '=' ? '=' : cond.op.replace('>=', '≥').replace('<=', '≤')} ${cond.v}${unit}${extra}`;
}

// Returns null when the rule doesn't match, or the reason text when it does.
export function matchRule(rule, totals, s, { isVideo = true, cur = '' } = {}) {
  const parts = [];
  for (const cond of rule.conds || []) {
    if (METRICS[cond.m] && METRICS[cond.m].video && !isVideo) return null;
    const val = metricValue(cond.m, totals);
    if (val == null) return null;
    const th = threshold(cond, s);
    if (!OPS[cond.op] || !OPS[cond.op](val, th)) return null;
    const sym = { '>=': '≥', '<=': '≤' }[cond.op] || cond.op;
    parts.push(`${METRICS[cond.m] ? METRICS[cond.m].label : cond.m} ${fmt(cond.m, val, cur)} (rule: ${sym} ${fmt(cond.m, th, cur)})`);
  }
  return parts.length ? parts.join(' · ') : null;
}

// ---------- the check that runs after each sync ----------
const SUMS = 'SUM(spend) AS spend, SUM(impressions) AS impressions, SUM(link_clicks) AS link_clicks, SUM(purchases) AS purchases, SUM(revenue) AS revenue, SUM(video_3s) AS video_3s, SUM(thruplays) AS thruplays';

function campaignKind(name, id, s, standing) {
  if (s.campaign_kinds[id]) return s.campaign_kinds[id];
  if (standing.has(id)) return 'testing';
  const n = String(name || '').toUpperCase();
  if (s.test_prefix && n.startsWith(String(s.test_prefix).toUpperCase())) return 'testing';
  if (s.scale_prefix && n.startsWith(String(s.scale_prefix).toUpperCase())) return 'scaling';
  return null;
}

function windowStart(win, today) {
  const days = { '3d': 3, '7d': 7, '14d': 14 }[win];
  if (!days) return null;
  const d = new Date(today + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() - (days - 1));
  return d.toISOString().slice(0, 10);
}

export async function evaluateAccount(env, account, today) {
  const s = await getAccountSettings(env, account);
  const rules = (await getRules(env, account)).filter((r) => r.enabled);
  const acct = await env.DB.prepare('SELECT currency FROM accounts WHERE id = ?').bind(account).first();
  const cur = (acct && acct.currency) || '';
  const tpl = await env.DB.prepare("SELECT settings FROM templates WHERE account_id = ? AND kind = 'testing'").bind(account).all();
  const standing = new Set(tpl.results.map((t) => { try { return JSON.parse(t.settings).testing_campaign_id; } catch { return null; } }).filter(Boolean));

  const ads = (await env.DB.prepare("SELECT id, name, campaign_id, campaign_name, effective_status, format, video_id, post_id, updated_at FROM ads WHERE account_id = ?").bind(account).all()).results;
  // Only ads Meta reported as live in the last two days (older rows may be stale).
  const fresh = new Date(Date.now() - 2 * 86400e3).toISOString();
  const live = ads.filter((a) => a.effective_status === 'ACTIVE' && (!a.updated_at || a.updated_at >= fresh));
  const liveIds = new Set(live.map((a) => a.id));
  const liveCampaigns = new Map();
  live.forEach((a) => { if (a.campaign_id) liveCampaigns.set(a.campaign_id, a.campaign_name); });

  const found = [];
  const totalsCache = {};
  const adTotals = async (win) => {
    const key = 'ad:' + win;
    if (!totalsCache[key]) {
      const since = windowStart(win, today);
      const r = await env.DB.prepare(`SELECT ad_id AS id, ${SUMS} FROM daily WHERE account_id = ? ${since ? 'AND date >= ?' : ''} GROUP BY ad_id`)
        .bind(...(since ? [account, since] : [account])).all();
      totalsCache[key] = new Map(r.results.map((x) => [x.id, x]));
    }
    return totalsCache[key];
  };
  const campTotals = async (win) => {
    const key = 'camp:' + win;
    if (!totalsCache[key]) {
      const since = windowStart(win, today);
      const r = await env.DB.prepare(`SELECT a.campaign_id AS id, ${SUMS} FROM daily d JOIN ads a ON a.id = d.ad_id WHERE d.account_id = ? ${since ? 'AND d.date >= ?' : ''} GROUP BY a.campaign_id`)
        .bind(...(since ? [account, since] : [account])).all();
      totalsCache[key] = new Map(r.results.map((x) => [x.id, x]));
    }
    return totalsCache[key];
  };

  for (const r of rules) {
    const rule = r.rule;
    if (rule.level === 'campaign') {
      const t = await campTotals(rule.window);
      for (const [cid, cname] of liveCampaigns) {
        if (campaignKind(cname, cid, s, standing) !== r.kind) continue;
        const tot = t.get(cid);
        if (!tot) continue;
        const why = matchRule(rule, tot, s, { cur });
        if (why) found.push({ r, type: 'campaign', id: cid, name: cname, campaign: cname, why });
      }
    } else {
      const t = await adTotals(rule.window);
      for (const a of live) {
        if (campaignKind(a.campaign_name, a.campaign_id, s, standing) !== r.kind) continue;
        const tot = t.get(a.id);
        if (!tot) continue;
        const why = matchRule(rule, tot, s, { cur, isVideo: a.format === 'video' || !!a.video_id });
        if (why) found.push({ r, type: 'ad', id: a.id, name: a.name, campaign: a.campaign_name, post: a.post_id, why });
      }
    }
  }

  const now = new Date().toISOString();
  const open = (await env.DB.prepare("SELECT * FROM flags WHERE account_id = ? AND status = 'open'").bind(account).all()).results;
  const openKey = new Map(open.map((f) => [`${f.rule_id}:${f.object_id}`, f]));
  const seen = new Set();
  let added = 0;
  for (const f of found) {
    const key = `${f.r.id}:${f.id}`;
    seen.add(key);
    const prev = openKey.get(key);
    const label = ACTIONS[f.r.rule.action] ? ACTIONS[f.r.rule.action].label : f.r.rule.action;
    if (prev) {
      await env.DB.prepare('UPDATE flags SET reason = ?, updated_at = ? WHERE id = ?').bind(f.why, now, prev.id).run();
      continue;
    }
    // Ignored with a reason: don't raise the same flag on the same ad again.
    // Marked done in the last day: give Meta time to show the change.
    const past = await env.DB.prepare("SELECT status, resolved_at FROM flags WHERE account_id = ? AND rule_id = ? AND object_id = ? AND status IN ('ignored','done') ORDER BY id DESC LIMIT 1")
      .bind(account, f.r.id, f.id).first();
    if (past && (past.status === 'ignored' || past.resolved_at >= new Date(Date.now() - 86400e3).toISOString())) continue;
    if (f.r.rule.hold_hours) {
      // After a budget change has been marked done, wait before suggesting another one.
      const since = new Date(Date.now() - f.r.rule.hold_hours * 3600e3).toISOString();
      const recent = await env.DB.prepare("SELECT id FROM flags WHERE account_id = ? AND object_id = ? AND action IN ('raise_budget','cut_budget') AND status = 'done' AND resolved_at >= ?")
        .bind(account, f.id, since).first();
      if (recent) continue;
    }
    await env.DB.prepare(`INSERT INTO flags (account_id, rule_id, object_type, object_id, object_name, campaign_name, campaign_kind, action, label, reason, post_id, status, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?, 'open', ?, ?)`)
      .bind(account, f.r.id, f.type, f.id, f.name, f.campaign, f.r.kind, f.r.rule.action, label, f.why, f.post || null, now, now).run();
    added++;
  }
  // Open flags that no longer apply: the ad or campaign was paused in Meta, or the numbers moved on.
  for (const f of open) {
    if (seen.has(`${f.rule_id}:${f.object_id}`)) continue;
    const stillLive = f.object_type === 'ad' ? liveIds.has(f.object_id) : liveCampaigns.has(f.object_id);
    const note = stillLive ? 'Cleared: no longer true after the latest data' : 'Cleared: paused in Meta';
    await env.DB.prepare("UPDATE flags SET status = 'cleared', note = ?, resolved_at = ?, resolved_by = 'system' WHERE id = ?").bind(note, now, f.id).run();
  }
  return { flags: found.length, added };
}
