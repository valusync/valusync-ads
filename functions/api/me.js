import { json } from '../../lib/http.js';

export async function onRequestGet({ data }) {
  return json({ user: data.user });
}
