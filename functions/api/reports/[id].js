// One report: read it, save the team's notes, rename, mark ready, refresh the numbers, or delete.
import { json, bad } from '../../../lib/http.js';
import { canAccount } from '../../../lib/access.js';
import { buildSnapshot } from '../../../lib/report.js';

async function load(env, params, user) {
  const r = await env.DB.prepare('SELECT * FROM reports WHERE id = ?').bind(Number(params.id)).first();
  return r && canAccount(user, r.account_id) ? r : null;
}
const view = (r) => ({ ...r, snapshot: JSON.parse(r.snapshot), notes: JSON.parse(r.notes || '{}') });

export async function onRequestGet({ env, params, data }) {
  const r = await load(env, params, data.user);
  if (!r) return bad('Report not found', 404);
  const by = await env.DB.prepare('SELECT name FROM members WHERE email = ?').bind(r.created_by).first();
  return json({ report: { ...view(r), created_by_name: by ? by.name : r.created_by } });
}

export async function onRequestPost({ request, env, params, data }) {
  const r = await load(env, params, data.user);
  if (!r) return bad('Report not found', 404);
  const b = await request.json().catch(() => ({}));
  const now = new Date().toISOString();
  if (b.delete) {
    await env.DB.prepare('DELETE FROM reports WHERE id = ?').bind(r.id).run();
    return json({ ok: true });
  }
  if (b.notes && typeof b.notes === 'object') {
    const clean = {};
    for (const [k, v] of Object.entries(b.notes)) if (/^[a-z0-9_]{1,24}$/.test(k)) clean[k] = String(v ?? '').slice(0, 4000);
    await env.DB.prepare('UPDATE reports SET notes = ?, updated_by = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(clean), data.user.email, now, r.id).run();
  }
  if (typeof b.title === 'string' && b.title.trim()) {
    await env.DB.prepare('UPDATE reports SET title = ?, updated_at = ? WHERE id = ?').bind(b.title.trim().slice(0, 120), now, r.id).run();
  }
  if (b.status === 'ready' || b.status === 'draft') {
    await env.DB.prepare('UPDATE reports SET status = ?, updated_by = ?, updated_at = ? WHERE id = ?').bind(b.status, data.user.email, now, r.id).run();
  }
  if (b.refresh) {
    const snap = await buildSnapshot(env, r.account_id, r.since, r.until);
    await env.DB.prepare('UPDATE reports SET snapshot = ?, updated_by = ?, updated_at = ? WHERE id = ?').bind(JSON.stringify(snap), data.user.email, now, r.id).run();
  }
  const fresh = await env.DB.prepare('SELECT * FROM reports WHERE id = ?').bind(r.id).first();
  return json({ ok: true, report: view(fresh) });
}
