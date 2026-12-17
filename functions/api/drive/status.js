import { json } from '../../../lib/http.js';
import { driveToken } from '../../../lib/google.js';

export async function onRequestGet({ request, env }) {
  const t = await driveToken(env, request);
  return json({ connected: !!t, minutes_left: t ? Math.floor((t.exp - Date.now()) / 60000) : 0 });
}
