// GET: a launch and its progress. POST: does the next few steps in Meta and reports back.
import { json, bad } from '../../../lib/http.js';
import { canAccount } from '../../../lib/access.js';
import { runLaunch } from '../../../lib/launch.js';

async function load(env, params, user) {
  const l = await env.DB.prepare('SELECT * FROM launches WHERE id = ?').bind(Number(params.id)).first();
  if (!l || !canAccount(user, l.account_id)) return null;
  return l;
}
const view = (l) => ({ ...l, plan: JSON.parse(l.plan), state: JSON.parse(l.state || '{}') });

export async function onRequestGet({ env, params, data }) {
  const l = await load(env, params, data.user);
  return l ? json({ launch: view(l) }) : bad('Launch not found', 404);
}

export async function onRequestPost({ env, params, data }) {
  const l = await load(env, params, data.user);
  if (!l) return bad('Launch not found', 404);
  if (['done', 'failed', 'done_with_errors'].includes(l.status)) return json({ launch: view(l) });
  // A simple lock so two tabs don't create the same ads twice.
  const lock = await env.DB.prepare("UPDATE launches SET status = 'running', summary = ? WHERE id = ? AND (status = 'ready' OR (status = 'running' AND (summary IS NULL OR summary < ?)))")
    .bind('lock:' + new Date(Date.now() + 40000).toISOString(), l.id, 'lock:' + new Date().toISOString()).run();
  if (!lock.meta.changes) return json({ launch: view(l), busy: true });
  const acct = await env.DB.prepare('SELECT * FROM accounts WHERE id = ?').bind(l.account_id).first();
  await runLaunch(env, l, acct, { budgetMs: 20000 });
  const fresh = await env.DB.prepare('SELECT * FROM launches WHERE id = ?').bind(l.id).first();
  if (fresh.status === 'running') await env.DB.prepare('UPDATE launches SET summary = NULL WHERE id = ?').bind(l.id).run();
  return json({ launch: view({ ...fresh, summary: fresh.status === 'running' ? null : fresh.summary }) });
}
