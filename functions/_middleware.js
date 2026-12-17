// Runs before every request: sets up the database and makes sure the visitor is signed in.
import { ensureSchema, seedAccounts } from '../lib/db.js';
import { readSession, isAdmin } from '../lib/auth.js';
import { json } from '../lib/http.js';

const PUBLIC = ['/login', '/login.html', '/styles.css', '/favicon.svg', '/api/auth/login', '/api/auth/callback', '/api/cron'];
let seeded = false;

export async function onRequest(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);

  if (!env.DB) return new Response('Setup needed: the D1 database is not connected to this project (binding name must be DB).', { status: 500 });
  await ensureSchema(env.DB);
  if (!seeded) { await seedAccounts(env); seeded = true; }

  if (PUBLIC.includes(url.pathname)) return next();

  let user = await readSession(env, request);
  // Local testing only: never active on a real domain.
  if (!user && env.DEV_BYPASS_AUTH === '1' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1')) {
    user = { email: 'dev@localhost', name: 'Local test' };
  }
  if (!user) {
    if (url.pathname.startsWith('/api/')) return json({ error: 'Not signed in' }, 401);
    return Response.redirect(`${url.origin}/login.html`, 302);
  }
  context.data.user = { ...user, admin: isAdmin(env, user.email) || user.email === 'dev@localhost' };
  return next();
}
