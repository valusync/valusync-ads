// The account's best primary texts: enough spend to trust, ranked by ROAS.
import { json, bad, isAccountId } from '../../lib/http.js';
import { canAccount } from '../../lib/access.js';
import { getAccountSettings } from '../../lib/rules.js';

export async function onRequestGet({ request, env, data }) {
  const account = new URL(request.url).searchParams.get('account');
  if (!isAccountId(account) || !canAccount(data.user, account)) return bad('No access to that ad account', 403);
  const s = await getAccountSettings(env, account);
  const r = await env.DB.prepare(`
    SELECT a.body AS body,
      (SELECT a2.title FROM ads a2 JOIN daily d2 ON d2.ad_id = a2.id WHERE a2.account_id = ?1 AND a2.body = a.body AND a2.title IS NOT NULL
        GROUP BY a2.title ORDER BY SUM(d2.spend) DESC LIMIT 1) AS title,
      SUM(d.spend) AS spend, SUM(d.revenue) AS revenue, SUM(d.purchases) AS purchases, COUNT(DISTINCT a.id) AS ads
    FROM ads a JOIN daily d ON d.ad_id = a.id
    WHERE a.account_id = ?1 AND a.body IS NOT NULL AND TRIM(a.body) <> ''
    GROUP BY a.body HAVING SUM(d.spend) >= ?2
    ORDER BY SUM(d.revenue) / SUM(d.spend) DESC LIMIT 3`).bind(account, Number(s.proven_min_spend) || 0).all();
  return json({ min_spend: s.proven_min_spend, copies: r.results.map((x) => ({ ...x, roas: x.spend ? x.revenue / x.spend : null })) });
}
