// Saved launch settings, per ad account. Anyone who can launch can read them;
// changing them needs the Templates section.
import { json, bad, isAccountId } from '../../lib/http.js';
import { can, canAccount } from '../../lib/access.js';
import { listTemplates } from '../../lib/launch.js';

export async function onRequestGet({ request, env, data }) {
  const account = new URL(request.url).searchParams.get('account');
  if (!isAccountId(account) || !canAccount(data.user, account)) return bad('No access to that ad account', 403);
  return json({ templates: await listTemplates(env, account), can_edit: can(data.user, 'templates') });
}

export async function onRequestPost({ request, env, data }) {
  if (!can(data.user, 'templates')) return bad('Only people with the Templates section can change templates', 403);
  const b = await request.json().catch(() => ({}));
  if (!isAccountId(b.account) || !canAccount(data.user, b.account)) return bad('No access to that ad account', 403);
  if (b.delete) {
    await env.DB.prepare('DELETE FROM templates WHERE id = ? AND account_id = ?').bind(Number(b.delete), b.account).run();
    return json({ ok: true });
  }
  const name = String(b.name || '').trim().slice(0, 80);
  if (!name) return bad('Give the template a name');
  if (!['testing', 'scaling'].includes(b.kind)) return bad('Template type must be Testing or Scaling');
  const settings = JSON.stringify(b.settings || {});
  const now = new Date().toISOString();
  if (b.id) {
    await env.DB.prepare('UPDATE templates SET name=?, kind=?, settings=?, updated_at=?, updated_by=? WHERE id=? AND account_id=?')
      .bind(name, b.kind, settings, now, data.user.email, Number(b.id), b.account).run();
    return json({ ok: true, id: Number(b.id) });
  }
  const r = await env.DB.prepare('INSERT INTO templates (account_id, name, kind, settings, updated_at, updated_by) VALUES (?,?,?,?,?,?)')
    .bind(b.account, name, b.kind, settings, now, data.user.email).run();
  return json({ ok: true, id: r.meta.last_row_id });
}
