// The bulk launcher: turns a launch plan into Meta campaigns, ad sets, creatives and ads.
// Everything is created PAUSED, and every Meta automatic creative feature is switched off,
// then read back from Meta to confirm.
import { metaPost, metaGet } from './meta.js';

// ---------- templates ----------
const BASE = {
  objective: 'OUTCOME_SALES', event: 'PURCHASE', attribution: '7d1d',
  countries: ['IN'], regions: [], cities: [], age_min: 18, age_max: 65, genders: 0,
  include_audiences: [], exclude_audiences: [], advantage_audience: true,
  placements: 'advantage', manual: { facebook: ['feed', 'story', 'facebook_reels'], instagram: ['stream', 'story', 'reels'] },
  pixel_id: '', page_id: '', page_name: '', ig_user_id: '', ig_name: '',
  link: '', url_tags: 'utm_source=meta&utm_medium=paid&utm_campaign={{campaign.name}}&utm_content={{ad.name}}',
  cta: 'SHOP_NOW', dsa_beneficiary: '', dsa_payor: ''
};
export const DEFAULT_TEMPLATES = [
  { name: 'Testing', kind: 'testing', settings: { ...BASE, budget_mode: 'ABO', daily_budget: 10, campaign_name: '[TEST]_{account}_CREATIVE_TESTING', adset_name: '{ad}', testing_campaign_id: '' } },
  { name: 'Scaling', kind: 'scaling', settings: { ...BASE, budget_mode: 'CBO', daily_budget: 100, campaign_name: '[SCALE]_{account}_CBO_{date}', adset_name: '{campaign}_BROAD' } }
];

export async function listTemplates(env, account) {
  let r = await env.DB.prepare('SELECT * FROM templates WHERE account_id = ? ORDER BY kind DESC, id').bind(account).all();
  if (!r.results.length) {
    for (const t of DEFAULT_TEMPLATES) {
      await env.DB.prepare('INSERT INTO templates (account_id, name, kind, settings, updated_at, updated_by) VALUES (?,?,?,?,?,?)')
        .bind(account, t.name, t.kind, JSON.stringify(t.settings), new Date().toISOString(), 'default').run();
    }
    r = await env.DB.prepare('SELECT * FROM templates WHERE account_id = ? ORDER BY kind DESC, id').bind(account).all();
  }
  return r.results.map((t) => ({ ...t, settings: { ...BASE, ...JSON.parse(t.settings || '{}') } }));
}

// ---------- small helpers ----------
const ZERO_DECIMAL = ['JPY', 'KRW', 'VND', 'CLP', 'ISK', 'PYG'];
export const minorUnits = (amount, currency) => Math.round(Number(amount) * (ZERO_DECIMAL.includes(currency) ? 1 : 100));
const CTAS = ['SHOP_NOW', 'LEARN_MORE', 'SIGN_UP', 'ORDER_NOW', 'BUY_NOW', 'GET_OFFER', 'BOOK_NOW', 'CONTACT_US', 'DOWNLOAD', 'SUBSCRIBE', 'APPLY_NOW', 'GET_QUOTE', 'SEE_MORE', 'WATCH_MORE', 'NO_BUTTON'];
const ATTRIBUTION = {
  '7d1d': [{ event_type: 'CLICK_THROUGH', window_days: 7 }, { event_type: 'VIEW_THROUGH', window_days: 1 }],
  '7d0d': [{ event_type: 'CLICK_THROUGH', window_days: 7 }],
  '1d1d': [{ event_type: 'CLICK_THROUGH', window_days: 1 }, { event_type: 'VIEW_THROUGH', window_days: 1 }],
  '1d0d': [{ event_type: 'CLICK_THROUGH', window_days: 1 }]
};
const EU = ['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE'];

function fillName(pattern, vars) {
  return String(pattern || '').replace(/\{(\w+)\}/g, (m, k) => (vars[k] != null ? vars[k] : m)).slice(0, 380);
}
function dateTag(tz) {
  let ymd;
  try { ymd = new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'UTC' }).format(new Date()); } catch { ymd = new Date().toISOString().slice(0, 10); }
  const [y, m, d] = ymd.split('-');
  return `${d}${['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'][Number(m) - 1]}${y.slice(2)}`;
}
const accountTag = (name) => String(name || 'ACCOUNT').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 24) || 'ACCOUNT';

// ---------- checking a plan before anything is sent to Meta ----------
export function checkPlan(plan, acct) {
  const errs = [];
  const s = plan.settings || {};
  const ads = Array.isArray(plan.ads) ? plan.ads : [];
  if (!ads.length) errs.push('Add at least one creative.');
  if (ads.length > 50) errs.push('One launch can create up to 50 ads. Split it into two launches.');
  const usesAdsets = plan.target !== 'existing_adset';
  if (usesAdsets) {
    if (!s.pixel_id) errs.push('Choose the pixel for the Purchase event.');
    const geo = (s.countries || []).length + (s.regions || []).length + (s.cities || []).length;
    if (!geo) errs.push('Choose at least one location.');
    if (!(Number(s.daily_budget) > 0)) errs.push('Set a daily budget.');
    if ((s.countries || []).some((c) => EU.includes(c)) && (!s.dsa_beneficiary || !s.dsa_payor)) {
      errs.push('Targeting the EU needs the "Beneficiary" and "Payer" names (EU rules). Add them in Settings.');
    }
  } else if (!plan.adset_id) errs.push('Choose the ad set to add the ads to.');
  if (plan.target === 'existing_campaign' && !plan.campaign_id) errs.push('Choose the campaign.');
  if (!s.page_id) errs.push('Choose the Facebook Page the ads run from.');
  ads.forEach((a, i) => {
    const n = `Ad ${i + 1} (${a.name || 'no name'})`;
    if (!a.name) errs.push(`${n}: needs a name.`);
    if (a.kind === 'post') { if (!a.post_id) errs.push(`${n}: needs a post ID.`); return; }
    if (!a.body) errs.push(`${n}: needs primary text.`);
    if (!(a.link || s.link)) errs.push(`${n}: needs a website link.`);
    if (a.kind === 'carousel') {
      if (!Array.isArray(a.cards) || a.cards.length < 2) errs.push(`${n}: a carousel needs at least 2 cards.`);
      else if (a.cards.length > 10) errs.push(`${n}: a carousel can have up to 10 cards.`);
      else if (a.cards.some((c) => !c.image_hash && !c.video_id)) errs.push(`${n}: some cards haven't finished uploading.`);
    } else {
      const f = a.feed || {};
      if (!f.image_hash && !f.video_id) errs.push(`${n}: the file hasn't finished uploading.`);
      if (f.video_id && !f.thumb) errs.push(`${n}: Meta is still processing the video. Wait a moment and try again.`);
      if (a.vertical && !a.vertical.image_hash && !a.vertical.video_id) errs.push(`${n}: the 9:16 file hasn't finished uploading.`);
      if (a.vertical && (!!a.vertical.video_id !== !!f.video_id)) errs.push(`${n}: the 4:5 and 9:16 versions must both be videos or both be images.`);
    }
  });
  if (acct && !acct.currency) errs.push('Sync this ad account once before launching, so its currency is known.');
  return errs;
}

// ---------- building Meta objects ----------
function targeting(s, over = {}) {
  const t = { ...s, ...over };
  const geo = { location_types: ['home', 'recent'] };
  if ((t.countries || []).length) geo.countries = t.countries;
  if ((t.regions || []).length) geo.regions = t.regions.map((r) => ({ key: String(r.key) }));
  if ((t.cities || []).length) geo.cities = t.cities.map((c) => ({ key: String(c.key), radius: c.radius || 25, distance_unit: 'kilometer' }));
  const out = { geo_locations: geo, targeting_automation: { advantage_audience: t.advantage_audience ? 1 : 0 } };
  const ageMin = Math.max(18, Math.min(65, Number(t.age_min) || 18));
  const ageMax = Math.max(ageMin, Math.min(65, Number(t.age_max) || 65));
  if (t.advantage_audience) {
    // With Advantage+ audience on, Meta uses the age range as a suggestion.
    out.age_min = 18; out.age_max = 65;
    if (ageMin !== 18 || ageMax !== 65) out.age_range = [ageMin, ageMax];
  } else { out.age_min = ageMin; out.age_max = ageMax; }
  if (Number(t.genders) === 1 || Number(t.genders) === 2) out.genders = [Number(t.genders)];
  if ((t.include_audiences || []).length) out.custom_audiences = t.include_audiences.map((a) => ({ id: String(a.id) }));
  if ((t.exclude_audiences || []).length) out.excluded_custom_audiences = t.exclude_audiences.map((a) => ({ id: String(a.id) }));
  if (t.placements === 'manual') {
    const fb = (t.manual && t.manual.facebook) || [];
    const ig = (t.manual && t.manual.instagram) || [];
    out.publisher_platforms = [fb.length ? 'facebook' : null, ig.length ? 'instagram' : null].filter(Boolean);
    if (fb.length) out.facebook_positions = fb;
    if (ig.length) out.instagram_positions = ig;
  }
  return out;
}

// Every automatic creative feature Meta may switch on by itself. Each is sent as OPT_OUT.
const DOF_ALL = ['image_touchups', 'image_templates', 'image_uncrop', 'image_brightness_and_contrast', 'image_animation',
  'image_background_gen', 'text_optimizations', 'text_translation', 'inline_comment', 'enhance_cta', 'add_text_overlay',
  'description_automation', 'adapt_to_placement', 'video_auto_crop', 'video_filtering', 'audio', 'site_extensions',
  'product_extensions', 'show_summary', 'reveal_details_over_time', 'media_type_automation', 'multi_photo_to_video',
  'cv_transformation', 'show_destination_blurbs', 'local_store_extension', 'profile_card', 'pac_relaxation', 'hide_price'];
const DOF_CORE = ['image_touchups', 'image_templates', 'image_uncrop', 'image_brightness_and_contrast', 'image_animation',
  'text_optimizations', 'inline_comment', 'enhance_cta', 'add_text_overlay', 'description_automation', 'adapt_to_placement',
  'video_auto_crop', 'audio', 'site_extensions', 'product_extensions'];
const dof = (list) => ({ creative_features_spec: Object.fromEntries(list.map((k) => [k, { enroll_status: 'OPT_OUT' }])) });

const VERTICAL_SPEC = {
  publisher_platforms: ['facebook', 'instagram', 'messenger'],
  facebook_positions: ['story', 'facebook_reels'],
  instagram_positions: ['story', 'reels'],
  messenger_positions: ['story']
};

export function creativeBody(ad, s) {
  const link = ad.link || s.link;
  const cta = CTAS.includes(ad.cta) ? ad.cta : (CTAS.includes(s.cta) ? s.cta : 'SHOP_NOW');
  const ctaObj = cta === 'NO_BUTTON' ? undefined : { type: cta, value: { link } };
  const base = { name: String(ad.name).slice(0, 100) };
  if (s.url_tags) base.url_tags = s.url_tags;
  const story = { page_id: String(s.page_id) };
  if (s.ig_user_id) story.instagram_user_id = String(s.ig_user_id);

  if (ad.kind === 'post') {
    let id = String(ad.post_id).trim();
    if (/^\d+$/.test(id)) id = `${s.page_id}_${id}`;
    return { ...base, object_story_id: id };
  }
  if (ad.kind === 'carousel') {
    return {
      ...base,
      object_story_spec: {
        ...story,
        link_data: {
          link, message: ad.body, multi_share_optimized: false, multi_share_end_card: false,
          ...(ctaObj ? { call_to_action: ctaObj } : {}),
          child_attachments: ad.cards.map((c) => ({
            link: c.link || link, name: c.headline || ad.title || undefined,
            ...(c.video_id ? { video_id: String(c.video_id), picture: c.thumb } : { image_hash: c.image_hash }),
            ...(ctaObj ? { call_to_action: { type: cta, value: { link: c.link || link } } } : {})
          }))
        }
      }
    };
  }
  const f = ad.feed;
  if (ad.vertical) {
    // One ad, two files: 9:16 in Stories and Reels, 4:5 everywhere else.
    const isVideo = !!f.video_id;
    const afs = {
      bodies: [{ text: ad.body }],
      link_urls: [{ website_url: link }],
      call_to_action_types: [cta],
      ad_formats: [isVideo ? 'SINGLE_VIDEO' : 'SINGLE_IMAGE'],
      optimization_type: 'PLACEMENT',
      asset_customization_rules: [
        { customization_spec: VERTICAL_SPEC, [isVideo ? 'video_label' : 'image_label']: { name: 'vs_vertical' }, priority: 1 },
        { customization_spec: {}, [isVideo ? 'video_label' : 'image_label']: { name: 'vs_feed' }, priority: 2 }
      ]
    };
    if (ad.title) afs.titles = [{ text: ad.title }];
    if (isVideo) {
      afs.videos = [
        { video_id: String(f.video_id), thumbnail_url: f.thumb, adlabels: [{ name: 'vs_feed' }] },
        { video_id: String(ad.vertical.video_id), thumbnail_url: ad.vertical.thumb, adlabels: [{ name: 'vs_vertical' }] }
      ];
    } else {
      afs.images = [
        { hash: f.image_hash, adlabels: [{ name: 'vs_feed' }] },
        { hash: ad.vertical.image_hash, adlabels: [{ name: 'vs_vertical' }] }
      ];
    }
    return { ...base, object_story_spec: story, asset_feed_spec: afs };
  }
  if (f.video_id) {
    return {
      ...base,
      object_story_spec: {
        ...story,
        video_data: {
          video_id: String(f.video_id), image_url: f.thumb, message: ad.body,
          ...(ad.title ? { title: ad.title } : {}), ...(ctaObj ? { call_to_action: ctaObj } : {})
        }
      }
    };
  }
  return {
    ...base,
    object_story_spec: {
      ...story,
      link_data: {
        image_hash: f.image_hash, link, message: ad.body,
        ...(ad.title ? { name: ad.title } : {}), ...(ctaObj ? { call_to_action: ctaObj } : {})
      }
    }
  };
}

// Creates the creative with every automatic feature switched off. If Meta rejects some
// feature names for this kind of ad, it retries without them.
async function createCreative(env, account, body) {
  let list = [...DOF_ALL];
  let multi = true;
  let lastErr;
  for (let attempt = 0; attempt < 6; attempt++) {
    const fields = { ...body };
    if (list.length) fields.degrees_of_freedom_spec = dof(list);
    if (multi) fields.contextual_multi_ads = { enroll_status: 'OPT_OUT' };
    try {
      return (await metaPost(env, `${account}/adcreatives`, fields)).id;
    } catch (e) {
      lastErr = e;
      const text = `${e.message} ${JSON.stringify(e.raw || {})}`;
      if (multi && /contextual_multi_ads/.test(text)) { multi = false; continue; }
      const named = list.filter((k) => text.includes(k));
      if (named.length) { list = list.filter((k) => !named.includes(k)); continue; }
      if (/degrees_of_freedom|creative_features|enhancement|feature/i.test(text)) {
        // Last resort (e.g. some existing posts): create without the list; the check after creation reports anything left on.
        if (list.length > DOF_CORE.length) { list = [...DOF_CORE]; continue; }
        if (list.length) { list = []; continue; }
      }
      throw e;
    }
  }
  throw lastErr;
}

// Reads the creative back from Meta and lists any automatic feature that is not off.
async function checkCreative(env, id) {
  try {
    const c = await metaGet(env, id, { fields: 'degrees_of_freedom_spec,contextual_multi_ads' });
    const spec = (c.degrees_of_freedom_spec && c.degrees_of_freedom_spec.creative_features_spec) || {};
    const on = Object.entries(spec).filter(([, v]) => v && v.enroll_status === 'OPT_IN').map(([k]) => k);
    if (c.contextual_multi_ads && c.contextual_multi_ads.enroll_status === 'OPT_IN') on.push('multi_advertiser_ads');
    return on;
  } catch { return null; }
}

// ---------- running a launch, a few items per call ----------
async function campaignOk(env, id) {
  try {
    const c = await metaGet(env, id, { fields: 'id,effective_status' });
    return !['DELETED', 'ARCHIVED'].includes(c.effective_status);
  } catch { return false; }
}

async function createCampaign(env, account, plan, acct) {
  const s = plan.settings;
  const name = fillName(s.campaign_name, { account: accountTag(acct.name), date: dateTag(acct.timezone) });
  const fields = { name, objective: s.objective || 'OUTCOME_SALES', status: 'PAUSED', special_ad_categories: [], buying_type: 'AUCTION' };
  if (s.budget_mode === 'CBO') {
    fields.daily_budget = String(minorUnits(s.daily_budget, acct.currency));
    fields.bid_strategy = 'LOWEST_COST_WITHOUT_CAP';
  } else {
    fields.is_adset_budget_sharing_enabled = false;
  }
  const r = await metaPost(env, `${account}/campaigns`, fields);
  return { id: r.id, name };
}

async function createAdset(env, account, plan, acct, campaign, name, over) {
  const s = plan.settings;
  const fields = {
    name: String(name).slice(0, 380), campaign_id: campaign.id, status: 'PAUSED',
    billing_event: 'IMPRESSIONS', optimization_goal: 'OFFSITE_CONVERSIONS',
    promoted_object: { pixel_id: String(s.pixel_id), custom_event_type: s.event || 'PURCHASE' },
    attribution_spec: ATTRIBUTION[s.attribution] || ATTRIBUTION['7d1d'],
    targeting: targeting(s, over || {})
  };
  if (s.budget_mode !== 'CBO') {
    fields.daily_budget = String(minorUnits(s.daily_budget, acct.currency));
    fields.bid_strategy = 'LOWEST_COST_WITHOUT_CAP';
  }
  if (s.dsa_beneficiary) fields.dsa_beneficiary = s.dsa_beneficiary;
  if (s.dsa_payor) fields.dsa_payor = s.dsa_payor;
  const r = await metaPost(env, `${account}/adsets`, fields);
  return r.id;
}

export async function runLaunch(env, launch, acct, { budgetMs = 20000 } = {}) {
  const started = Date.now();
  const plan = JSON.parse(launch.plan);
  const state = JSON.parse(launch.state || '{}');
  const account = launch.account_id;
  state.items = state.items || plan.ads.map(() => ({ status: 'pending' }));
  const save = async (status) => {
    await env.DB.prepare('UPDATE launches SET state = ?, status = ? WHERE id = ?').bind(JSON.stringify(state), status, launch.id).run();
  };

  // 1. The campaign
  if (!state.campaign_id) {
    try {
      if (plan.target === 'existing_campaign' || plan.target === 'existing_adset') {
        const c = await metaGet(env, String(plan.campaign_id), { fields: 'id,name,account_id' });
        if (`act_${c.account_id}` !== account) throw new Error('That campaign belongs to a different ad account');
        state.campaign_id = c.id; state.campaign_name = c.name;
      } else if (plan.target === 'standing' && plan.settings.testing_campaign_id && await campaignOk(env, plan.settings.testing_campaign_id)) {
        const c = await metaGet(env, String(plan.settings.testing_campaign_id), { fields: 'id,name' });
        state.campaign_id = c.id; state.campaign_name = c.name;
      } else {
        const c = await createCampaign(env, account, plan, acct);
        state.campaign_id = c.id; state.campaign_name = c.name; state.campaign_created = true;
        if (plan.target === 'standing' && plan.template_id) {
          // Remember the new standing testing campaign on the template.
          const t = await env.DB.prepare('SELECT settings FROM templates WHERE id = ? AND account_id = ?').bind(plan.template_id, account).first();
          if (t) {
            const ts = JSON.parse(t.settings || '{}'); ts.testing_campaign_id = c.id;
            await env.DB.prepare('UPDATE templates SET settings = ? WHERE id = ?').bind(JSON.stringify(ts), plan.template_id).run();
          }
        }
      }
    } catch (e) {
      state.error = `Campaign: ${e.message}`;
      await save('failed');
      return { status: 'failed', state };
    }
    await save('running');
  }
  const campaign = { id: state.campaign_id, name: state.campaign_name };

  // 2. One shared ad set (Scaling), when needed
  if (plan.target === 'existing_adset') state.shared_adset_id = String(plan.adset_id);
  if (plan.adsets === 'single' && !state.shared_adset_id) {
    try {
      state.shared_adset_id = await createAdset(env, account, plan, acct, campaign, fillName(plan.settings.adset_name, { campaign: campaign.name, ad: 'ALL' }));
    } catch (e) {
      state.error = `Ad set: ${e.message}`;
      await save('failed');
      return { status: 'failed', state };
    }
    await save('running');
  }

  // 3. The ads
  for (let i = 0; i < plan.ads.length; i++) {
    const item = state.items[i];
    if (item.status === 'done' || item.status === 'error') continue;
    if (Date.now() - started > budgetMs) break;
    const ad = plan.ads[i];
    try {
      if (!item.adset_id) {
        item.adset_id = state.shared_adset_id ||
          await createAdset(env, account, plan, acct, campaign, fillName(plan.settings.adset_name, { campaign: campaign.name, ad: ad.name }), ad.adset_override);
      }
      if (!item.creative_id) item.creative_id = await createCreative(env, account, creativeBody(ad, plan.settings));
      if (!item.ad_id) {
        const r = await metaPost(env, `${account}/ads`, { name: String(ad.name).slice(0, 380), adset_id: item.adset_id, creative: { creative_id: item.creative_id }, status: 'PAUSED' });
        item.ad_id = r.id;
      }
      const on = await checkCreative(env, item.creative_id);
      item.check = on === null ? 'unknown' : on.length ? on : 'all_off';
      item.status = 'done';
    } catch (e) {
      item.status = 'error';
      item.error = e.message;
    }
    await save('running');
  }

  const left = state.items.filter((x) => x.status === 'pending').length;
  const errors = state.items.filter((x) => x.status === 'error').length;
  const status = left ? 'running' : errors ? (errors === state.items.length ? 'failed' : 'done_with_errors') : 'done';
  if (!left) {
    const summary = `${state.items.length - errors} of ${state.items.length} ads created${errors ? `, ${errors} failed` : ''}`;
    await env.DB.prepare('UPDATE launches SET summary = ? WHERE id = ?').bind(summary, launch.id).run();
  }
  await save(status);
  return { status, state };
}
