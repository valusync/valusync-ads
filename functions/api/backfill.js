// "Import history now" button (admins): imports up to ~a minute of older months.
import { json, bad, isAccountId } from '../../lib/http.js';
import { backfillStep } from '../../lib/sync.js';

export async function onRequestPost({ request, env, data }) {
  if (!data.user.admin) return bad('Only admins can import history', 403);
  const body = await request.json().catch(() => ({}));
  if (!isAccountId(body.account)) return bad('Bad account');
  const acct = await env.DB.prepare('SELECT backfilled_until FROM accounts WHERE id = ? AND enabled = 1').bind(body.account).first();
  if (!acct) return bad('Unknown account', 404);
  if (!acct.backfilled_until) return bad('Press Sync now on this account first, then import history.');
  const started = Date.now();
  let last = {};
  try {
    for (let i = 0; i < 12 && Date.now() - started < 60000; i++) {
      last = await backfillStep(env, body.account);
      if (last.done) break;
    }
  } catch (e) { return json({ ok: false, error: e.message }); }
  return json({ ok: true, ...last });
}
