// The Action list: flags raised by the rules, and marking them done or ignored.
import { json, bad, isAccountId } from '../../lib/http.js';
import { canAccount } from '../../lib/access.js';
import { ACTIONS } from '../../lib/rules.js';

export async function onRequestGet({ request, env, data }) {
  const url = new URL(request.url);
  const account = url.searchParams.get('account');
  if (!isAccountId(account) || !canAccount(data.user, account)) return bad('No access to that ad account', 403);
  const status = ['open', 'done', 'ignored', 'cleared'].includes(url.searchParams.get('status')) ? url.searchParams.get('status') : 'open';
  const dayAgo = new Date(Date.now() - 86400e3).toISOString();
  const rows = await env.DB.prepare(`SELECT * FROM flags WHERE account_id = ? AND status = ? ${status === 'open' ? '' : 'AND resolved_at >= ?'} ORDER BY created_at DESC LIMIT 300`)
    .bind(...(status === 'open' ? [account, status] : [account, status, new Date(Date.now() - 30 * 86400e3).toISOString()])).all();
  const counts = await env.DB.prepare(`SELECT
      SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END) AS open,
      SUM(CASE WHEN status = 'done' AND resolved_at >= ?2 THEN 1 ELSE 0 END) AS done_today,
      SUM(CASE WHEN status = 'ignored' AND resolved_at >= ?3 THEN 1 ELSE 0 END) AS ignored,
      SUM(CASE WHEN status = 'open' AND action IN ('turn_off') THEN 1 ELSE 0 END) AS turn_off,
      SUM(CASE WHEN status = 'open' AND action IN ('raise_budget','cut_budget') THEN 1 ELSE 0 END) AS budget,
      SUM(CASE WHEN status = 'open' AND action = 'winner' THEN 1 ELSE 0 END) AS winners,
      SUM(CASE WHEN status = 'open' AND created_at < ?2 THEN 1 ELSE 0 END) AS overdue
    FROM flags WHERE account_id = ?1`).bind(account, dayAgo, new Date(Date.now() - 30 * 86400e3).toISOString()).first();
  return json({ flags: rows.results, counts, actions: ACTIONS });
}

export async function onRequestPost({ request, env, data }) {
  const b = await request.json().catch(() => ({}));
  if (!isAccountId(b.account) || !canAccount(data.user, b.account)) return bad('No access to that ad account', 403);
  const f = await env.DB.prepare('SELECT * FROM flags WHERE id = ? AND account_id = ?').bind(Number(b.id), b.account).first();
  if (!f) return bad('Flag not found', 404);
  const now = new Date().toISOString();
  if (b.action === 'done') {
    await env.DB.prepare("UPDATE flags SET status = 'done', resolved_at = ?, resolved_by = ?, note = ? WHERE id = ?").bind(now, data.user.email, String(b.note || '').slice(0, 500) || null, f.id).run();
  } else if (b.action === 'ignore') {
    const note = String(b.note || '').trim();
    if (note.length < 5) return bad('Write the reason for ignoring this (at least a few words).');
    await env.DB.prepare("UPDATE flags SET status = 'ignored', resolved_at = ?, resolved_by = ?, note = ? WHERE id = ?").bind(now, data.user.email, note.slice(0, 500), f.id).run();
  } else if (b.action === 'reopen') {
    await env.DB.prepare("UPDATE flags SET status = 'open', resolved_at = NULL, resolved_by = NULL, note = NULL WHERE id = ?").bind(f.id).run();
  } else return bad('Unknown action');
  return json({ ok: true });
}
