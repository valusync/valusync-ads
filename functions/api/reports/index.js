// Weekly reports: list them, or make a new one for a date range.
import { json, bad, isAccountId, isYmd } from '../../../lib/http.js';
import { canAccount } from '../../../lib/access.js';
import { buildSnapshot, lastWeek } from '../../../lib/report.js';

export async function onRequestGet({ request, env, data }) {
  const account = new URL(request.url).searchParams.get('account');
  if (!isAccountId(account) || !canAccount(data.user, account)) return bad('No access to that ad account', 403);
  const acct = await env.DB.prepare('SELECT timezone FROM accounts WHERE id = ?').bind(account).first();
  const r = await env.DB.prepare(`SELECT id, title, since, until, status, created_by, created_at, updated_by, updated_at,
      json_extract(snapshot, '$.totals.spend') AS spend, json_extract(snapshot, '$.totals.revenue') AS revenue
    FROM reports WHERE account_id = ? ORDER BY until DESC, id DESC LIMIT 200`).bind(account).all();
  return json({ reports: r.results, suggested: lastWeek(acct && acct.timezone) });
}

export async function onRequestPost({ request, env, data }) {
  const b = await request.json().catch(() => ({}));
  if (!isAccountId(b.account) || !canAccount(data.user, b.account)) return bad('No access to that ad account', 403);
  if (!isYmd(b.since) || !isYmd(b.until) || b.since > b.until) return bad('Choose a valid date range');
  const acct = await env.DB.prepare('SELECT name FROM accounts WHERE id = ?').bind(b.account).first();
  if (!acct) return bad('Unknown ad account', 404);
  const snap = await buildSnapshot(env, b.account, b.since, b.until);
  const title = String(b.title || `Weekly report · ${acct.name || b.account}`).slice(0, 120);
  const now = new Date().toISOString();
  const r = await env.DB.prepare(`INSERT INTO reports (account_id, title, since, until, status, snapshot, notes, created_by, created_at, updated_by, updated_at)
    VALUES (?, ?, ?, ?, 'draft', ?, '{}', ?, ?, ?, ?)`).bind(b.account, title, b.since, b.until, JSON.stringify(snap), data.user.email, now, data.user.email, now).run();
  return json({ ok: true, id: r.meta.last_row_id });
}
