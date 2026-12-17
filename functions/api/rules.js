// Rules & KPIs for one ad account: targets, campaign types and the rules themselves.
import { json, bad, isAccountId } from '../../lib/http.js';
import { canAccount } from '../../lib/access.js';
import { getAccountSettings, saveAccountSettings, getRules, evaluateAccount, ACTIONS, METRICS, DEFAULT_SETTINGS } from '../../lib/rules.js';
import { todayIn } from '../../lib/sync.js';

const OPS = ['>=', '>', '<=', '<', '='];
const UNITS = ['abs', 'x_cpa', 'x_roas', 'x_be', 'pct'];
const WINDOWS = ['lifetime', '3d', '7d', '14d'];

function cleanRule(r) {
  const conds = (Array.isArray(r.conds) ? r.conds : []).slice(0, 6)
    .filter((c) => METRICS[c.m] && OPS.includes(c.op) && UNITS.includes(c.u || 'abs') && isFinite(Number(c.v)))
    .map((c) => ({ m: c.m, op: c.op, v: Number(c.v), u: c.u || 'abs' }));
  if (!conds.length || !ACTIONS[r.action]) return null;
  return {
    level: r.level === 'campaign' ? 'campaign' : 'ad', window: WINDOWS.includes(r.window) ? r.window : 'lifetime',
    conds, action: r.action, ...(r.hold_hours ? { hold_hours: Math.min(168, Number(r.hold_hours) || 0) } : {})
  };
}

async function payload(env, account) {
  const settings = await getAccountSettings(env, account);
  const rules = await getRules(env, account);
  const camps = await env.DB.prepare(`SELECT campaign_id AS id, campaign_name AS name, MAX(CASE WHEN effective_status = 'ACTIVE' THEN 1 ELSE 0 END) AS live
    FROM ads WHERE account_id = ? AND campaign_id IS NOT NULL GROUP BY campaign_id ORDER BY live DESC, name`).bind(account).all();
  return { settings, rules, campaigns: camps.results, actions: ACTIONS, metrics: METRICS };
}

export async function onRequestGet({ request, env, data }) {
  const account = new URL(request.url).searchParams.get('account');
  if (!isAccountId(account) || !canAccount(data.user, account)) return bad('No access to that ad account', 403);
  return json(await payload(env, account));
}

export async function onRequestPost({ request, env, data }) {
  const b = await request.json().catch(() => ({}));
  const account = b.account;
  if (!isAccountId(account) || !canAccount(data.user, account)) return bad('No access to that ad account', 403);
  if (b.settings) {
    const cur = await getAccountSettings(env, account);
    const s = { ...cur };
    for (const k of ['target_cpa', 'breakeven_roas', 'target_roas', 'proven_min_spend']) {
      if (b.settings[k] != null) { const v = Number(b.settings[k]); if (!(v >= 0)) return bad(`${k.replace(/_/g, ' ')} must be a number`); s[k] = v; }
    }
    for (const k of ['test_prefix', 'scale_prefix']) if (b.settings[k] != null) s[k] = String(b.settings[k]).slice(0, 30);
    if (b.settings.campaign_kinds && typeof b.settings.campaign_kinds === 'object') {
      s.campaign_kinds = {};
      for (const [id, kind] of Object.entries(b.settings.campaign_kinds)) if (/^\d+$/.test(id) && ['testing', 'scaling'].includes(kind)) s.campaign_kinds[id] = kind;
    }
    await saveAccountSettings(env, account, { ...DEFAULT_SETTINGS, ...s });
  }
  if (b.rule) {
    const kind = b.rule.kind === 'scaling' ? 'scaling' : 'testing';
    if (b.rule.delete) {
      await env.DB.prepare('DELETE FROM rules WHERE id = ? AND account_id = ?').bind(Number(b.rule.id), account).run();
    } else {
      const rule = cleanRule(b.rule.rule || {});
      if (!rule) return bad('A rule needs at least one complete condition and an action');
      if (b.rule.id) {
        await env.DB.prepare('UPDATE rules SET rule = ?, enabled = ?, kind = ? WHERE id = ? AND account_id = ?')
          .bind(JSON.stringify(rule), b.rule.enabled === false ? 0 : 1, kind, Number(b.rule.id), account).run();
      } else {
        const pos = await env.DB.prepare('SELECT COALESCE(MAX(position), 0) + 1 AS p FROM rules WHERE account_id = ?').bind(account).first();
        await env.DB.prepare('INSERT INTO rules (account_id, kind, position, enabled, rule) VALUES (?,?,?,?,?)')
          .bind(account, kind, pos.p, b.rule.enabled === false ? 0 : 1, JSON.stringify(rule)).run();
      }
    }
  }
  const acct = await env.DB.prepare('SELECT timezone FROM accounts WHERE id = ?').bind(account).first();
  await evaluateAccount(env, account, todayIn(acct && acct.timezone));
  return json({ ok: true, ...(await payload(env, account)) });
}
