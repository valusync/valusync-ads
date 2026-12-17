// The Sync button: pulls the last 3 days (including today) for one account.
import { json, bad, isAccountId } from '../../lib/http.js';
import { syncAccount } from '../../lib/sync.js';
import { canAccount } from '../../lib/access.js';

export async function onRequestPost({ request, env, data }) {
  const body = await request.json().catch(() => ({}));
  if (!isAccountId(body.account) || !canAccount(data.user, body.account)) return bad('No access to that ad account', 403);
  const acct = await env.DB.prepare('SELECT id FROM accounts WHERE id = ? AND enabled = 1').bind(body.account).first();
  if (!acct) return bad('Unknown account', 404);
  if (!env.META_TOKEN) return bad('Setup needed: META_TOKEN is not set', 500);
  const result = await syncAccount(env, body.account, { days: 3 });
  const row = await env.DB.prepare('SELECT last_synced_at, last_sync_status FROM accounts WHERE id = ?').bind(body.account).first();
  return json({ ...result, ...row }, result.ok ? 200 : 502);
}
