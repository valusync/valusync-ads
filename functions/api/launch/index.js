// Saves a launch plan after checking it. Nothing goes to Meta until the browser
// calls /api/launch/<id> to run it.
import { json, bad, isAccountId } from '../../../lib/http.js';
import { canAccount } from '../../../lib/access.js';
import { checkPlan } from '../../../lib/launch.js';

export async function onRequestPost({ request, env, data }) {
  const b = await request.json().catch(() => ({}));
  const plan = b.plan || {};
  if (!isAccountId(b.account) || !canAccount(data.user, b.account)) return bad('No access to that ad account', 403);
  if (!['standing', 'new', 'existing_campaign', 'existing_adset'].includes(plan.target)) return bad('Choose where the ads go');
  plan.adsets = plan.target === 'existing_adset' ? 'existing' : plan.adsets === 'single' ? 'single' : 'per_ad';
  const acct = await env.DB.prepare('SELECT * FROM accounts WHERE id = ?').bind(b.account).first();
  if (!acct) return bad('Unknown ad account', 404);
  const errors = checkPlan(plan, acct);
  if (errors.length || b.check_only) return json({ ok: !errors.length, errors });
  if (!env.META_TOKEN) return bad('Setup needed: META_TOKEN is not set', 500);
  const r = await env.DB.prepare('INSERT INTO launches (account_id, created_by, created_at, status, plan, state) VALUES (?,?,?,?,?,?)')
    .bind(b.account, data.user.email, new Date().toISOString(), 'ready', JSON.stringify(plan), '{}').run();
  return json({ ok: true, id: r.meta.last_row_id });
}
