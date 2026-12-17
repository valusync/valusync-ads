// Google sends the visitor back here after they sign in.
import { getCookie, makeSession, sessionCookie, isAllowed, readSession } from '../../../lib/auth.js';
import { getMember, requestAccess, isEnvAdmin } from '../../../lib/access.js';
import { finishDriveConnect } from '../../../lib/google.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function page(msg) {
  return new Response(`<!doctype html><meta charset="utf-8"><title>Sign-in problem</title>
<body style="font-family:system-ui;padding:48px;max-width:560px;margin:auto;color:#16181D">
<h1 style="font-size:22px">Couldn't sign you in</h1><p>${msg}</p><p><a href="/login.html">Try again</a></p></body>`,
  { status: 403, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  if (state && state.startsWith('drive.')) {
    // Second Google step: read access to Drive for the bulk launcher.
    const session = await readSession(env, request);
    if (!session || !code || state !== getCookie(request, 'vs_dstate')) return page('The Google Drive link expired. Please connect Drive again from the launcher.');
    return finishDriveConnect(env, url, code);
  }
  if (!code || !state || state !== getCookie(request, 'vs_state')) return page('The sign-in link expired. Please start again.');

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: `${url.origin}/api/auth/callback`,
      grant_type: 'authorization_code'
    })
  });
  const tok = await res.json().catch(() => ({}));
  if (!tok.id_token) return page('Google did not confirm the sign-in.');

  // The token came straight from Google over HTTPS, so its contents can be read directly.
  let claims;
  try {
    const part = tok.id_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    claims = JSON.parse(atob(part + '='.repeat((4 - (part.length % 4)) % 4)));
  } catch { return page('Could not read the Google response.'); }

  if (claims.aud !== env.GOOGLE_CLIENT_ID || !claims.email_verified) return page('This Google account could not be verified.');
  const member = await getMember(env, claims.email);
  if (member && member.status === 'blocked') return page(`${esc(claims.email)} doesn't have access. Ask an admin.`);
  if (!member && !isEnvAdmin(env, claims.email)) {
    if (!isAllowed(env, claims.email)) return page(`${esc(claims.email)} doesn't have access. Ask an admin to add you.`);
    await requestAccess(env, claims.email, claims.name);
  }

  const session = await makeSession(env, { email: claims.email, name: claims.name || claims.email });
  const headers = new Headers({ Location: '/' });
  headers.append('Set-Cookie', sessionCookie(session));
  headers.append('Set-Cookie', 'vs_state=; Path=/; Max-Age=0');
  return new Response(null, { status: 302, headers });
}
