// Runs before every request: sets up the database, makes sure the visitor is signed in
// and approved, and checks they may use the section they're asking for.
import { ensureSchema, seedAccounts } from '../lib/db.js';
import { readSession } from '../lib/auth.js';
import { resolveUser, guardFor, allowedBy } from '../lib/access.js';
import { json } from '../lib/http.js';

const PUBLIC = ['/login', '/login.html', '/pending.html', '/styles.css', '/favicon.png', '/apple-touch-icon.png', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png', '/logo-white.png', '/logo-black.png', '/logo-white-stacked.png', '/api/auth/login', '/api/auth/callback', '/api/cron'];
// Pages a signed-in person who is still waiting for approval may open.
const PENDING_OK = ['/api/me', '/api/auth/logout'];
let seeded = false;

export async function onRequest(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);

  if (!env.DB) return new Response('Setup needed: the D1 database is not connected to this project (binding name must be DB).', { status: 500 });
  await ensureSchema(env.DB);
  if (!seeded) { await seedAccounts(env); seeded = true; }

  if (PUBLIC.includes(url.pathname)) return next();

  let session = await readSession(env, request);
  // Local testing only: never active on a real domain.
  if (!session && env.DEV_BYPASS_AUTH === '1' && (url.hostname === 'localhost' || url.hostname === '127.0.0.1')) {
    session = { email: request.headers.get('x-dev-user') || 'dev@localhost', name: 'Local test' };
  }
  if (!session) {
    if (url.pathname.startsWith('/api/')) return json({ error: 'Not signed in' }, 401);
    return Response.redirect(`${url.origin}/login.html`, 302);
  }

  const user = await resolveUser(env, session);
  context.data.user = user;

  if (user.status !== 'active') {
    if (PENDING_OK.includes(url.pathname)) return next();
    if (url.pathname.startsWith('/api/')) return json({ error: 'Waiting for an admin to approve your access', pending: true }, 403);
    return Response.redirect(`${url.origin}/pending.html`, 302);
  }

  if (url.pathname.startsWith('/api/') && !allowedBy(user, guardFor(url.pathname))) {
    return json({ error: "You don't have access to this section. Ask an admin." }, 403);
  }
  return next();
}
