// What the launcher's dropdowns need from Meta: Pages, Instagram accounts, pixels,
// custom audiences, campaigns, and the ad sets inside one campaign.
import { json, bad, isAccountId } from '../../lib/http.js';
import { canAccount } from '../../lib/access.js';
import { metaGetAll } from '../../lib/meta.js';

async function safe(p) { try { return { rows: await p }; } catch (e) { return { rows: [], error: e.message }; } }

export async function onRequestGet({ request, env, data }) {
  const url = new URL(request.url);
  const account = url.searchParams.get('account');
  if (!isAccountId(account) || !canAccount(data.user, account)) return bad('No access to that ad account', 403);
  const campaign = url.searchParams.get('campaign');
  if (campaign) {
    if (!/^\d+$/.test(campaign)) return bad('Bad campaign');
    const r = await safe(metaGetAll(env, `${campaign}/adsets`, {
      fields: 'id,name,effective_status,daily_budget,targeting{geo_locations,age_min,age_max,genders,targeting_automation}',
      effective_status: ['ACTIVE', 'PAUSED'], limit: '200'
    }, 5));
    return json({ adsets: r.rows, error: r.error || null });
  }
  const [pages, pixels, audiences, campaigns] = await Promise.all([
    safe(metaGetAll(env, `${account}/promote_pages`, { fields: 'id,name,instagram_business_account{id,username}', limit: '100' }, 3)),
    safe(metaGetAll(env, `${account}/adspixels`, { fields: 'id,name', limit: '50' }, 2)),
    safe(metaGetAll(env, `${account}/customaudiences`, { fields: 'id,name,subtype', limit: '200' }, 5)),
    safe(metaGetAll(env, `${account}/campaigns`, {
      fields: 'id,name,effective_status,objective,daily_budget', effective_status: ['ACTIVE', 'PAUSED'], limit: '200'
    }, 5))
  ]);
  return json({
    pages: pages.rows.map((p) => ({ id: p.id, name: p.name, ig: p.instagram_business_account || null })),
    pixels: pixels.rows, audiences: audiences.rows, campaigns: campaigns.rows,
    errors: [pages, pixels, audiences, campaigns].map((x) => x.error).filter(Boolean)
  });
}
