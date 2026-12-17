// Location search for targeting: countries, regions and cities, by name.
import { json, bad } from '../../lib/http.js';
import { metaGet } from '../../lib/meta.js';

export async function onRequestGet({ request, env }) {
  const q = new URL(request.url).searchParams.get('q') || '';
  if (q.trim().length < 2) return json({ results: [] });
  try {
    const r = await metaGet(env, 'search', { type: 'adgeolocation', q: q.slice(0, 60), location_types: ['country', 'region', 'city'], limit: '12' });
    return json({ results: (r.data || []).map((g) => ({ key: g.key, name: g.name, type: g.type, country: g.country_code, region: g.region || null })) });
  } catch (e) { return bad(`Meta: ${e.message}`, 502); }
}
