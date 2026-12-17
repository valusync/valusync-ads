// Bulk launcher, Templates and Launch history.
import { $, $$, esc, api, toast, fmtWhen, pageHead, moneyIn } from './ui.js';

const CTAS = [['SHOP_NOW', 'Shop now'], ['LEARN_MORE', 'Learn more'], ['BUY_NOW', 'Buy now'], ['ORDER_NOW', 'Order now'], ['GET_OFFER', 'Get offer'],
  ['SIGN_UP', 'Sign up'], ['BOOK_NOW', 'Book now'], ['CONTACT_US', 'Contact us'], ['DOWNLOAD', 'Download'], ['SUBSCRIBE', 'Subscribe'], ['APPLY_NOW', 'Apply now'], ['NO_BUTTON', 'No button']];
const FB_POS = [['feed', 'Feed'], ['story', 'Stories'], ['facebook_reels', 'Reels'], ['marketplace', 'Marketplace'], ['video_feeds', 'Video feeds'], ['search', 'Search']];
const IG_POS = [['stream', 'Feed'], ['story', 'Stories'], ['reels', 'Reels'], ['explore', 'Explore'], ['explore_home', 'Explore home'], ['profile_feed', 'Profile feed']];
const RATIO_WORDS = '4x5|4-5|4_5|4by5|9x16|9-16|9_16|9by16|916|1x1|1-1|feed|story|stories|reel|reels|vertical|vert|square|portrait';
const RATIO_RE = new RegExp(`(^|[\\s_\\-.()\\[\\]])(${RATIO_WORDS})(?=$|[\\s_\\-.()\\[\\]])`, 'gi');
const VERT_RE = /(^|[\s_\-.()[\]])(9x16|9-16|9_16|9by16|916|story|stories|reel|reels|vertical|vert)(?=$|[\s_\-.()[\]])/i;

let L = null;            // launcher state
let H = null;            // history
let TP = null;           // templates page state
let uid = 1;

const acctOf = (ctx) => ctx.S.accounts.find((a) => a.id === ctx.S.account) || {};
const money = (ctx, v) => moneyIn(acctOf(ctx).currency, v);
const stripExt = (n) => String(n || '').replace(/\.[a-z0-9]{2,5}$/i, '');
const cleanName = (n) => stripExt(n).replace(RATIO_RE, '$1').replace(/[\s_\-.]{2,}/g, (m) => m[0]).replace(/^[\s_\-.]+|[\s_\-.]+$/g, '').trim() || stripExt(n);
const accountTag = (name) => String(name || 'ACCOUNT').toUpperCase().replace(/[^A-Z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 24) || 'ACCOUNT';
function previewName(pattern, ctx, ad) {
  const a = acctOf(ctx);
  let ymd;
  try { ymd = new Intl.DateTimeFormat('en-CA', { timeZone: a.timezone || 'UTC' }).format(new Date()); } catch { ymd = new Date().toISOString().slice(0, 10); }
  const [y, m, d] = ymd.split('-');
  const date = `${d}${['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'][Number(m) - 1]}${y.slice(2)}`;
  return String(pattern || '').replace(/\{account\}/g, accountTag(a.name)).replace(/\{date\}/g, date).replace(/\{ad\}/g, ad || '{ad}');
}
const baseKey = (n) => cleanName(n).toLowerCase().replace(/[\s_\-.]+/g, '_');

// ---------- state ----------
function freshState(ctx) {
  return {
    account: ctx.S.account, step: 1, mode: 'new', tplId: null, settings: null, templates: [], canEditTpl: false,
    opts: null, existing: { campaign_id: '', adset_id: '', adsets: [], newAdsets: false }, items: [], proven: [], provenMin: 0,
    drive: { connected: false, minutes: 0 }, source: 'drive', folderMode: 'each', link: '', postIds: '',
    busyList: false, launch: null, check: null, ovOpen: null
  };
}
const tpl = () => L.templates.find((t) => t.id === L.tplId) || null;
const isTesting = () => L.mode === 'new' && tpl() && tpl().kind === 'testing';
const perAd = () => (L.mode === 'new' ? isTesting() : L.existing.newAdsets);

function target() {
  if (L.mode === 'existing') return L.existing.newAdsets ? 'existing_campaign' : 'existing_adset';
  return isTesting() ? 'standing' : 'new';
}

function useTemplate(id) {
  const t = L.templates.find((x) => x.id === id);
  if (!t) return;
  L.tplId = id;
  L.settings = JSON.parse(JSON.stringify(t.settings));
}

// ---------- uploads (to Meta, as soon as files are added) ----------
const queue = [];
let running = 0;
function enqueue(asset) { asset.status = 'queued'; queue.push(asset); pump(); }
function pump() {
  while (running < 2 && queue.length) {
    const a = queue.shift();
    running++;
    upload(a).catch((e) => { a.status = 'error'; a.error = e.message; }).finally(() => { running--; refreshRows(); pump(); });
  }
}

async function upload(a) {
  const account = L.account;
  a.status = 'uploading'; a.progress = 0; refreshRows();
  if (a.kind === 'image') {
    const r = a.src === 'drive'
      ? await api('/api/upload/image', { method: 'POST', body: JSON.stringify({ account, drive_id: a.drive_id }) })
      : await fetch(`/api/upload/image?account=${encodeURIComponent(account)}`, { method: 'POST', body: a.file, headers: { 'Content-Type': 'application/octet-stream' } }).then(okJson);
    a.image_hash = r.hash; a.thumb = r.url; a.status = 'ready'; a.progress = 1;
    return;
  }
  const size = a.size || (a.file && a.file.size);
  const st = await api('/api/upload/video', { method: 'POST', body: JSON.stringify({ account, phase: 'start', size, name: a.name }) });
  a.video_id = st.video_id;
  let start = st.start, end = st.end;
  while (start < end) {
    let r;
    if (a.src === 'drive') {
      r = await api('/api/upload/video', { method: 'POST', body: JSON.stringify({ account, phase: 'chunk', session: st.session, start, end, drive_id: a.drive_id }) });
    } else {
      const q = new URLSearchParams({ account, phase: 'chunk', session: st.session, start, end });
      r = await fetch(`/api/upload/video?${q}`, { method: 'POST', body: a.file.slice(start, end), headers: { 'Content-Type': 'application/octet-stream' } }).then(okJson);
    }
    start = r.start; end = r.end;
    a.progress = Math.min(0.95, start / size); refreshRows();
  }
  await api('/api/upload/video', { method: 'POST', body: JSON.stringify({ account, phase: 'finish', session: st.session, name: a.name }) });
  a.status = 'processing'; a.progress = 1; refreshRows();
  for (let i = 0; i < 120; i++) {
    await new Promise((r) => setTimeout(r, i < 6 ? 4000 : 8000));
    const s = await api('/api/upload/video', { method: 'POST', body: JSON.stringify({ account, phase: 'status', video_id: a.video_id }) });
    if (s.error) throw new Error(s.error);
    if (s.ready && s.thumb) { a.thumb = s.thumb; a.status = 'ready'; return; }
  }
  throw new Error('Meta is taking unusually long to process this video. Check it in Ads Manager.');
}
async function okJson(res) {
  const b = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(b.error || `Upload failed (${res.status})`);
  return b;
}

// ---------- turning files into ads ----------
const isVertical = (f) => (f.w && f.h ? f.h / f.w >= 1.6 : false) || VERT_RE.test(stripExt(f.name)) || VERT_RE.test(f.folder || '');

function defaultCopy() {
  const p = L.proven[0];
  return p ? { body: p.body, title: p.title || '', copySrc: 'proven' } : { body: '', title: '', copySrc: 'new' };
}

function newItem(kind, extra) {
  return { key: uid++, kind, selected: false, cta: '', link: '', override: null, ...defaultCopy(), ...extra };
}

function asset(f, src) {
  return { key: uid++, name: f.name, kind: f.kind, src, drive_id: f.id, file: f.file || null, size: f.size, w: f.w, h: f.h,
    duration: f.duration, preview: f.thumb || f.preview || null, status: 'queued', progress: 0 };
}

// Files with the same name in two sizes become one ad: 4:5 for feeds, 9:16 for Stories and Reels.
function addFiles(files, src) {
  const groups = new Map();
  files.forEach((f) => { const k = baseKey(f.name) + ':' + f.kind; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(f); });
  let paired = 0;
  for (const list of groups.values()) {
    const vert = list.filter(isVertical);
    const feed = list.filter((f) => !isVertical(f));
    if (feed.length === 1 && vert.length === 1) {
      const fa = asset(feed[0], src), va = asset(vert[0], src);
      L.items.push(newItem(fa.kind, { name: cleanName(feed[0].name), feed: fa, vertical: va }));
      enqueue(fa); enqueue(va); paired++;
    } else {
      list.forEach((f) => { const a = asset(f, src); L.items.push(newItem(a.kind, { name: cleanName(f.name), feed: a, vertical: null })); enqueue(a); });
    }
  }
  return paired;
}

function addCarousel(files, src, name) {
  const cards = files.slice(0, 10).map((f) => ({ ...asset(f, src), headline: '', link: '' }));
  L.items.push(newItem('carousel', { name: cleanName(name || 'CAROUSEL'), cards, feed: null, vertical: null }));
  cards.forEach(enqueue);
}

async function readLocal(file) {
  const kind = file.type.startsWith('video/') ? 'video' : file.type.startsWith('image/') ? 'image' : null;
  if (!kind) return null;
  const url = URL.createObjectURL(file);
  const dims = await new Promise((resolve) => {
    if (kind === 'image') { const i = new Image(); i.onload = () => resolve({ w: i.naturalWidth, h: i.naturalHeight }); i.onerror = () => resolve({}); i.src = url; }
    else { const v = document.createElement('video'); v.preload = 'metadata'; v.muted = true; v.onloadedmetadata = () => resolve({ w: v.videoWidth, h: v.videoHeight, duration: v.duration }); v.onerror = () => resolve({}); v.src = url; }
  });
  return { name: file.name, kind, size: file.size, file, preview: kind === 'image' ? url : null, localVideo: kind === 'video' ? url : null, ...dims };
}

// ---------- shared settings form (launcher step 2 and Templates page) ----------
function chip(label, attr) { return `<span class="chipx">${esc(label)}<button type="button" ${attr} aria-label="Remove ${esc(label)}">✕</button></span>`; }

function audienceList(s, opts, which) {
  const key = which === 'inc' ? 'include_audiences' : 'exclude_audiences';
  const chosen = s[key] || [];
  const list = (opts && opts.audiences) || [];
  return `<details class="pick"><summary class="in" style="display:flex;align-items:center">${chosen.length ? esc(chosen.map((a) => a.name).join(', ')) : `<span class="muted">${which === 'inc' ? 'Everyone (no custom audience)' : 'No exclusions'}</span>`}</summary>
    <div class="pick-pop">${list.length ? list.map((a) => `<label class="ck"><input type="checkbox" data-aud="${key}" value="${esc(a.id)}" data-name="${esc(a.name)}" ${chosen.some((c) => c.id === a.id) ? 'checked' : ''}> ${esc(a.name)}</label>`).join('') : '<span class="muted">No custom audiences in this account.</span>'}</div></details>`;
}

function settingsForm(s, opts, ctx, { forTemplate = false, kind } = {}) {
  const cur = acctOf(ctx).currency || '';
  const isCBO = s.budget_mode === 'CBO';
  const pages = (opts && opts.pages) || [];
  const page = pages.find((p) => p.id === s.page_id);
  const pixels = (opts && opts.pixels) || [];
  const testingKind = kind === 'testing';
  return `<div class="cols3">
  <div class="panel">
    <h2>Campaign</h2>
    <label class="f">Campaign name ${testingKind ? '(used once, for the standing testing campaign)' : ''}<input class="in mono" data-s="campaign_name" value="${esc(s.campaign_name)}"></label>
    <div class="muted" style="font-size:12px;margin-top:-6px">Will be named <b class="mono" id="namePrev" style="color:var(--ink)">${esc(previewName(s.campaign_name, ctx))}</b>. {account} = account name, {date} = launch date. Keep [TEST] or [SCALE] at the start so the rules know the campaign type.</div>
    <div class="row">
      <label class="f" style="flex:1 1 120px">Objective<select class="in" disabled><option>Sales</option></select></label>
      <label class="f" style="flex:1 1 140px">Budget type<select class="in" data-s="budget_mode"><option value="ABO" ${!isCBO ? 'selected' : ''}>ABO (ad set)</option><option value="CBO" ${isCBO ? 'selected' : ''}>CBO (campaign)</option></select></label>
    </div>
    <label class="f">${isCBO ? 'Campaign daily budget' : 'Daily budget per ad set'} (${esc(cur)})<input class="in" type="number" min="1" step="any" data-s="daily_budget" value="${esc(s.daily_budget)}"></label>
    <label class="f">Pixel (Purchase event)<select class="in" data-s="pixel_id"><option value="">Choose pixel…</option>${pixels.map((p) => `<option value="${esc(p.id)}" ${p.id === s.pixel_id ? 'selected' : ''}>${esc(p.name)} · ${esc(p.id)}</option>`).join('')}</select></label>
    <label class="f">Attribution<select class="in" data-s="attribution">${[['7d1d', '7-day click, 1-day view'], ['7d0d', '7-day click'], ['1d1d', '1-day click, 1-day view'], ['1d0d', '1-day click']].map(([k, l]) => `<option value="${k}" ${s.attribution === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label class="f">Ad set name ${testingKind ? '({ad} = the ad\'s name)' : ''}<input class="in mono" data-s="adset_name" value="${esc(s.adset_name)}"></label>
  </div>
  <div class="panel">
    <div class="row" style="justify-content:space-between"><h2>Ad set &amp; targeting</h2><span class="muted" style="font-size:12px">${forTemplate ? 'Defaults for every launch' : 'From template · edit anything'}</span></div>
    ${!forTemplate && perAd() ? '<div class="muted" style="font-size:12px;margin-top:-6px">Applies to every new ad set in this launch. Change one ad set from its row in step 3.</div>' : ''}
    <div class="f">Locations
      <div class="in chips">${(s.countries || []).map((c) => chip(c, `data-rmc="${esc(c)}"`)).join('')}${(s.regions || []).map((r) => chip(r.name, `data-rmr="${esc(r.key)}"`)).join('')}${(s.cities || []).map((r) => chip(r.name, `data-rmy="${esc(r.key)}"`)).join('')}
        <input id="geoQ" placeholder="+ country, region or city" aria-label="Add a location" autocomplete="off"></div>
      <div id="geoRes" class="geo-res"></div>
    </div>
    <div class="row">
      <label class="f" style="flex:1 1 80px">Age from<select class="in" data-s="age_min" data-num>${Array.from({ length: 48 }, (_, i) => i + 18).map((a) => `<option ${Number(s.age_min) === a ? 'selected' : ''}>${a}</option>`).join('')}</select></label>
      <label class="f" style="flex:1 1 80px">to<select class="in" data-s="age_max" data-num>${Array.from({ length: 48 }, (_, i) => i + 18).map((a) => `<option value="${a}" ${Number(s.age_max) === a ? 'selected' : ''}>${a === 65 ? '65+' : a}</option>`).join('')}</select></label>
      <label class="f" style="flex:1 1 100px">Gender<select class="in" data-s="genders" data-num><option value="0" ${!Number(s.genders) ? 'selected' : ''}>All</option><option value="1" ${Number(s.genders) === 1 ? 'selected' : ''}>Men</option><option value="2" ${Number(s.genders) === 2 ? 'selected' : ''}>Women</option></select></label>
    </div>
    <label class="f">Include custom audiences${audienceList(s, opts, 'inc')}</label>
    <label class="f">Exclude (e.g. past purchasers)${audienceList(s, opts, 'exc')}</label>
    <div class="f">Advantage+ audience
      <label class="toggle in"><input type="checkbox" data-s="advantage_audience" data-bool ${s.advantage_audience ? 'checked' : ''}><span class="sw"></span><b>${s.advantage_audience ? 'On' : 'Off'}</b>
      <span class="muted" style="font-size:12px;margin-left:auto">${s.advantage_audience ? 'age &amp; gender are suggestions' : 'age &amp; gender are hard limits'}</span></label></div>
    <label class="f">Placements<select class="in" data-s="placements"><option value="advantage" ${s.placements !== 'manual' ? 'selected' : ''}>Advantage+ placements</option><option value="manual" ${s.placements === 'manual' ? 'selected' : ''}>Choose placements</option></select></label>
    ${s.placements === 'manual' ? `<div class="poslist"><b>Facebook</b>${FB_POS.map(([k, l]) => `<label class="ck"><input type="checkbox" data-pos="facebook" value="${k}" ${(s.manual.facebook || []).includes(k) ? 'checked' : ''}> ${l}</label>`).join('')}
      <b>Instagram</b>${IG_POS.map(([k, l]) => `<label class="ck"><input type="checkbox" data-pos="instagram" value="${k}" ${(s.manual.instagram || []).includes(k) ? 'checked' : ''}> ${l}</label>`).join('')}</div>` : ''}
  </div>
  <div class="panel">
    <h2>Identity &amp; link</h2>
    <label class="f">Facebook Page<select class="in" data-s="page_id"><option value="">Choose Page…</option>${pages.map((p) => `<option value="${esc(p.id)}" ${p.id === s.page_id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
    <div class="f">Instagram account<div class="in" style="display:flex;align-items:center">${page && page.ig ? '@' + esc(page.ig.username || page.ig.id) : s.page_id ? '<span class="muted">This Page has no Instagram account connected</span>' : '<span class="muted">Comes from the Page</span>'}</div></div>
    <label class="f">Website link<input class="in" data-s="link" value="${esc(s.link)}" placeholder="https://…"></label>
    <label class="f">URL parameters<input class="in mono" style="font-size:12px" data-s="url_tags" value="${esc(s.url_tags)}"></label>
    <label class="f">Button<select class="in" data-s="cta">${CTAS.map(([k, l]) => `<option value="${k}" ${s.cta === k ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <details><summary class="muted" style="font-size:12px;cursor:pointer">EU targeting: beneficiary &amp; payer</summary>
      <label class="f">Who benefits from the ads<input class="in" data-s="dsa_beneficiary" value="${esc(s.dsa_beneficiary)}"></label>
      <label class="f">Who pays for the ads<input class="in" data-s="dsa_payor" value="${esc(s.dsa_payor)}"></label></details>
  </div>
  <div class="panel lockbox">
    <div class="row" style="justify-content:space-between"><h2>Meta automatic features</h2><span class="lock">ALL OFF · LOCKED</span></div>
    <div class="muted" style="font-size:13px">Switched off on every ad this tool creates, then read back from Meta after launch.</div>
    <div class="offs"><span>✕ Standard enhancements</span><span>✕ AI text variations</span><span>✕ Image expansion &amp; touch-ups</span><span>✕ Video touch-ups &amp; auto-crop</span>
      <span>✕ Music</span><span>✕ Relevant comments</span><span>✕ Site links &amp; extensions</span><span>✕ Image animation &amp; 3D</span>
      <span>✕ Generated backgrounds</span><span>✕ Dynamic description</span><span>✕ Translations</span><span>✕ Multi-advertiser ads</span></div>
    <div class="muted" style="font-size:12px">Every ad is created <b style="color:var(--ink)">Paused</b>. You switch it on in Ads Manager.</div>
  </div></div>`;
}

let geoTimer = null;
function wireSettings(main, s, opts, onStructural) {
  $$('[data-s]', main).forEach((el) => {
    const k = el.dataset.s;
    const ev = el.tagName === 'SELECT' || el.type === 'checkbox' ? 'change' : 'input';
    el.addEventListener(ev, () => {
      let v = el.type === 'checkbox' ? el.checked : el.value;
      if (el.dataset.num !== undefined) v = Number(v);
      if (k === 'daily_budget') v = Number(v);
      s[k] = v;
      if (k === 'page_id') {
        const p = ((opts && opts.pages) || []).find((x) => x.id === v);
        s.page_name = p ? p.name : ''; s.ig_user_id = p && p.ig ? p.ig.id : ''; s.ig_name = p && p.ig ? p.ig.username || '' : '';
      }
      if (k === 'campaign_name' && $('#namePrev', main)) $('#namePrev', main).textContent = previewName(v, ctxRef);
      if (k === 'age_min' && s.age_max < v) s.age_max = v;
      if (k === 'age_max' && s.age_min > v) s.age_min = v;
      if (ev === 'change') onStructural();
    });
  });
  $$('[data-aud]', main).forEach((c) => c.onchange = () => {
    const key = c.dataset.aud;
    s[key] = (s[key] || []).filter((a) => a.id !== c.value);
    if (c.checked) s[key].push({ id: c.value, name: c.dataset.name });
    const det = c.closest('details');
    det.querySelector('summary').innerHTML = s[key].length ? esc(s[key].map((a) => a.name).join(', ')) : `<span class="muted">${key === 'include_audiences' ? 'Everyone (no custom audience)' : 'No exclusions'}</span>`;
  });
  $$('[data-pos]', main).forEach((c) => c.onchange = () => {
    const set = new Set(s.manual[c.dataset.pos] || []);
    c.checked ? set.add(c.value) : set.delete(c.value);
    s.manual[c.dataset.pos] = [...set];
  });
  $$('[data-rmc]', main).forEach((b) => b.onclick = () => { s.countries = s.countries.filter((x) => x !== b.dataset.rmc); onStructural(); });
  $$('[data-rmr]', main).forEach((b) => b.onclick = () => { s.regions = s.regions.filter((x) => String(x.key) !== b.dataset.rmr); onStructural(); });
  $$('[data-rmy]', main).forEach((b) => b.onclick = () => { s.cities = s.cities.filter((x) => String(x.key) !== b.dataset.rmy); onStructural(); });
  const q = $('#geoQ', main), res = $('#geoRes', main);
  if (q) q.oninput = () => {
    clearTimeout(geoTimer);
    const v = q.value.trim();
    if (v.length < 2) { res.innerHTML = ''; return; }
    geoTimer = setTimeout(async () => {
      try {
        const r = await api(`/api/geo?q=${encodeURIComponent(v)}`);
        res.innerHTML = r.results.length ? r.results.map((g, i) => `<button type="button" data-geo="${i}">${esc(g.name)}<span class="muted"> · ${esc(g.type)}${g.region ? ', ' + esc(g.region) : ''}${g.country ? ', ' + esc(g.country) : ''}</span></button>`).join('') : '<div class="muted" style="padding:8px">No matches</div>';
        $$('[data-geo]', res).forEach((b) => b.onclick = () => {
          const g = r.results[Number(b.dataset.geo)];
          if (g.type === 'country') { if (!s.countries.includes(g.key)) s.countries.push(g.key); }
          else if (g.type === 'region') { if (!s.regions.some((x) => x.key === g.key)) s.regions.push({ key: g.key, name: g.name }); }
          else if (!s.cities.some((x) => x.key === g.key)) s.cities.push({ key: g.key, name: g.name + (g.region ? ', ' + g.region : ''), radius: 25 });
          onStructural();
        });
      } catch (e) { res.innerHTML = `<div class="muted" style="padding:8px">${esc(e.message)}</div>`; }
    }, 300);
  };
}

// ---------- step 1–2 ----------
function steps() {
  const st = [[1, '1–2 · Campaign & settings'], [3, '3 · Creatives & copy'], [4, '4 · Review & launch']];
  return `<div class="steps">${st.map(([n, l]) => `<button class="${L.step === n ? 'on' : L.step > n ? 'past' : ''}" data-step="${n}" ${L.launch ? 'disabled' : ''}>${l}</button>`).join('')}</div>`;
}

function step1(ctx) {
  const t = tpl();
  const camps = (L.opts && L.opts.campaigns) || [];
  const standing = t && t.kind === 'testing' && t.settings.testing_campaign_id ? camps.find((c) => c.id === t.settings.testing_campaign_id) : null;
  return `<div class="panel">
    <div class="row" style="align-items:flex-start;gap:20px">
      <div class="f" style="flex:1 1 300px">What are you launching?
        <div class="seg big"><a href="javascript:void 0" data-mode="new" class="${L.mode === 'new' ? 'on' : ''}">New campaign</a><a href="javascript:void 0" data-mode="existing" class="${L.mode === 'existing' ? 'on' : ''}">Add ads to an existing campaign</a></div></div>
    </div>
    ${L.mode === 'new' ? `<div class="f">Template
      <div class="tpls">${L.templates.map((x) => `<button class="tplc ${x.id === L.tplId ? 'on' : ''}" data-tpl="${x.id}"><b>${esc(x.name)}</b><span>${x.kind === 'testing' ? 'ABO · one new ad set per creative, inside your standing testing campaign' : 'CBO · one ad set · campaign budget · existing post IDs allowed'}</span></button>`).join('')}
      ${ctx.can('templates') ? '<a class="tplc add" href="#/templates">+ Edit templates</a>' : ''}</div></div>
      ${t && t.kind === 'testing' ? `<div class="note" style="background:var(--accent-soft);border-color:#C9D5F8;color:var(--accent-ink)">${standing ? `New ad sets go into <b>${esc(standing.name)}</b> (${esc(standing.effective_status.toLowerCase())}).` : 'The first launch creates the standing testing campaign; later launches add new ad sets to it.'}</div>` : ''}`
    : `<div class="row">
      <label class="f" style="flex:1 1 300px">Campaign<select class="in" id="exCamp"><option value="">Choose campaign…</option>${camps.map((c) => `<option value="${esc(c.id)}" ${c.id === L.existing.campaign_id ? 'selected' : ''}>${esc(c.name)} · ${esc(String(c.effective_status).toLowerCase())}</option>`).join('')}</select></label>
      <label class="f" style="flex:1 1 300px">Ad set<select class="in" id="exSet" ${L.existing.campaign_id ? '' : 'disabled'}>
        <option value="__new" ${L.existing.newAdsets ? 'selected' : ''}>New ad set for each creative</option>
        ${L.existing.adsets.map((a) => `<option value="${esc(a.id)}" ${!L.existing.newAdsets && a.id === L.existing.adset_id ? 'selected' : ''}>${esc(a.name)} · ${esc(String(a.effective_status).toLowerCase())}</option>`).join('')}</select></label>
      </div>
      <div class="muted" style="font-size:13px">${L.existing.newAdsets ? 'Each creative gets its own new ad set in this campaign, with the targeting below.' : "New ads use this ad set's targeting, budget and placements as they are. Only the identity, link and automatic-features settings below apply."}</div>
      <label class="f" style="max-width:420px">Settings from template<select class="in" id="exTpl">${L.templates.map((x) => `<option value="${x.id}" ${x.id === L.tplId ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>`}
  </div>
  ${L.opts && L.opts.errors && L.opts.errors.length ? `<div class="note err">Some details couldn't be loaded from Meta: ${esc(L.opts.errors.join(' · '))}</div>` : ''}
  ${L.settings ? settingsForm(L.settings, L.opts, ctx, { kind: L.mode === 'new' && t ? t.kind : null }) : ''}
  <div class="row" style="justify-content:flex-end">${ctx.can('templates') && L.tplId ? `<button class="btn sm" id="saveTpl">Save these settings to "${esc((tpl() || {}).name || '')}"</button>` : ''}<button class="btn dark" id="next1">Next: creatives →</button></div>`;
}

// ---------- step 3 ----------
function statusBadge(a) {
  if (!a) return '';
  if (a.status === 'ready') return '<span class="ok">✓ in Meta</span>';
  if (a.status === 'error') return `<span class="bad" title="${esc(a.error)}">✕ ${esc((a.error || 'failed').slice(0, 60))}</span>`;
  if (a.status === 'processing') return '<span class="muted">Meta is processing…</span>';
  if (a.status === 'uploading') return `<span class="muted">Uploading ${Math.round((a.progress || 0) * 100)}%</span>`;
  return '<span class="muted">Waiting…</span>';
}
function thumb(a, cls = '') {
  const src = a && (a.thumb || a.preview);
  return `<div class="th ${cls}">${src ? `<img src="${esc(src)}" alt="" referrerpolicy="no-referrer" loading="lazy">` : a && a.kind === 'video' ? '▶' : ''}</div>`;
}

function creativeCell(it) {
  if (it.kind === 'post') return `<div class="cc"><div class="th">#</div><div><b>Existing post</b><div class="muted mono" style="font-size:11px">${esc(it.post_id)}</div><div class="muted" style="font-size:11px">Keeps its likes and comments</div></div></div>`;
  if (it.kind === 'carousel') return `<div class="cc"><div class="stack">${it.cards.slice(0, 3).map((c) => thumb(c, 'sm')).join('')}</div><div><b>${esc(it.name)}</b><div class="muted" style="font-size:12px">Carousel · ${it.cards.length} cards</div><div style="font-size:11px">${it.cards.filter((c) => c.status === 'ready').length}/${it.cards.length} in Meta</div></div></div>`;
  const f = it.feed, v = it.vertical;
  return `<div class="cc"><div class="pair"><div>${thumb(f)}<span>${v ? '4:5' : f.w && f.h ? (f.h / f.w >= 1.6 ? '9:16' : f.h === f.w ? '1:1' : '4:5') : ''}</span></div>${v ? `<div>${thumb(v, 'v')}<span>9:16</span></div>` : ''}</div>
    <div style="min-width:0"><b class="fname">${esc(f.name)}</b><div class="muted" style="font-size:12px">${f.kind === 'video' ? 'Video' : 'Image'}${f.duration ? ' · ' + Math.round(f.duration) + 's' : ''} · ${f.src === 'drive' ? 'Drive' : 'Uploaded'}</div>
    <div style="font-size:11px">${statusBadge(f)}${v ? ` · 9:16 ${statusBadge(v)}` : ''}</div>
    ${v ? '<div class="okline">Feed + Stories/Reels paired</div>' : `<button class="linkbtn" data-add916="${it.key}">+ Add 9:16 version</button>`}
    ${perAd() ? `<div class="adsetline">${it.override ? `<span class="ovr">Ad set changed: ${esc(ovText(it.override))}</span>` : 'Ad set: launch settings'} · <button class="linkbtn" data-ov="${it.key}">Edit</button></div>` : ''}
    </div></div>`;
}
function ovText(o) {
  const parts = [];
  if (o.genders) parts.push(o.genders === 1 ? 'Men' : 'Women');
  if (o.age_min || o.age_max) parts.push(`${o.age_min || 18}–${o.age_max || 65}`);
  if (o.advantage_audience === false) parts.push('A+ audience off');
  if (o.advantage_audience === true) parts.push('A+ audience on');
  if (o.countries) parts.push(o.countries.join(', '));
  return parts.join(' · ') || 'custom';
}

function overridePanel(it) {
  const s = L.settings, o = it.override || {};
  const val = (k) => (o[k] != null ? o[k] : s[k]);
  return `<tr class="ovrow"><td colspan="6"><div class="panel" style="background:#FBFBF9">
    <b>Ad set for ${esc(it.name)} only</b>
    <div class="row">
      <label class="f">Countries (codes)<input class="in mono" id="ovC" value="${esc((o.countries || s.countries || []).join(', '))}" style="width:180px"></label>
      <label class="f">Age from<input class="in" id="ovA1" type="number" min="18" max="65" value="${esc(val('age_min'))}" style="width:90px"></label>
      <label class="f">to<input class="in" id="ovA2" type="number" min="18" max="65" value="${esc(val('age_max'))}" style="width:90px"></label>
      <label class="f">Gender<select class="in" id="ovG"><option value="0">All</option><option value="1" ${Number(val('genders')) === 1 ? 'selected' : ''}>Men</option><option value="2" ${Number(val('genders')) === 2 ? 'selected' : ''}>Women</option></select></label>
      <label class="ck" style="margin-top:20px"><input type="checkbox" id="ovAA" ${val('advantage_audience') ? 'checked' : ''}> Advantage+ audience on</label>
    </div>
    <div class="row"><button class="btn sm" data-ovreset="${it.key}">Use launch settings</button><button class="btn sm dark" data-ovsave="${it.key}">Save for this ad set</button></div>
  </div></td></tr>`;
}

function rowHtml(it) {
  const ctaSel = `<select class="in sm" data-f="cta" data-k="${it.key}" aria-label="Button">${[['', 'Template button'], ...CTAS].map(([k, l]) => `<option value="${k}" ${it.cta === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  const copy = it.kind === 'post'
    ? '<td colspan="2" class="muted" style="font-size:12px;white-space:normal">Uses the post\'s own copy, likes and comments (Meta doesn\'t allow changing it)</td><td class="muted" style="font-size:12px">From post</td>'
    : `<td><span class="src ${it.copySrc}">${it.copySrc === 'proven' ? '★ PROVEN' : 'NEW COPY'}</span>
        <textarea class="in" rows="3" data-f="body" data-k="${it.key}" aria-label="Primary text for ${esc(it.name)}" placeholder="Primary text">${esc(it.body)}</textarea></td>
      <td><input class="in" data-f="title" data-k="${it.key}" value="${esc(it.title)}" placeholder="Headline" aria-label="Headline"></td>
      <td>${ctaSel}<input class="in sm" data-f="link" data-k="${it.key}" value="${esc(it.link)}" placeholder="Template link" aria-label="Link" style="margin-top:6px"></td>`;
  return `<tr data-row="${it.key}">
    <td><input type="checkbox" data-sel="${it.key}" ${it.selected ? 'checked' : ''} aria-label="Select ${esc(it.name)}"></td>
    <td>${creativeCell(it)}</td>
    <td><input class="in mono" data-f="name" data-k="${it.key}" value="${esc(it.name)}" aria-label="Ad name" style="font-size:12px"></td>
    ${copy}
    <td><button class="btn sm" data-del="${it.key}" aria-label="Remove ${esc(it.name)}">✕</button></td>
  </tr>${L.ovOpen === it.key ? overridePanel(it) : ''}`;
}

function step3(ctx) {
  const sel = L.items.filter((i) => i.selected);
  const cur = acctOf(ctx).currency;
  return `<div class="cols2">
  <div class="panel" style="flex:2 1 560px">
    <h2>Add creatives</h2>
    <div class="seg"><a href="javascript:void 0" data-src="drive" class="${L.source === 'drive' ? 'on' : ''}">Google Drive link</a><a href="javascript:void 0" data-src="upload" class="${L.source === 'upload' ? 'on' : ''}">Upload from computer</a>${L.mode === 'new' && !isTesting() || L.mode === 'existing' ? `<a href="javascript:void 0" data-src="post" class="${L.source === 'post' ? 'on' : ''}">Existing post IDs</a>` : ''}</div>
    ${L.source === 'drive' ? (L.drive.connected ? `<form class="row" id="driveForm"><input class="in" id="driveLink" style="flex:1 1 320px" placeholder="https://drive.google.com/drive/folders/…" value="${esc(L.link)}" aria-label="Drive link">
        <button class="btn sm dark" ${L.busyList ? 'disabled' : ''}>${L.busyList ? 'Reading…' : 'Add from Drive'}</button></form>
      <div class="row" style="font-size:13px"><label class="ck"><input type="radio" name="fm" value="each" ${L.folderMode === 'each' ? 'checked' : ''}> Folder = one ad per file</label><label class="ck"><input type="radio" name="fm" value="carousel" ${L.folderMode === 'carousel' ? 'checked' : ''}> Folder = one carousel ad (files in name order)</label></div>
      <div class="muted" style="font-size:12px">Paste a file or folder link. Drive is connected for ${L.drive.minutes} more minutes (read-only).</div>`
      : `<div class="row"><button class="btn sm dark" id="driveConnect">Connect Google Drive (read-only)</button><span class="muted" style="font-size:12px">Opens Google once, then comes back here. Access lasts an hour and is only used to copy files into Meta.</span></div>`)
    : L.source === 'upload' ? `<label class="drop" id="drop"><input type="file" id="fileIn" multiple accept="image/*,video/*" hidden><b>Choose files</b> or drop them here<span class="muted">Images and videos · large videos upload in pieces</span></label>
      <label class="ck" style="font-size:13px"><input type="checkbox" id="asCarousel"> These files are one carousel ad</label>`
    : `<form id="postForm" class="f">Post IDs, one per line (from a creative's page: "Post ID")<textarea class="in mono" id="postIds" rows="3" placeholder="613385725188293_1513250950446574">${esc(L.postIds)}</textarea><button class="btn sm dark" style="align-self:flex-start">Add posts</button></form>`}
    <div class="note" style="background:var(--accent-soft);border-color:#C9D5F8;color:var(--accent-ink)"><b>Feed + Stories/Reels pairs are automatic.</b> Two files with the same name in different sizes (e.g. SPY_H1_UGC_v3 in 4:5 and 9:16) become one ad: 4:5 in feeds, 9:16 in Stories and Reels.</div>
  </div>
  <aside class="panel" style="flex:1 1 300px">
    <h2>Proven copy</h2>
    <div class="muted" style="font-size:12px">Top 3 primary texts in this account with at least ${esc(moneyIn(cur, L.provenMin, 0))} spent, ranked by ROAS</div>
    ${L.proven.length ? L.proven.map((p, i) => `<div class="pc"><div class="pc-t">${esc(p.body.length > 180 ? p.body.slice(0, 178) + '…' : p.body)}</div>
      <div class="muted" style="font-size:12px">${p.roas != null ? p.roas.toFixed(2) + 'x ROAS · ' : ''}${esc(moneyIn(cur, p.spend, 0))} spent · ${Math.round(p.purchases)} purchases${p.title ? ` · headline "${esc(p.title.slice(0, 40))}"` : ''}</div>
      <button class="btn sm" data-useproven="${i}" ${sel.length ? '' : 'disabled'}>Use on ${sel.length ? sel.length + ' selected' : 'selected'}</button></div>`).join('')
    : '<div class="muted" style="font-size:13px">No primary text has reached the minimum spend yet. Write new copy below.</div>'}
  </aside></div>
  <div class="row"><b>${L.items.length} ads</b><span class="muted">· ${sel.length} selected</span>
    <button class="btn sm" id="selAll">${sel.length === L.items.length && L.items.length ? 'Select none' : 'Select all'}</button>
    <button class="btn sm" id="bulkBody" ${sel.length ? '' : 'disabled'}>Set primary text for selected</button>
    <button class="btn sm" id="bulkTitle" ${sel.length ? '' : 'disabled'}>Set headline</button>
    <button class="btn sm" id="bulkLink" ${sel.length ? '' : 'disabled'}>Set link</button></div>
  ${L.items.length ? `<div class="tablebox"><table class="t ctable"><thead><tr><th scope="col"></th><th scope="col">Creative</th><th scope="col">Ad name</th><th scope="col">Primary text</th><th scope="col">Headline</th><th scope="col">Button · link</th><th scope="col"></th></tr></thead>
    <tbody>${L.items.map(rowHtml).join('')}</tbody></table></div>` : '<div class="empty">No creatives yet. Add them from Drive, your computer, or post IDs.</div>'}
  <input type="file" id="add916In" accept="image/*,video/*" hidden>
  <div class="row" style="justify-content:space-between"><button class="btn" data-step="1">← Back</button><button class="btn dark" id="next3" ${L.items.length ? '' : 'disabled'}>Next: review →</button></div>`;
}

// ---------- step 4 ----------
function summary(ctx) {
  const s = L.settings, t = tpl();
  const cur = acctOf(ctx).currency;
  const n = L.items.length;
  const vids = L.items.filter((i) => i.kind === 'video').length, imgs = L.items.filter((i) => i.kind === 'image').length;
  const car = L.items.filter((i) => i.kind === 'carousel').length, posts = L.items.filter((i) => i.kind === 'post').length;
  const pairs = L.items.filter((i) => i.vertical).length;
  const camps = (L.opts && L.opts.campaigns) || [];
  let campLine;
  if (L.mode === 'existing') campLine = `<b>${esc((camps.find((c) => c.id === L.existing.campaign_id) || {}).name || L.existing.campaign_id)}</b> (existing)`;
  else if (isTesting()) {
    const st = camps.find((c) => c.id === t.settings.testing_campaign_id);
    campLine = st ? `<b>${esc(st.name)}</b> (your standing testing campaign)`
      : t.settings.testing_campaign_id ? `Your standing testing campaign (ID ${esc(t.settings.testing_campaign_id)}). If it was deleted, a new one is created.`
      : `New: <b class="mono">${esc(previewName(s.campaign_name, ctx))}</b> · becomes your standing testing campaign`;
  } else campLine = `New: <b class="mono">${esc(previewName(s.campaign_name, ctx))}</b> · Sales · CBO ${esc(moneyIn(cur, s.daily_budget))}/day`;
  const geo = [...(s.countries || []), ...(s.regions || []).map((r) => r.name), ...(s.cities || []).map((c) => c.name)].join(', ');
  const adsetLine = target() === 'existing_adset'
    ? `<b>${esc((L.existing.adsets.find((a) => a.id === L.existing.adset_id) || {}).name || '')}</b> (existing, unchanged)`
    : `${perAd() ? `${n} new ad sets, one per creative, ${esc(moneyIn(cur, s.daily_budget))}/day each` : 'One new ad set'} · ${esc(geo)} · ${s.age_min}–${s.age_max === 65 ? '65+' : s.age_max} · ${['all genders', 'men', 'women'][Number(s.genders) || 0]} · Advantage+ audience ${s.advantage_audience ? 'on' : 'off'} · ${s.placements === 'manual' ? 'chosen placements' : 'Advantage+ placements'} · Purchase`;
  const kinds = [vids && `${vids} video${vids > 1 ? 's' : ''}${pairs ? ` (${pairs} with Feed + Stories/Reels versions)` : ''}`, imgs && `${imgs} image${imgs > 1 ? 's' : ''}`, car && `${car} carousel${car > 1 ? 's' : ''}`, posts && `${posts} existing post${posts > 1 ? 's' : ''}`].filter(Boolean).join(', ');
  return `<div class="panel"><h2>What will be created</h2><div class="kv">
    <span>Account</span><b>${esc(acctOf(ctx).name || L.account)}</b>
    <span>Campaign</span><span>${campLine}</span>
    <span>Ad set</span><span>${adsetLine}</span>
    <span>Ads</span><span>${n} ads: ${kinds}</span>
    ${perAd() && L.mode === 'new' ? `<span>Daily spend</span><b>Up to ${esc(moneyIn(cur, n * Number(s.daily_budget)))}/day once you switch them on</b>` : ''}
    <span>Status</span><b>Everything created Paused</b></div></div>`;
}

function step4(ctx) {
  if (L.launch) return progressView(ctx);
  const c = L.check;
  const warn = [];
  L.items.filter((i) => (i.kind === 'video' || i.kind === 'image') && !i.vertical).forEach((i) => warn.push(`${i.name} has no 9:16 version, so Stories and Reels will show the ${i.feed.h && i.feed.w && i.feed.h / i.feed.w >= 1.6 ? '9:16' : '4:5'} one.`));
  const uploading = L.items.some((i) => [i.feed, i.vertical, ...(i.cards || [])].some((a) => a && a.status !== 'ready'));
  const over = L.items.filter((i) => i.override).length;
  return `${summary(ctx)}
  <div class="panel"><h2>Checks</h2><div class="checks">
    <div class="ok">✓ All Meta automatic features off on all ${L.items.length} ads</div>
    ${c ? (c.errors.length ? c.errors.map((e) => `<div class="bad">✕ ${esc(e)}</div>`).join('') : '<div class="ok">✓ Every ad has its file, primary text, Page and link</div>') : '<div class="muted">Checking…</div>'}
    ${uploading ? '<div class="bad">… Some files are still uploading to Meta. Wait until every row shows "✓ in Meta".</div>' : '<div class="ok">✓ Every file is in Meta</div>'}
    ${over ? `<div class="warn">! ${over} ad set${over > 1 ? 's use' : ' uses'} different targeting from the rest (see step 3)</div>` : ''}
    ${warn.map((w) => `<div class="warn">! ${esc(w)}</div>`).join('')}
  </div></div>
  <div class="row"><button class="btn" data-step="3">← Back to creatives</button>
    <button class="btn dark" id="go" ${c && !c.errors.length && !uploading ? '' : 'disabled'}>Create ${L.items.length} ads in Meta (paused)</button></div>`;
}

function progressView(ctx) {
  const l = L.launch;
  const st = l.state || {};
  const items = st.items || [];
  const num = String(L.account).replace('act_', '');
  const running = ['ready', 'running'].includes(l.status);
  const am = st.campaign_id ? `https://adsmanager.facebook.com/adsmanager/manage/ads?act=${num}&selected_campaign_ids=${st.campaign_id}` : null;
  return `<div class="panel"><div class="row" style="justify-content:space-between"><h2>${running ? 'Creating in Meta…' : l.status === 'done' ? 'Done: all ads created, paused' : l.status === 'failed' ? 'Launch failed' : 'Finished with some errors'}</h2>
    ${am ? `<a class="btn sm" href="${esc(am)}" target="_blank" rel="noopener">Open in Ads Manager ↗</a>` : ''}</div>
    ${running ? '<div class="muted" style="font-size:13px">Keep this tab open until it finishes. If it closes, continue from Launch history.</div>' : ''}
    ${st.error ? `<div class="note err">${esc(st.error)}</div>` : ''}
    <div class="prog">
      <div class="${st.campaign_id ? 'ok' : running ? 'muted' : 'bad'}">${st.campaign_id ? '✓' : '…'} Campaign ${st.campaign_name ? `<span class="mono">${esc(st.campaign_name)}</span>` : ''}${st.campaign_created ? ' (new)' : ''}</div>
      ${(l.plan.ads || []).map((a, i) => {
        const it = items[i] || { status: 'pending' };
        const chk = it.check === 'all_off' ? ' · automatic features confirmed off' : Array.isArray(it.check) ? ` · <b class="bad">still on in Meta: ${esc(it.check.join(', '))}</b>` : it.check === 'unknown' ? ' · couldn\'t read back the settings' : '';
        return `<div class="${it.status === 'done' ? 'ok' : it.status === 'error' ? 'bad' : 'muted'}">${it.status === 'done' ? '✓' : it.status === 'error' ? '✕' : '…'} <span class="mono">${esc(a.name)}</span>${it.status === 'error' ? ` — ${esc(it.error)}` : chk}</div>`;
      }).join('')}
    </div>
    ${!running ? `<div class="row"><a class="btn sm" href="#/history">Launch history</a><button class="btn sm dark" id="newLaunch">Start a new launch</button></div>` : ''}
  </div>`;
}

// ---------- rendering & wiring ----------
let mainEl = null, ctxRef = null;
function draw() {
  const ctx = ctxRef;
  const body = !L.settings && !L.templates.length ? '<div class="empty">Loading…</div>' : L.step === 1 ? step1(ctx) : L.step === 3 ? step3(ctx) : step4(ctx);
  mainEl.innerHTML = pageHead('New launch', null, { accounts: ctx.S.accounts, account: ctx.S.account, right: steps(), picker: !L.launch }) + body;
  wire();
}
function refreshRows() {
  if (!mainEl || !L || L.step !== 3) return;
  // Only redraw status lines, so typing isn't interrupted.
  L.items.forEach((it) => {
    const tr = mainEl.querySelector(`tr[data-row="${it.key}"]`);
    if (!tr) return;
    const cell = tr.children[1];
    const html = creativeCell(it);
    if (cell.innerHTML !== html) { cell.innerHTML = html; wireRowButtons(tr); }
  });
}

function itemBy(key) { return L.items.find((i) => i.key === Number(key)); }

function wireRowButtons(root) {
  $$('[data-add916]', root).forEach((b) => b.onclick = () => { const inp = $('#add916In', mainEl); inp.dataset.for = b.dataset.add916; inp.click(); });
  $$('[data-ov]', root).forEach((b) => b.onclick = () => { L.ovOpen = L.ovOpen === Number(b.dataset.ov) ? null : Number(b.dataset.ov); draw(); });
}

function wire() {
  const ctx = ctxRef;
  const acSel = $('#phAcct', mainEl);
  if (acSel) acSel.onchange = async () => {
    if (L.items.length && !confirm('Switch account? The creatives added so far will be cleared.')) { acSel.value = L.account; return; }
    ctx.setAccount(acSel.value); L = null; ctx.reload();
  };
  $$('[data-step]', mainEl).forEach((b) => b.onclick = () => goStep(Number(b.dataset.step)));
  if (L.step === 1) {
    $$('[data-mode]', mainEl).forEach((a) => a.onclick = () => { L.mode = a.dataset.mode; if (L.mode === 'new' && !L.tplId) useTemplate(L.templates[0].id); draw(); });
    $$('[data-tpl]', mainEl).forEach((b) => b.onclick = () => { useTemplate(Number(b.dataset.tpl)); if (isTesting()) L.items = L.items.filter((i) => i.kind !== 'post'); draw(); });
    const ec = $('#exCamp', mainEl);
    if (ec) ec.onchange = async () => {
      L.existing.campaign_id = ec.value; L.existing.adsets = []; L.existing.adset_id = ''; L.existing.newAdsets = false;
      if (ec.value) {
        try { const r = await api(`/api/meta-options?account=${encodeURIComponent(L.account)}&campaign=${ec.value}`); L.existing.adsets = r.adsets; L.existing.adset_id = r.adsets[0] ? r.adsets[0].id : ''; if (!r.adsets.length) L.existing.newAdsets = true; }
        catch (e) { toast(e.message, true); }
      }
      draw();
    };
    const es = $('#exSet', mainEl);
    if (es) es.onchange = () => { L.existing.newAdsets = es.value === '__new'; if (!L.existing.newAdsets) L.existing.adset_id = es.value; L.items.forEach((i) => { if (!perAd()) i.override = null; }); draw(); };
    const et = $('#exTpl', mainEl);
    if (et) et.onchange = () => { useTemplate(Number(et.value)); draw(); };
    if (L.settings) wireSettings(mainEl, L.settings, L.opts, draw);
    const st = $('#saveTpl', mainEl);
    if (st) st.onclick = async () => {
      const t = tpl();
      try {
        const settings = { ...L.settings, testing_campaign_id: t.settings.testing_campaign_id || '' };
        await api('/api/templates', { method: 'POST', body: JSON.stringify({ account: L.account, id: t.id, name: t.name, kind: t.kind, settings }) });
        t.settings = JSON.parse(JSON.stringify(settings));
        toast(`Saved to "${t.name}"`);
      } catch (e) { toast(e.message, true); }
    };
    $('#next1', mainEl).onclick = () => goStep(3);
  }
  if (L.step === 3) wireStep3();
  if (L.step === 4) {
    const go = $('#go', mainEl);
    if (go) go.onclick = startLaunch;
    const nl = $('#newLaunch', mainEl);
    if (nl) nl.onclick = () => { L = null; ctx.reload(); };
  }
}

function goStep(n) {
  if (n >= 3 && L.mode === 'existing' && !L.existing.campaign_id) { toast('Choose the campaign first.', true); return; }
  if (n >= 3 && L.mode === 'existing' && !L.existing.newAdsets && !L.existing.adset_id) { toast('Choose the ad set first.', true); return; }
  L.step = n;
  if (n === 4) { L.check = null; runCheck(); }
  draw();
  window.scrollTo(0, 0);
}

function planFrom() {
  const pick = (a) => (a ? { image_hash: a.image_hash || null, video_id: a.video_id || null, thumb: a.thumb || null } : null);
  return {
    target: target(), adsets: perAd() ? 'per_ad' : 'single', template_id: L.tplId,
    campaign_id: L.existing.campaign_id || null, adset_id: L.existing.newAdsets ? null : L.existing.adset_id || null,
    settings: L.settings,
    ads: L.items.map((i) => ({
      name: i.name, kind: i.kind, body: i.body, title: i.title, cta: i.cta, link: i.link,
      post_id: i.post_id || null, feed: pick(i.feed), vertical: pick(i.vertical),
      cards: i.cards ? i.cards.map((c) => ({ ...pick(c), headline: c.headline, link: c.link })) : null,
      adset_override: perAd() && i.override ? i.override : null
    }))
  };
}

async function runCheck() {
  try { L.check = await api('/api/launch', { method: 'POST', body: JSON.stringify({ account: L.account, plan: planFrom(), check_only: true }) }); }
  catch (e) { L.check = { errors: [e.message] }; }
  if (L.step === 4) draw();
}

async function startLaunch() {
  const b = $('#go', mainEl);
  b.disabled = true; b.textContent = 'Starting…';
  try {
    const r = await api('/api/launch', { method: 'POST', body: JSON.stringify({ account: L.account, plan: planFrom() }) });
    if (!r.ok) { L.check = r; draw(); return; }
    await follow(r.id);
  } catch (e) { toast(e.message, true); b.disabled = false; b.textContent = 'Try again'; }
}

async function follow(id) {
  for (let i = 0; i < 200; i++) {
    const r = await api(`/api/launch/${id}`, { method: 'POST' });
    if (!L) return;
    L.launch = r.launch;
    L.step = 4;
    draw();
    if (!['ready', 'running'].includes(r.launch.status)) {
      if (r.launch.status === 'done') toast('All ads created, paused');
      // A testing launch may have created the standing campaign: reload templates.
      try { L.templates = (await api(`/api/templates?account=${encodeURIComponent(L.account)}`)).templates; } catch { /* fine */ }
      return;
    }
    if (r.busy) await new Promise((res) => setTimeout(res, 3000));
  }
}

function wireStep3() {
  $$('[data-src]', mainEl).forEach((a) => a.onclick = () => { L.source = a.dataset.src; draw(); });
  $$('input[name=fm]', mainEl).forEach((r) => r.onchange = () => { L.folderMode = r.value; });
  const dc = $('#driveConnect', mainEl);
  if (dc) dc.onclick = () => {
    const w = window.open('/api/drive/connect', 'vsdrive', 'width=520,height=680');
    if (!w) location.href = '/api/drive/connect';
  };
  const df = $('#driveForm', mainEl);
  if (df) df.onsubmit = async (e) => {
    e.preventDefault();
    L.link = $('#driveLink', mainEl).value.trim();
    if (!L.link) return;
    L.busyList = true; draw();
    try {
      const r = await api('/api/drive/list', { method: 'POST', body: JSON.stringify({ link: L.link }) });
      if (!r.files.length) toast('No images or videos found there.', true);
      else if (L.folderMode === 'carousel' && r.folder) { addCarousel(r.files, 'drive', r.folder); toast(`Added a carousel with ${Math.min(10, r.files.length)} cards`); }
      else { const p = addFiles(r.files, 'drive'); toast(`Added ${r.files.length} file${r.files.length > 1 ? 's' : ''}${p ? `, ${p} paired as Feed + Stories/Reels` : ''}`); }
      L.link = '';
    } catch (err) {
      if (err.body && err.body.drive === 'disconnected') { L.drive.connected = false; toast('Drive access expired. Connect again.', true); }
      else toast(err.message, true);
    }
    L.busyList = false; draw();
  };
  const fi = $('#fileIn', mainEl), drop = $('#drop', mainEl);
  const takeFiles = async (list) => {
    const files = (await Promise.all([...list].map(readLocal))).filter(Boolean);
    if (!files.length) { toast('Only images and videos can be added.', true); return; }
    if ($('#asCarousel', mainEl) && $('#asCarousel', mainEl).checked) addCarousel(files.sort((a, b) => a.name.localeCompare(b.name)), 'upload', files[0].name.replace(/[_-]?\d+(\.\w+)?$/, ''));
    else { const p = addFiles(files, 'upload'); if (p) toast(`${p} paired as Feed + Stories/Reels`); }
    draw();
  };
  if (fi) fi.onchange = () => takeFiles(fi.files);
  if (drop) {
    drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('over'); };
    drop.ondragleave = () => drop.classList.remove('over');
    drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('over'); takeFiles(e.dataTransfer.files); };
  }
  const pf = $('#postForm', mainEl);
  if (pf) pf.onsubmit = (e) => {
    e.preventDefault();
    const ids = $('#postIds', mainEl).value.split(/[\s,]+/).map((s) => s.trim()).filter((s) => /^\d+(_\d+)?$/.test(s));
    if (!ids.length) { toast('Post IDs look like 613385725188293_1513250950446574', true); return; }
    ids.forEach((id) => L.items.push(newItem('post', { name: `POST_${id.split('_').pop()}`, post_id: id, feed: null, vertical: null })));
    L.postIds = ''; draw();
  };
  const in916 = $('#add916In', mainEl);
  in916.onchange = async () => {
    const it = itemBy(in916.dataset.for);
    const f = in916.files[0] && await readLocal(in916.files[0]);
    if (!it || !f) return;
    if (f.kind !== it.feed.kind) { toast(`The 9:16 version must also be ${it.feed.kind === 'video' ? 'a video' : 'an image'}.`, true); return; }
    it.vertical = asset(f, 'upload'); enqueue(it.vertical); in916.value = ''; draw();
  };
  wireRowButtons(mainEl);
  $$('[data-f]', mainEl).forEach((el) => el.addEventListener(el.tagName === 'SELECT' ? 'change' : 'input', () => {
    const it = itemBy(el.dataset.k);
    it[el.dataset.f] = el.value;
    if (el.dataset.f === 'body' || el.dataset.f === 'title') {
      const p = L.proven.find((x) => x.body === it.body);
      const was = it.copySrc;
      it.copySrc = p ? 'proven' : 'new';
      if (was !== it.copySrc) { const tag = el.closest('td').querySelector('.src'); if (tag) { tag.className = 'src ' + it.copySrc; tag.textContent = it.copySrc === 'proven' ? '★ PROVEN' : 'NEW COPY'; } }
    }
  }));
  $$('[data-sel]', mainEl).forEach((c) => c.onchange = () => { itemBy(c.dataset.sel).selected = c.checked; draw(); });
  $$('[data-del]', mainEl).forEach((b) => b.onclick = () => { L.items = L.items.filter((i) => i.key !== Number(b.dataset.del)); draw(); });
  $('#selAll', mainEl).onclick = () => { const all = L.items.every((i) => i.selected); L.items.forEach((i) => { i.selected = !all; }); draw(); };
  const bulk = (field, label) => () => {
    const v = prompt(`${label} for ${L.items.filter((i) => i.selected).length} selected ads:`);
    if (v == null) return;
    L.items.filter((i) => i.selected && i.kind !== 'post').forEach((i) => { i[field] = v.trim(); if (field === 'body') i.copySrc = L.proven.some((p) => p.body === i.body) ? 'proven' : 'new'; });
    draw();
  };
  $('#bulkBody', mainEl).onclick = bulk('body', 'Primary text');
  $('#bulkTitle', mainEl).onclick = bulk('title', 'Headline');
  $('#bulkLink', mainEl).onclick = bulk('link', 'Website link');
  $$('[data-useproven]', mainEl).forEach((b) => b.onclick = () => {
    const p = L.proven[Number(b.dataset.useproven)];
    L.items.filter((i) => i.selected && i.kind !== 'post').forEach((i) => { i.body = p.body; if (p.title) i.title = p.title; i.copySrc = 'proven'; });
    draw();
  });
  $$('[data-ovsave]', mainEl).forEach((b) => b.onclick = () => {
    const it = itemBy(b.dataset.ovsave);
    const s = L.settings;
    const o = {};
    const cs = $('#ovC', mainEl).value.toUpperCase().split(/[\s,]+/).filter((x) => /^[A-Z]{2}$/.test(x));
    if (cs.length && cs.join() !== (s.countries || []).join()) { o.countries = cs; o.regions = []; o.cities = []; }
    const a1 = Number($('#ovA1', mainEl).value), a2 = Number($('#ovA2', mainEl).value), g = Number($('#ovG', mainEl).value), aa = $('#ovAA', mainEl).checked;
    if (a1 !== Number(s.age_min)) o.age_min = a1;
    if (a2 !== Number(s.age_max)) o.age_max = a2;
    if (g !== Number(s.genders || 0)) o.genders = g;
    if (aa !== !!s.advantage_audience) o.advantage_audience = aa;
    it.override = Object.keys(o).length ? o : null;
    L.ovOpen = null; draw();
  });
  $$('[data-ovreset]', mainEl).forEach((b) => b.onclick = () => { itemBy(b.dataset.ovreset).override = null; L.ovOpen = null; draw(); });
  $('#next3', mainEl).onclick = () => goStep(4);
}

// ---------- Templates page ----------
function templatesView(ctx) {
  const t = TP.templates.find((x) => x.id === TP.sel);
  return `${pageHead('Templates', 'Saved launch settings for this ad account. The launcher starts from these, and anything can still be changed per launch.', { accounts: ctx.S.accounts, account: ctx.S.account })}
  <div class="row">${TP.templates.map((x) => `<button class="tplc ${x.id === TP.sel ? 'on' : ''}" data-tsel="${x.id}"><b>${esc(x.name)}</b><span>${x.kind === 'testing' ? 'Testing' : 'Scaling'} · edited ${esc(fmtWhen(x.updated_at))}</span></button>`).join('')}
    ${TP.canEdit ? '<button class="tplc add" id="tNew">+ New template</button>' : ''}</div>
  ${t ? `<div class="panel"><div class="row" style="align-items:flex-end">
    <label class="f">Name<input class="in" id="tName" value="${esc(t.name)}" style="width:240px"></label>
    <label class="f">Type<select class="in" id="tKind"><option value="testing" ${t.kind === 'testing' ? 'selected' : ''}>Testing: one ad set per creative, standing campaign</option><option value="scaling" ${t.kind === 'scaling' ? 'selected' : ''}>Scaling: new campaign, one ad set</option></select></label>
    ${t.kind === 'testing' ? `<div class="f">Standing testing campaign<div class="in" style="display:flex;align-items:center;gap:8px">${t.settings.testing_campaign_id ? esc(((TP.opts.campaigns || []).find((c) => c.id === t.settings.testing_campaign_id) || {}).name || t.settings.testing_campaign_id) : '<span class="muted">Created on the first launch</span>'}
      <select class="btn sm" id="tStand" aria-label="Choose standing campaign"><option value="">Change…</option><option value="__none">Create a new one on next launch</option>${(TP.opts.campaigns || []).map((c) => `<option value="${esc(c.id)}">${esc(c.name)}</option>`).join('')}</select></div></div>` : ''}
  </div></div>
  ${settingsForm(t.settings, TP.opts, ctx, { forTemplate: true, kind: t.kind })}
  ${TP.canEdit ? `<div class="row" style="justify-content:space-between"><button class="btn sm" id="tDel" style="color:var(--bad)">Delete template</button><button class="btn dark" id="tSave">Save template</button></div>` : '<div class="muted">You can view templates but not change them.</div>'}` : ''}`;
}

function wireTemplates(ctx) {
  const redraw = () => { mainEl.innerHTML = templatesView(ctx); wireTemplates(ctx); };
  const acSel = $('#phAcct', mainEl);
  if (acSel) acSel.onchange = () => { ctx.setAccount(acSel.value); TP = null; L = null; ctx.reload(); };
  $$('[data-tsel]', mainEl).forEach((b) => b.onclick = () => { TP.sel = Number(b.dataset.tsel); redraw(); });
  const t = TP.templates.find((x) => x.id === TP.sel);
  const nw = $('#tNew', mainEl);
  if (nw) nw.onclick = () => {
    const base = JSON.parse(JSON.stringify((t || TP.templates[0]).settings));
    base.testing_campaign_id = '';
    TP.templates.push({ id: -Date.now(), name: 'New template', kind: (t || {}).kind || 'testing', settings: base });
    TP.sel = TP.templates[TP.templates.length - 1].id; redraw();
  };
  if (!t) return;
  wireSettings(mainEl, t.settings, TP.opts, redraw);
  $('#tName', mainEl).oninput = (e) => { t.name = e.target.value; };
  $('#tKind', mainEl).onchange = (e) => { t.kind = e.target.value; if (t.kind === 'testing') { t.settings.budget_mode = 'ABO'; t.settings.adset_name = t.settings.adset_name || '{ad}'; } else t.settings.budget_mode = 'CBO'; redraw(); };
  const stand = $('#tStand', mainEl);
  if (stand) stand.onchange = () => { if (stand.value) { t.settings.testing_campaign_id = stand.value === '__none' ? '' : stand.value; redraw(); } };
  const save = $('#tSave', mainEl);
  if (save) save.onclick = async () => {
    try {
      const r = await api('/api/templates', { method: 'POST', body: JSON.stringify({ account: ctx.S.account, id: t.id > 0 ? t.id : null, name: t.name, kind: t.kind, settings: t.settings }) });
      t.id = r.id; TP.sel = r.id; L = null;
      toast('Template saved'); redraw();
    } catch (e) { toast(e.message, true); }
  };
  const del = $('#tDel', mainEl);
  if (del) del.onclick = async () => {
    if (!confirm(`Delete the template "${t.name}"? Campaigns already launched are not affected.`)) return;
    try {
      if (t.id > 0) await api('/api/templates', { method: 'POST', body: JSON.stringify({ account: ctx.S.account, delete: t.id }) });
      TP.templates = TP.templates.filter((x) => x !== t); TP.sel = TP.templates[0] ? TP.templates[0].id : null; L = null; redraw();
    } catch (e) { toast(e.message, true); }
  };
}

// ---------- Launch history ----------
function historyView(ctx) {
  const num = String(ctx.S.account).replace('act_', '');
  const label = { ready: 'Not started', running: 'In progress', done: 'Done', done_with_errors: 'Done, some failed', failed: 'Failed' };
  return `${pageHead('Launch history', 'Every bulk launch, who ran it and what it created.', { accounts: ctx.S.accounts, account: ctx.S.account, right: ctx.can('launcher') ? '<a class="btn sm dark" href="#/launch">New launch</a>' : '' })}
  ${H.launches.length ? `<div class="tablebox"><table class="t" style="min-width:900px"><thead><tr><th scope="col">When</th><th scope="col">By</th><th scope="col">Campaign</th><th scope="col">Ads</th><th scope="col">Result</th><th scope="col"></th></tr></thead><tbody>
    ${H.launches.map((l) => `<tr><td>${esc(fmtWhen(l.created_at))}</td><td>${esc(l.created_by)}</td>
      <td style="white-space:normal;max-width:320px"><span class="mono" style="font-size:12px">${esc(l.campaign_name || '—')}</span><div class="muted" style="font-size:11px">${{ standing: 'Testing campaign', new: 'New campaign', existing_campaign: 'Existing campaign, new ad sets', existing_adset: 'Existing ad set' }[l.target] || ''}</div></td>
      <td>${l.done} of ${l.ads}${l.failed ? ` · <span class="down">${l.failed} failed</span>` : ''}</td>
      <td class="${l.status === 'done' ? 'up' : l.status === 'failed' || l.status === 'done_with_errors' ? 'down' : ''}" style="white-space:normal">${esc(label[l.status] || l.status)}${l.error ? `<div class="muted" style="font-size:11px">${esc(l.error)}</div>` : ''}</td>
      <td class="r">${l.campaign_id ? `<a class="btn sm" href="https://adsmanager.facebook.com/adsmanager/manage/ads?act=${num}&selected_campaign_ids=${esc(l.campaign_id)}" target="_blank" rel="noopener">Ads Manager ↗</a>` : ''}
        ${['ready', 'running'].includes(l.status) && ctx.can('launcher') ? `<a class="btn sm dark" href="#/launch?resume=${l.id}">Continue</a>` : `<a class="btn sm" href="#/launch?resume=${l.id}">Details</a>`}</td></tr>`).join('')}
  </tbody></table></div>` : '<div class="empty">No launches yet for this account.</div>'}`;
}

// The Drive sign-in opens in a small window, which tells this page when it's done.
window.addEventListener('message', async (e) => {
  if (e.origin !== location.origin || e.data !== 'vs-drive' || !L) return;
  try { const d = await api('/api/drive/status'); L.drive = { connected: d.connected, minutes: d.minutes_left }; } catch { /* keep */ }
  toast(L.drive.connected ? 'Google Drive connected' : "Google Drive wasn't connected", !L.drive.connected);
  if (mainEl && L.step === 3) draw();
});

// ---------- entry ----------
export async function mount(main, ctx, r) {
  mainEl = main; ctxRef = ctx;
  if (!ctx.S.account) { main.innerHTML = '<div class="empty">No ad account available.</div>'; return; }
  try {
    if (r.view === 'history') {
      main.innerHTML = '<div class="empty">Loading…</div>';
      H = await api(`/api/launches?account=${encodeURIComponent(ctx.S.account)}`);
      main.innerHTML = historyView(ctx);
      const s = $('#phAcct', main);
      if (s) s.onchange = () => { ctx.setAccount(s.value); ctx.reload(); };
      return;
    }
    if (r.view === 'templates') {
      if (!TP || TP.account !== ctx.S.account) {
        main.innerHTML = '<div class="empty">Loading…</div>';
        const [t, opts] = await Promise.all([api(`/api/templates?account=${encodeURIComponent(ctx.S.account)}`), api(`/api/meta-options?account=${encodeURIComponent(ctx.S.account)}`)]);
        TP = { account: ctx.S.account, templates: t.templates, canEdit: t.can_edit, opts, sel: t.templates[0] ? t.templates[0].id : null };
      }
      main.innerHTML = templatesView(ctx); wireTemplates(ctx);
      return;
    }
    // the launcher
    if (r.query && r.query.drive) {
      if (r.query.drive !== 'ok') toast("Google Drive wasn't connected. Try again.", true);
      history.replaceState(null, '', '#/launch');
    }
    if (L && L.launch && !['ready', 'running'].includes(L.launch.status) && !(r.query && r.query.resume)) L = null; // finished: start fresh
    if (!L || L.account !== ctx.S.account) {
      main.innerHTML = '<div class="empty">Loading templates and account details from Meta…</div>';
      L = freshState(ctx);
      const [t, opts, proven, drive] = await Promise.all([
        api(`/api/templates?account=${encodeURIComponent(L.account)}`), api(`/api/meta-options?account=${encodeURIComponent(L.account)}`),
        api(`/api/proven-copy?account=${encodeURIComponent(L.account)}`).catch(() => ({ copies: [], min_spend: 0 })), api('/api/drive/status').catch(() => ({ connected: false }))
      ]);
      L.templates = t.templates; L.opts = opts; L.proven = proven.copies; L.provenMin = proven.min_spend;
      L.drive = { connected: drive.connected, minutes: drive.minutes_left };
      if (L.templates.length) useTemplate((L.templates.find((x) => x.kind === 'testing') || L.templates[0]).id);
    } else {
      try { const d = await api('/api/drive/status'); L.drive = { connected: d.connected, minutes: d.minutes_left }; } catch { /* keep */ }
    }
    if (r.query && r.query.post) {
      // "Launch in Scaling" from a winning ad.
      const sc = L.templates.find((x) => x.kind === 'scaling');
      if (sc) { L.mode = 'new'; useTemplate(sc.id); }
      if (!L.items.some((i) => i.post_id === r.query.post)) L.items.push(newItem('post', { name: `${r.query.name || 'POST'}_SCALE`.slice(0, 120), post_id: r.query.post, feed: null, vertical: null }));
      L.step = 1; L.source = 'post';
      history.replaceState(null, '', '#/launch');
      toast('Winning post added. Check the Scaling settings, then go to step 3.');
    }
    if (r.query && r.query.resume) {
      const l = await api(`/api/launch/${Number(r.query.resume)}`);
      L.launch = l.launch; L.step = 4;
      history.replaceState(null, '', '#/launch');
      draw();
      if (['ready', 'running'].includes(l.launch.status) && ctx.can('launcher')) follow(l.launch.id);
      return;
    }
    draw();
  } catch (e) { main.innerHTML = `<div class="note err">${esc(e.message)}</div>`; }
}
