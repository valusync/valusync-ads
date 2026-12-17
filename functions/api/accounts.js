// Lists ad accounts; admins can add or switch accounts on and off.
import { json, bad, isAccountId } from '../../lib/http.js';
import { canAccount } from '../../lib/access.js';

export async function onRequestGet({ env, data }) {
  const where = data.user.admin ? '' : 'WHERE enabled = 1';
  const r = await env.DB.prepare(`SELECT a.*, (SELECT MIN(date) FROM daily d WHERE d.account_id = a.id) AS first_date
    FROM accounts a ${where} ORDER BY name`).all();
  return json({ accounts: r.results.filter((a) => canAccount(data.user, a.id)) });
}

export async function onRequestPost({ request, env, data }) {
  if (!data.user.admin) return bad('Only admins can change accounts', 403);
  const body = await request.json().catch(() => ({}));
  let id = String(body.id || '').trim();
  if (/^\d+$/.test(id)) id = 'act_' + id;
  if (!isAccountId(id)) return bad('Ad account IDs look like act_1234567890');
  const enabled = body.enabled === false ? 0 : 1;
  await env.DB.prepare('INSERT INTO accounts (id, enabled) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET enabled = excluded.enabled')
    .bind(id, enabled).run();
  return json({ ok: true, id });
}
