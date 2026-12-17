// Starts the "Connect Google Drive" step (read-only access, for under an hour).
import { driveConnectUrl } from '../../../lib/google.js';

export async function onRequestGet({ request, env, data }) {
  if (!env.GOOGLE_CLIENT_ID) return new Response('Setup needed: GOOGLE_CLIENT_ID is not set.', { status: 500 });
  const { url, state } = driveConnectUrl(env, new URL(request.url).origin, data.user.email);
  return new Response(null, {
    status: 302,
    headers: { Location: url, 'Set-Cookie': `vs_dstate=${state}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600` }
  });
}
