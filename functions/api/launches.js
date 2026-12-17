// Launch history for one ad account.
import { json, bad, isAccountId } from '../../lib/http.js';
import { canAccount } from '../../lib/access.js';

export async function onRequestGet({ request, env, data }) {
  const account = new URL(request.url).searchParams.get('account');
  if (!isAccountId(account) || !canAccount(data.user, account)) return bad('No access to that ad account', 403);
  const r = await env.DB.prepare('SELECT id, created_by, created_at, status, summary, plan, state FROM launches WHERE account_id = ? ORDER BY id DESC LIMIT 100').bind(account).all();
  return json({
    launches: r.results.map((l) => {
      const plan = JSON.parse(l.plan); const st = JSON.parse(l.state || '{}');
      const items = st.items || [];
      return {
        id: l.id, created_by: l.created_by, created_at: l.created_at, status: l.status,
        summary: String(l.summary || '').startsWith('lock:') ? null : l.summary,
        target: plan.target, campaign_id: st.campaign_id || null, campaign_name: st.campaign_name || null,
        ads: plan.ads.length, done: items.filter((x) => x.status === 'done').length,
        failed: items.filter((x) => x.status === 'error').length, error: st.error || null
      };
    })
  });
}
