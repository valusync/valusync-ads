// Team & access (admins only): approve sign-in requests, set each person's role,
// sections and ad accounts, add people ahead of time, or remove them.
import { json, bad } from '../../lib/http.js';
import { SECTIONS, ROLES, cleanSections, isEnvAdmin } from '../../lib/access.js';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function onRequestGet({ env }) {
  const m = await env.DB.prepare("SELECT * FROM members ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'active' THEN 1 ELSE 2 END, role, email").all();
  const accounts = await env.DB.prepare('SELECT id, name FROM accounts ORDER BY name').all();
  return json({
    members: m.results.map((x) => ({ ...x, sections: x.role === 'admin' ? SECTIONS.map((s) => s[0]) : safe(x.sections), accounts: x.accounts === '*' ? '*' : safe(x.accounts), locked: isEnvAdmin(env, x.email) })),
    sections: SECTIONS, roles: ROLES, accounts: accounts.results
  });
}
function safe(v) { try { const a = JSON.parse(v); return Array.isArray(a) ? a : []; } catch { return []; } }

export async function onRequestPost({ request, env, data }) {
  const b = await request.json().catch(() => ({}));
  const email = String(b.email || '').trim().toLowerCase();
  if (!EMAIL.test(email)) return bad('Enter a valid email address');
  const now = new Date().toISOString();
  if (isEnvAdmin(env, email) && b.action !== 'save') return bad('This admin is set in Cloudflare (ADMIN_EMAILS) and can only be changed there.');

  if (b.action === 'remove' || b.action === 'block') {
    if (email === data.user.email) return bad("You can't remove yourself.");
    if (b.action === 'remove') await env.DB.prepare('DELETE FROM members WHERE email = ?').bind(email).run();
    else await env.DB.prepare("UPDATE members SET status = 'blocked' WHERE email = ?").bind(email).run();
    return json({ ok: true });
  }

  // save: add, approve or change someone
  if (isEnvAdmin(env, email)) return bad('This admin is set in Cloudflare (ADMIN_EMAILS) and can only be changed there.');
  const role = ROLES[b.role] ? b.role : 'creative';
  if (email === data.user.email && role !== 'admin') return bad("You can't remove your own admin role.");
  const sections = role === 'admin' ? ROLES.admin.sections : cleanSections(b.sections);
  const accounts = role === 'admin' || b.accounts === '*' ? '*' : JSON.stringify((Array.isArray(b.accounts) ? b.accounts : []).filter((a) => /^act_\d+$/.test(a)));
  const status = b.status === 'pending' ? 'pending' : 'active';
  await env.DB.prepare(`INSERT INTO members (email, name, role, sections, accounts, status, requested_at, approved_at, approved_by)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7, ?8)
    ON CONFLICT(email) DO UPDATE SET role = ?3, sections = ?4, accounts = ?5, status = ?6,
      approved_at = CASE WHEN members.status <> 'active' AND ?6 = 'active' THEN ?7 ELSE members.approved_at END,
      approved_by = CASE WHEN members.status <> 'active' AND ?6 = 'active' THEN ?8 ELSE members.approved_by END,
      name = COALESCE(members.name, ?2)`)
    .bind(email, String(b.name || email).slice(0, 80), role, JSON.stringify(sections), accounts, status, now, data.user.email).run();
  return json({ ok: true });
}
