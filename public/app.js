// ValuSync Ads — creative analytics dashboard (front end).
// Plain JavaScript, no build step: edit and push, Cloudflare redeploys.

import { $, esc, store, api } from './ui.js';
import * as Team from './team.js';
import * as Launcher from './launcher.js';
import * as Rules from './rules.js';

const S = {
  user: null, accounts: [], account: store.get('account', null),
  preset: store.get('preset', 'l7'), custom: store.get('custom', null),
  status: store.get('status', 'all'), format: store.get('format', 'all'), minSpend: store.get('minSpend', 0),
  groupBy: store.get('groupBy', 'none'), sort: store.get('sort', 'spend'), q: '',
  data: null, loading: false, syncing: false, syncMsg: null, dpOpen: false
};
const can = (sec) => !!S.user && (S.user.admin || (S.user.sections || []).includes(sec));

// ---------- numbers ----------
const acct = () => S.accounts.find((a) => a.id === S.account) || {};
function money(v, digits) {
  const cur = acct().currency || 'USD';
  if (v == null || !isFinite(v)) return '—';
  const d = digits ?? (Math.abs(v) >= 1000 ? 0 : 2);
  try { return new Intl.NumberFormat(cur === 'INR' ? 'en-IN' : 'en-GB', { style: 'currency', currency: cur, maximumFractionDigits: d, minimumFractionDigits: d }).format(v); }
  catch { return v.toFixed(d); }
}
const num = (v) => (v == null || !isFinite(v) ? '—' : new Intl.NumberFormat(acct().currency === 'INR' ? 'en-IN' : 'en-GB', { maximumFractionDigits: 0 }).format(v));
const pct = (v, d = 1) => (v == null || !isFinite(v) ? '—' : (v * 100).toFixed(d) + '%');
const ratio = (v) => (v == null || !isFinite(v) ? '—' : v.toFixed(2) + 'x');
const div = (a, b) => (b ? a / b : null);

function metrics(m, isVideo = true) {
  const spend = +m.spend || 0, imp = +m.impressions || 0, clicks = +m.link_clicks || 0;
  const purch = +m.purchases || 0, rev = +m.revenue || 0;
  return {
    spend, revenue: rev, purchases: purch, impressions: imp, clicks,
    roas: div(rev, spend), cpa: div(spend, purch), cpm: div(spend * 1000, imp), ctr: div(clicks, imp), cpc: div(spend, clicks),
    hook: isVideo ? div(+m.video_3s || 0, imp) : null,
    hold: isVideo ? div(+m.thruplays || 0, imp) : null,
    video3s: +m.video_3s || 0, thruplays: +m.thruplays || 0
  };
}
const isVid = (a) => a.format === 'video' || !!a.video_id;
// Green = 15%+ above the account's ROAS for the range, red = 15%+ below.
function roasClass(r) {
  const avg = S.data ? metrics(S.data.totals || {}).roas : null;
  if (r == null || !avg) return '';
  return r >= avg * 1.15 ? 'up' : r <= avg * 0.85 ? 'down' : '';
}

// ---------- naming convention → tags ----------
// Reads tags from ad names, tolerating mistakes: any order, any separator
// (_ - | space), any letter case, extra words like "Copy". The full ad name is
// always shown; tags are an extra layer on top.
const FORMAT_WORDS = {
  ugc: 'UGC', static: 'Static', image: 'Static', img: 'Static', carousel: 'Carousel', car: 'Carousel',
  reel: 'Reel', reels: 'Reel', video: 'Video', vid: 'Video', talkinghead: 'Talking head', th: 'Talking head',
  testimonial: 'Testimonial', review: 'Review', reviews: 'Review', founder: 'Founder', demo: 'Demo',
  gif: 'GIF', meme: 'Meme', unboxing: 'Unboxing', podcast: 'Podcast', greenscreen: 'Green screen',
  skit: 'Skit', vsl: 'VSL', story: 'Story', stories: 'Story', collage: 'Collage', comparison: 'Comparison', vs: 'Comparison'
};
const NOISE = /^(copy|dup|duplicate|new|final|ad|\d{1,8})$/i;
function nameTags(name) {
  const tokens = String(name || '').split(/[\s_|\-–—\/.,+()\[\]]+/).filter(Boolean);
  let hook = null, version = null, format = null;
  const rest = [];
  for (const t of tokens) {
    const l = t.toLowerCase();
    if (!hook && /^(h|hook)0*\d{1,2}$/.test(l)) { hook = 'Hook ' + Number(l.replace(/\D/g, '')); continue; }
    if (!version && /^v(er)?\d{1,3}$/.test(l)) { version = 'v' + l.replace(/\D/g, ''); continue; }
    if (!format && FORMAT_WORDS[l]) { format = FORMAT_WORDS[l]; continue; }
    if (!NOISE.test(t)) rest.push(t);
  }
  if (!hook && !version && !format) return null; // not following the convention at all
  const pretty = (s) => (/^[A-Z0-9]{2,3}$/.test(s) ? s : s.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/^./, (c) => c.toUpperCase()));
  return { angle: rest.length ? pretty(rest[0]) : null, hook, format, version };
}

// ---------- dates (in the ad account's time zone) ----------
function todayIn(tz) { try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'UTC' }).format(new Date()); } catch { return new Date().toISOString().slice(0, 10); } }
function addDays(ymd, n) { const d = new Date(ymd + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
const dow = (ymd) => (new Date(ymd + 'T00:00:00Z').getUTCDay() + 6) % 7; // Monday = 0
const PRESETS = [
  ['today', 'Today'], ['yday', 'Yesterday'], ['l7', 'Last 7 days'], ['l14', 'Last 14 days'], ['l28', 'Last 28 days'],
  ['l30', 'Last 30 days'], ['tw', 'This week'], ['lw', 'Last week'], ['tm', 'This month'], ['lm', 'Last month'],
  ['ty', 'This year'], ['ly', 'Last year'], ['max', 'Maximum'], ['custom', 'Custom range']
];
function rangeFor(p) {
  const t = todayIn(acct().timezone), y = addDays(t, -1);
  const [Y, M] = t.split('-').map(Number);
  const pad = (n) => String(n).padStart(2, '0');
  const monthStart = `${Y}-${pad(M)}-01`;
  switch (p) {
    case 'today': return [t, t];
    case 'yday': return [y, y];
    case 'l7': return [addDays(t, -7), y];
    case 'l14': return [addDays(t, -14), y];
    case 'l28': return [addDays(t, -28), y];
    case 'l30': return [addDays(t, -30), y];
    case 'tw': return [addDays(t, -dow(t)), t];
    case 'lw': { const s = addDays(t, -dow(t) - 7); return [s, addDays(s, 6)]; }
    case 'tm': return [monthStart, t];
    case 'lm': { const e = addDays(monthStart, -1); return [e.slice(0, 8) + '01', e]; }
    case 'ty': return [`${Y}-01-01`, t];
    case 'ly': return [`${Y - 1}-01-01`, `${Y - 1}-12-31`];
    case 'max': return [acct().first_date || addDays(t, -30), t];
    case 'custom': return S.custom && S.custom[0] && S.custom[1] ? S.custom : [addDays(t, -7), y];
  }
  return [addDays(t, -7), y];
}
function fmtDate(ymd, withYear = true) {
  const d = new Date(ymd + 'T00:00:00Z');
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: withYear ? 'numeric' : undefined, timeZone: 'UTC' });
}
function fmtRange([a, b]) {
  if (a === b) return fmtDate(a);
  return `${fmtDate(a, a.slice(0, 4) !== b.slice(0, 4))} – ${fmtDate(b)}`;
}

// ---------- icons ----------
const I = {
  cal: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#5B616E" stroke-width="2" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
  down: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#5B616E" stroke-width="2" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>',
  sync: (spin) => `<svg class="${spin ? 'spin' : ''}" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="2" aria-hidden="true"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/></svg>`,
  play: (s = 20) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="#16181D" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>`,
  search: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#5B616E" stroke-width="2" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>'
};

// ---------- routing ----------
const PAGES = { launch: 'launcher', history: 'history', templates: 'templates', rules: 'rules', actions: 'actions', team: 'team', accounts: 'accounts' };
function route() {
  const full = location.hash.replace(/^#\/?/, '');
  const [h, qs] = full.split('?');
  const query = Object.fromEntries(new URLSearchParams(qs || ''));
  if (h.startsWith('ad/')) return { view: 'ad', id: h.slice(3), query };
  if (h === 'table') return { view: 'table', query };
  if (PAGES[h]) return { view: h, query };
  return { view: 'grid', query };
}
function firstAllowed() {
  const order = [['grid', 'creatives'], ['actions', 'actions'], ['launch', 'launcher'], ['history', 'history'], ['rules', 'rules'], ['templates', 'templates'], ['team', 'team'], ['accounts', 'accounts']];
  const hit = order.find(([, sec]) => can(sec));
  return hit ? hit[0] : null;
}

function renderNav() {
  const r = route();
  const on = (v) => (r.view === v || (v === 'grid' && ['grid', 'table', 'ad'].includes(r.view)) ? 'on' : '');
  const items = [
    ['grid', 'creatives', 'Creatives'], ['actions', 'actions', 'Action list'], ['launch', 'launcher', 'Bulk launcher'],
    ['history', 'history', 'Launch history'], ['templates', 'templates', 'Templates'], ['rules', 'rules', 'Rules &amp; KPIs'],
    ['team', 'team', 'Team &amp; access'], ['accounts', 'accounts', 'Ad accounts']
  ];
  $('#nav').innerHTML = items.filter(([, sec]) => can(sec)).map(([v, , label]) => `<a href="#/${v}" class="${on(v)}">${label}</a>`).join('');
  if (S.user) {
    $('#who').innerHTML = `Signed in as<b>${esc(S.user.email)}</b><button id="logout">Sign out</button>`;
    $('#logout').onclick = async () => { await fetch('/api/auth/logout', { method: 'POST' }); location.href = '/login.html'; };
  }
}

// ---------- top bar ----------
function topBar() {
  const a = acct();
  const rg = rangeFor(S.preset);
  const label = PRESETS.find((p) => p[0] === S.preset)?.[1] || 'Last 7 days';
  const synced = a.last_synced_at ? new Date(a.last_synced_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + ', ' + new Date(a.last_synced_at).toLocaleDateString([], { day: 'numeric', month: 'short' }) : 'never';
  const st = String(a.last_sync_status || '');
  return `
  <div class="row">
    <select class="btn" id="acct" aria-label="Ad account" style="font-weight:600">
      ${S.accounts.filter((x) => x.enabled).map((x) => `<option value="${esc(x.id)}" ${x.id === S.account ? 'selected' : ''}>${esc(x.name || x.id)}</option>`).join('')}
    </select>
    <div class="dp">
      <button class="btn" id="dpBtn" aria-expanded="${S.dpOpen}">${I.cal}<b>${esc(label)}</b><span class="muted">${esc(fmtRange(rg))}</span>${I.down}</button>
      ${S.dpOpen ? datePop(rg) : ''}
    </div>
    <span class="chip">Attribution: as set on each ad set (7-day click, 1-day view)</span>
    <div class="row" style="margin-left:auto;gap:12px">
      <div class="syncinfo">${S.syncing ? 'Pulling from Meta…' : `Last synced ${esc(synced)}`}<br>${st.startsWith('error') && !S.syncing ? `<span class="err">${esc(st.slice(0, 90))}</span>` : 'Auto-sync every 3 hours'}</div>
      <button class="btn dark" id="syncBtn" ${S.syncing ? 'disabled' : ''}>${I.sync(S.syncing)} ${S.syncing ? 'Syncing…' : 'Sync now'}</button>
    </div>
  </div>
  ${S.preset === 'today' ? `<div class="note">Showing today's data since 00:00 in the account's time zone (${esc(a.timezone || 'UTC')}). Meta updates today's numbers with a short delay, so press Sync for the latest.</div>` : ''}
  ${S.syncMsg ? `<div class="note ${S.syncMsg.err ? 'err' : ''}">${esc(S.syncMsg.text)}</div>` : ''}`;
}

function datePop(rg) {
  return `<div class="dp-pop" role="dialog" aria-label="Choose dates">
    <div class="dp-list">${PRESETS.map(([k, l]) => `<button data-preset="${k}" class="${k === S.preset ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div class="dp-right">
      <b style="font-size:13px">Custom range</b>
      <label>From<input type="date" id="dpFrom" value="${rg[0]}"></label>
      <label>To<input type="date" id="dpTo" value="${rg[1]}"></label>
      <div class="row" style="justify-content:space-between">
        <span class="muted" style="font-size:12px">Compared with the period just before</span>
        <button class="btn dark sm" id="dpApply">Apply</button>
      </div>
    </div></div>`;
}

function wireTopBar() {
  $('#acct').onchange = (e) => { S.account = e.target.value; store.set('account', S.account); S.data = null; load(); };
  $('#dpBtn').onclick = () => { S.dpOpen = !S.dpOpen; render(); };
  document.querySelectorAll('[data-preset]').forEach((b) => b.onclick = () => {
    S.preset = b.dataset.preset; store.set('preset', S.preset);
    if (S.preset !== 'custom') { S.dpOpen = false; load(); } else render();
  });
  const apply = $('#dpApply');
  if (apply) apply.onclick = () => {
    const f = $('#dpFrom').value, t = $('#dpTo').value;
    if (f && t && f <= t) { S.custom = [f, t]; store.set('custom', S.custom); S.preset = 'custom'; store.set('preset', 'custom'); }
    S.dpOpen = false; load();
  };
  $('#syncBtn').onclick = doSync;
}

async function doSync() {
  if (S.syncing) return;
  S.syncing = true; S.syncMsg = null; render();
  try {
    const r = await api('/api/sync', { method: 'POST', body: JSON.stringify({ account: S.account }) });
    S.syncMsg = r.ok ? null : { err: true, text: `Sync failed: ${r.last_sync_status || r.status}` };
  } catch (e) { S.syncMsg = { err: true, text: 'Sync failed: ' + e.message }; }
  S.syncing = false;
  await loadAccounts();
  await load();
}

// ---------- KPI strip ----------
function kpis() {
  const c = metrics(S.data.totals || {}), p = metrics(S.data.previous || {});
  const delta = (a, b, kind, goodUp = true) => {
    if (a == null || b == null || !isFinite(a) || !isFinite(b) || b === 0) return '<span>—</span>';
    const d = kind === 'pts' ? (a - b) * 100 : (a - b) / Math.abs(b) * 100;
    const cls = Math.abs(d) < 0.05 ? 'flat' : (d > 0) === goodUp ? 'up' : 'down';
    const txt = (d > 0 ? '+' : d < 0 ? '−' : '') + Math.abs(d).toFixed(kind === 'pts' ? 2 : 1) + (kind === 'pts' ? ' pts' : '%');
    return `<b class="${cls}">${txt}</b>`;
  };
  const K = [
    ['Spend', money(c.spend), delta(c.spend, p.spend, '%'), 'flat'],
    ['Revenue', money(c.revenue), delta(c.revenue, p.revenue, '%')],
    ['ROAS', ratio(c.roas), delta(c.roas, p.roas, '%')],
    ['Purchases', num(c.purchases), delta(c.purchases, p.purchases, '%')],
    ['CPA', money(c.cpa), delta(c.cpa, p.cpa, '%', false)],
    ['CTR (link)', pct(c.ctr, 2), delta(c.ctr, p.ctr, 'pts')],
    ['Hook rate', pct(c.hook), delta(c.hook, p.hook, 'pts')],
    ['Hold rate', pct(c.hold), delta(c.hold, p.hold, 'pts')]
  ];
  const r = S.data.range || {};
  return `<div class="foot" style="margin-bottom:-10px">Changes compared with ${r.prevSince ? esc(fmtRange([r.prevSince, r.prevUntil])) : 'the previous period'}</div><div class="kpis">${K.map(([l, v, d, neutral]) => `<div class="kpi"><div class="l">${l}</div><div class="v">${v}</div><div class="d">${neutral ? d.replace(/class="(up|down)"/, 'class="flat"') : d}</div></div>`).join('')}</div>`;
}

// ---------- filters / sorting / grouping ----------
const SORTS = { spend: 'Spend', revenue: 'Revenue', roas: 'ROAS', purchases: 'Purchases', cpa: 'CPA', ctr: 'CTR', hook: 'Hook rate', hold: 'Hold rate' };
function statusLabel(a) {
  const s = String(a.effective_status || a.status || '');
  if (s === 'ACTIVE') return ['Active', 'var(--good)'];
  if (s.includes('PAUSED')) return ['Paused', 'var(--warn)'];
  if (s === 'ARCHIVED' || s === 'DELETED') return ['Archived', 'var(--muted)'];
  return [s ? s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ') : 'Unknown', 'var(--muted)'];
}
function visibleAds() {
  const q = S.q.trim().toLowerCase();
  let ads = (S.data?.ads || []).map((a) => ({ ...a, m: metrics(a, isVid(a)), nt: nameTags(a.name) }));
  ads = ads.filter((a) => {
    if (S.status === 'active' && a.effective_status !== 'ACTIVE') return false;
    if (S.format !== 'all' && a.format !== S.format) return false;
    if (a.m.spend < (+S.minSpend || 0)) return false;
    if (q && !(`${a.name} ${a.campaign_name} ${a.adset_name} ${(a.tags || []).join(' ')}`.toLowerCase().includes(q))) return false;
    return true;
  });
  const key = S.sort, asc = key === 'cpa';
  ads.sort((x, y) => {
    const a = x.m[key], b = y.m[key];
    if (a == null && b == null) return 0; if (a == null) return 1; if (b == null) return -1;
    return asc ? a - b : b - a;
  });
  return ads;
}
function groups(ads) {
  if (S.groupBy === 'none') return [[null, ads]];
  const g = new Map();
  for (const a of ads) {
    let k;
    if (S.groupBy === 'campaign') k = a.campaign_name || 'No campaign';
    else if (S.groupBy === 'format') k = (a.nt && a.nt.format) || (a.format ? a.format.charAt(0).toUpperCase() + a.format.slice(1) : null);
    else k = a.nt ? a.nt[S.groupBy] : null;
    k = k || `No ${S.groupBy} in ad name`;
    if (!g.has(k)) g.set(k, []);
    g.get(k).push(a);
  }
  return [...g.entries()].sort((x, y) => sum(y[1]) - sum(x[1]));
}
const sum = (ads) => ads.reduce((t, a) => t + a.m.spend, 0);
function groupTotals(ads) {
  const t = { spend: 0, impressions: 0, link_clicks: 0, purchases: 0, revenue: 0, video_3s: 0, thruplays: 0 };
  for (const a of ads) for (const k of Object.keys(t)) t[k] += +a[k] || 0;
  return metrics(t);
}

function toolbar(view) {
  const opt = (v, cur, l) => `<option value="${v}" ${String(v) === String(cur) ? 'selected' : ''}>${l}</option>`;
  return `<div class="row">
    <div class="seg"><a href="#/grid" class="${view === 'grid' ? 'on' : ''}">Grid</a><a href="#/table" class="${view === 'table' ? 'on' : ''}">Table</a></div>
    <label class="search">${I.search}<input id="q" placeholder="Search ad name, campaign or tag" aria-label="Search" value="${esc(S.q)}"></label>
    <select class="btn sm" id="fStatus" aria-label="Status">${opt('all', S.status, 'Status: All with delivery')}${opt('active', S.status, 'Status: Active only')}</select>
    <select class="btn sm" id="fFormat" aria-label="Format">${opt('all', S.format, 'Format: All')}${opt('video', S.format, 'Video')}${opt('image', S.format, 'Image')}${opt('carousel', S.format, 'Carousel')}${opt('flexible', S.format, 'Flexible')}</select>
    <select class="btn sm" id="fMin" aria-label="Minimum spend">${[0, 10, 50, 100, 500, 1000].map((v) => opt(v, S.minSpend, v ? `Spend ≥ ${money(v, 0)}` : 'Any spend')).join('')}</select>
    <select class="btn sm" id="fGroup" aria-label="Group by">${opt('none', S.groupBy, 'Group by: None')}${opt('angle', S.groupBy, 'Group by: Angle')}${opt('hook', S.groupBy, 'Group by: Hook')}${opt('format', S.groupBy, 'Group by: Format')}${opt('campaign', S.groupBy, 'Group by: Campaign')}</select>
    <select class="btn sm" id="fSort" aria-label="Sort" style="margin-left:auto">${Object.entries(SORTS).map(([k, l]) => opt(k, S.sort, `Sort: ${l}${k === 'cpa' ? ' (low → high)' : ' (high → low)'}`)).join('')}</select>
  </div>`;
}
function wireToolbar() {
  const set = (k, v) => { S[k] = v; store.set(k, v); render(); };
  $('#q').oninput = (e) => { S.q = e.target.value; const pos = e.target.selectionStart; render(); const q = $('#q'); q.focus(); q.setSelectionRange(pos, pos); };
  $('#fStatus').onchange = (e) => set('status', e.target.value);
  $('#fFormat').onchange = (e) => set('format', e.target.value);
  $('#fMin').onchange = (e) => set('minSpend', +e.target.value);
  $('#fGroup').onchange = (e) => set('groupBy', e.target.value);
  $('#fSort').onchange = (e) => set('sort', e.target.value);
}

// ---------- grid ----------
function formatBadge(a) {
  const f = (a.format || 'other').toUpperCase();
  return f === 'OTHER' ? 'AD' : f;
}
function tagChips(a) {
  const out = [];
  if (a.nt) {
    if (a.nt.angle) out.push(`<span class="tag a">${esc(a.nt.angle)}</span>`);
    if (a.nt.hook) out.push(`<span class="tag">${esc(a.nt.hook)}</span>`);
    if (a.nt.format) out.push(`<span class="tag">${esc(a.nt.format)}</span>`);
  }
  for (const t of a.tags || []) out.push(`<span class="tag m">${esc(t)}</span>`);
  return out.length ? `<div class="tags">${out.join('')}</div>` : '';
}
function card(a) {
  const [sl, sc] = statusLabel(a), m = a.m, v = isVid(a);
  return `<a class="card" href="#/ad/${esc(a.id)}">
    <div class="thumb">
      ${a.thumbnail_url ? `<img src="${esc(a.thumbnail_url)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}
      <span class="badge">${formatBadge(a)}</span>
      <span class="status" style="color:${sc}">● ${sl}</span>
      ${v ? `<span class="play">${I.play()}</span>` : ''}
    </div>
    <div class="cbody">
      <div class="cname mono">${esc(a.name)}</div>
      ${tagChips(a)}
      <div class="mets">
        <div><div class="l">Spend</div><div class="v">${money(m.spend)}</div></div>
        <div><div class="l">ROAS</div><div class="v ${roasClass(m.roas)}">${ratio(m.roas)}</div></div>
        <div><div class="l">CPA</div><div class="v">${money(m.cpa)}</div></div>
        <div><div class="l">Hook rate</div><div class="v s">${pct(m.hook)}</div></div>
        <div><div class="l">Hold rate</div><div class="v s">${pct(m.hold)}</div></div>
        <div><div class="l">CTR</div><div class="v s">${pct(m.ctr, 2)}</div></div>
      </div>
    </div></a>`;
}
function groupHeader(name, ads) {
  if (name == null) return '';
  const t = groupTotals(ads);
  return `<div class="group-h"><h2>${esc(name)}</h2><span class="muted">${ads.length} creatives · ${money(t.spend)} spend · ${ratio(t.roas)} ROAS · ${money(t.cpa)} CPA</span></div>`;
}
function gridView() {
  const ads = visibleAds();
  if (!ads.length) return emptyState();
  return groups(ads).map(([g, list]) => `${groupHeader(g, list)}<div class="grid">${list.map(card).join('')}</div>`).join('');
}

// ---------- table ----------
const COLS = [
  ['spend', 'Spend', (m) => money(m.spend)], ['revenue', 'Revenue', (m) => money(m.revenue)], ['roas', 'ROAS', (m) => ratio(m.roas)],
  ['purchases', 'Purchases', (m) => num(m.purchases)], ['cpa', 'CPA', (m) => money(m.cpa)], ['cpm', 'CPM', (m) => money(m.cpm, 2)],
  ['ctr', 'CTR (link)', (m) => pct(m.ctr, 2)], ['cpc', 'CPC (link)', (m) => money(m.cpc, 2)], ['hook', 'Hook rate', (m) => pct(m.hook)],
  ['hold', 'Hold rate', (m) => pct(m.hold)], ['thruplays', 'ThruPlays', (m) => num(m.thruplays)]
];
function tableView() {
  const ads = visibleAds();
  if (!ads.length) return emptyState();
  return groups(ads).map(([g, list]) => {
    const t = groupTotals(list);
    return `${groupHeader(g, list)}<div class="tablebox"><table class="t">
      <thead><tr><th scope="col" style="width:24%">Creative</th><th scope="col" style="text-align:left">Status</th>
      ${COLS.map(([k, l]) => `<th scope="col" data-sort="${k}" class="${S.sort === k ? 'on' : ''}">${l}${S.sort === k ? (k === 'cpa' ? ' ↑' : ' ↓') : ''}</th>`).join('')}</tr></thead>
      <tbody>${list.map((a) => {
        const [sl, sc] = statusLabel(a);
        return `<tr><td><a class="crow" href="#/ad/${esc(a.id)}">${a.thumbnail_url ? `<img src="${esc(a.thumbnail_url)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : '<span class="ph"></span>'}<span class="mono" style="font-size:12px">${esc(a.name)}</span></a></td>
        <td class="st" style="color:${sc}">● ${sl}</td>
        ${COLS.map(([k, , f]) => `<td class="${k === 'roas' ? roasClass(a.m.roas) : ''}" ${k === 'spend' ? 'style="font-weight:600"' : ''}>${f(a.m)}</td>`).join('')}</tr>`;
      }).join('')}</tbody>
      <tfoot><tr><td>Total · ${list.length} creatives</td><td></td>${COLS.map(([, , f]) => `<td>${f(t)}</td>`).join('')}</tr></tfoot>
    </table></div>`;
  }).join('');
}
function wireTable() {
  document.querySelectorAll('[data-sort]').forEach((th) => th.onclick = () => {
    const k = th.dataset.sort;
    if (!SORTS[k]) SORTS[k] = th.textContent.replace(/[↑↓]/g, '').trim();
    S.sort = k; store.set('sort', k); render();
  });
}

function emptyState() {
  const hasData = (S.data?.ads || []).length > 0;
  if (hasData) return `<div class="empty">No creatives match these filters.</div>`;
  const a = acct();
  return `<div class="empty"><b>No delivery in this date range${a.last_synced_at ? '' : ' yet'}.</b><br>
    ${a.last_synced_at ? 'Try a wider date range.' : 'Press <b>Sync now</b> to pull the last 3 days from Meta. Older history imports automatically every 3 hours, a month at a time.'}</div>`;
}

// ---------- detail ----------
let detailCache = null;
async function loadDetail(id) {
  const [since, until] = rangeFor(S.preset);
  detailCache = { id, loading: true };
  render();
  try { detailCache = { id, ...(await api(`/api/creative/${encodeURIComponent(id)}?since=${since}&until=${until}`)) }; }
  catch (e) { detailCache = { id, error: e.message }; }
  render();
}
function detailView(id) {
  if (!detailCache || detailCache.id !== id) { loadDetail(id); return '<div class="empty">Loading creative…</div>'; }
  if (detailCache.loading) return '<div class="empty">Loading creative…</div>';
  if (detailCache.error) return `<div class="note err">${esc(detailCache.error)}</div>`;
  const { ad, totals, days, tags } = detailCache;
  const v = isVid(ad), m = metrics(totals || {}, v), [sl, sc] = statusLabel(ad), nt = nameTags(ad.name);
  const actNum = String(ad.account_id).replace('act_', '');
  const amLink = `https://adsmanager.facebook.com/adsmanager/manage/ads?act=${actNum}&selected_ad_ids=${ad.id}`;
  const rg = rangeFor(S.preset);
  const imp = +totals?.impressions || 0;
  const ret = [['25%', totals?.p25], ['50%', totals?.p50], ['75%', totals?.p75], ['100%', totals?.p100]].map(([l, x]) => [l, div(+x || 0, imp)]);
  const maxSpend = Math.max(1, ...days.map((d) => +d.spend || 0));
  const mb = (l, val, cls = '') => `<div class="mbox"><div class="l">${l}</div><div class="v ${cls}">${val}</div></div>`;
  const chips = [];
  if (nt) chips.push(nt.angle ? `<span class="tag a">Angle: ${esc(nt.angle)}</span>` : '', nt.hook ? `<span class="tag">Hook: ${esc(nt.hook)}</span>` : '', nt.format ? `<span class="tag">Format: ${esc(nt.format)}</span>` : '', nt.version ? `<span class="tag">Version: ${esc(nt.version)}</span>` : '');
  for (const t of tags) chips.push(`<span class="tag m">${esc(t)} <button data-untag="${esc(t)}" aria-label="Remove tag ${esc(t)}" style="border:0;background:none;cursor:pointer;padding:0 0 0 4px">×</button></span>`);

  return `
  <div class="row">
    <a class="btn" href="#/${store.get('lastList', 'grid')}"><b>← All creatives</b></a>
    <span class="muted" style="font-size:13px">${esc(ad.account_name || ad.account_id)} · ${esc(PRESETS.find((p) => p[0] === S.preset)?.[1] || '')} (${esc(fmtRange(rg))})</span>
    <div class="row" style="margin-left:auto">
      ${ad.preview_link ? `<a class="btn" href="${esc(ad.preview_link)}" target="_blank" rel="noopener">Preview on Instagram / Facebook ↗</a>` : ''}
      <a class="btn dark" href="${esc(amLink)}" target="_blank" rel="noopener">Open in Ads Manager ↗</a>
    </div>
  </div>
  <div class="detail">
    <div class="player">
      <div class="frame" id="frame">
        ${ad.image_url || ad.thumbnail_url ? `<img src="${esc(ad.image_url || ad.thumbnail_url)}" alt="" referrerpolicy="no-referrer">` : ''}
        <span class="badge">${formatBadge(ad)}</span>
        ${v ? `<button class="bigplay" id="playBtn" aria-label="Play video">${I.play(28)}</button>` : ''}
      </div>
      <div class="row" id="playerLinks">
        ${!v ? `<button class="btn sm" id="previewBtn">See ad preview</button>` : ''}
        ${!v && (ad.image_url || ad.thumbnail_url) ? `<a class="btn sm" href="${esc(ad.image_url || ad.thumbnail_url)}" target="_blank" rel="noopener">Open full image ↗</a>` : ''}
      </div>
      <div class="foot">${v ? 'Plays the video as Meta shows it in the ad. Switch placements below the player.' : 'Carousels and flexible ads show their first card here; the ad preview shows every card.'}</div>
    </div>
    <div class="info">
      <div class="panel">
        <div class="row"><h1 class="mono">${esc(ad.name)}</h1><span class="chip" style="color:${sc};font-weight:600">● ${sl}</span></div>
        <div class="muted" style="font-size:13px">${esc(ad.campaign_name || '')} › ${esc(ad.adset_name || '')} · Ad ID ${esc(ad.id)}${ad.created_time ? ' · Created ' + esc(fmtDate(ad.created_time.slice(0, 10))) : ''}</div>
        <div class="row" style="gap:8px;font-size:13px">
          <span class="muted">Post ID</span>
          ${ad.post_id ? `<b class="mono" style="font-size:13px">${esc(ad.post_id)}</b>
            <button class="btn sm" id="copyPost" style="height:32px">Copy</button>
            <a class="btn sm" style="height:32px" href="https://www.facebook.com/${esc(ad.post_id)}" target="_blank" rel="noopener">Facebook post ↗</a>
            ${can('launcher') ? `<a class="btn sm dark" style="height:32px" href="#/launch?post=${encodeURIComponent(ad.post_id)}&name=${encodeURIComponent(ad.name || '')}">Launch in Scaling</a>` : ''}` : '<span class="muted">Not loaded yet. Press Sync now.</span>'}
          ${ad.ig_permalink ? `<a class="btn sm" style="height:32px" href="${esc(ad.ig_permalink)}" target="_blank" rel="noopener">Instagram post ↗</a>` : ''}
        </div>
        <div class="tags" style="align-items:center">${chips.join('')}
          <form class="addtag" id="tagForm"><input id="tagIn" placeholder="+ Add tag" aria-label="Add tag" maxlength="60"></form></div>
      </div>
      <div class="mgrid">
        ${mb('Spend', money(m.spend))}${mb('Revenue', money(m.revenue))}${mb('ROAS', ratio(m.roas), roasClass(m.roas))}
        ${mb('Purchases', num(m.purchases))}${mb('CPA', money(m.cpa))}${mb('CPM', money(m.cpm, 2))}
        ${mb('CTR (link)', pct(m.ctr, 2))}${mb('CPC (link)', money(m.cpc, 2))}${mb('Hook rate', pct(m.hook))}
        ${mb('Hold rate', pct(m.hold))}${mb('ThruPlays', v ? num(m.thruplays) : '—')}${mb('3-sec plays', v ? num(m.video3s) : '—')}
      </div>
      <div class="row" style="align-items:stretch;gap:16px">
        ${v ? `<div class="panel" style="flex:1 1 280px"><h2>Video drop-off</h2><div class="muted" style="font-size:12px">Share of impressions that watched to each point of the video</div>
          <div class="bars">${ret.map(([l, r]) => `<div class="r"><span>${l}</span><div class="track"><div class="fill" style="width:${Math.min(100, (r || 0) * 100).toFixed(1)}%"></div></div><span>${pct(r)}</span></div>`).join('')}</div>
          <div class="muted" style="font-size:12px;line-height:1.5">Hook rate (3-sec plays) is ${pct(m.hook)}. On videos shorter than about 12 seconds, the 25% point comes before 3 seconds, so it can be higher than the hook rate.</div></div>` : ''}
        <div class="panel" style="flex:1 1 300px;min-width:0"><h2>Daily spend and ROAS</h2><div class="muted" style="font-size:12px">Bars = spend · labels = ROAS · hover for details</div>
          ${days.length ? `<div class="daily">${days.map((d) => { const dm = metrics(d); return `<div class="c" title="${esc(fmtDate(d.date))}: ${esc(money(dm.spend))} spend, ${esc(ratio(dm.roas))} ROAS"><span style="font-weight:600">${days.length <= 14 ? ratio(dm.roas).replace('—', '') : ''}</span><div class="b" style="height:${Math.max(2, (dm.spend / maxSpend) * 110)}px"></div><span class="muted">${days.length <= 31 ? d.date.slice(8) : ''}</span></div>`; }).join('')}</div>` : '<div class="muted">No delivery in this range.</div>'}
        </div>
      </div>
      <div class="panel"><h2>Ad copy</h2>
        <div class="muted" style="font-size:12px">Primary text</div>
        <div class="copy">${esc(ad.body || 'No primary text found on this ad.')}</div>
        <div class="tri"><div><div class="l">Headline</div><b>${esc(ad.title || '—')}</b></div>
          <div><div class="l">Call to action</div><b>${esc((ad.cta || '—').replace(/_/g, ' ').toLowerCase().replace(/^./, (c) => c.toUpperCase()))}</b></div>
          <div><div class="l">Landing page</div><b>${ad.link_url ? `<a href="${esc(ad.link_url)}" target="_blank" rel="noopener">${esc(ad.link_url)}</a>` : '—'}</b></div></div>
      </div>
    </div>
  </div>`;
}
function wireDetail() {
  const pb = $('#playBtn');
  const showPreview = async (fmt) => {
    const box = $('#playerLinks');
    box.innerHTML = '<span class="muted" style="font-size:12px">Loading Meta preview…</span>';
    const r = await api(`/api/preview/${encodeURIComponent(detailCache.ad.id)}?format=${fmt}`);
    const tabs = [['MOBILE_FEED_STANDARD', 'Facebook feed'], ['INSTAGRAM_STANDARD', 'Instagram feed'], ['INSTAGRAM_REELS', 'Instagram Reels'], ['INSTAGRAM_STORY', 'Stories']]
      .map(([k, l]) => `<button class="btn sm" data-pv="${k}" style="${k === fmt ? 'background:var(--ink);color:#fff' : ''}">${l}</button>`).join('');
    if (r.src) {
      $('#frame').innerHTML = `<iframe src="${esc(r.src)}" title="Ad preview" style="width:100%;height:100%;border:0;background:#fff" scrolling="yes" allow="autoplay; encrypted-media"></iframe>`;
      box.innerHTML = tabs;
    } else {
      box.innerHTML = `${tabs}<span class="note err" style="font-size:12px">${esc(r.error || 'No preview for this placement')}. Try another placement or "Open in Ads Manager".</span>`;
    }
    document.querySelectorAll('[data-pv]').forEach((b) => b.onclick = () => showPreview(b.dataset.pv));
  };
  if (pb) pb.onclick = async () => {
    pb.disabled = true;
    try {
      const r = detailCache.ad.video_id ? await api(`/api/video/${encodeURIComponent(detailCache.ad.video_id)}`) : {};
      if (r.source) {
        $('#frame').innerHTML = `<video src="${esc(r.source)}" controls autoplay playsinline poster="${esc(detailCache.ad.image_url || '')}"></video>`;
        $('#playerLinks').innerHTML = `<a class="btn sm" href="${esc(r.source)}" target="_blank" rel="noopener">Download video ↗</a>`;
      } else {
        await showPreview('MOBILE_FEED_STANDARD');
      }
    } catch (e) { pb.disabled = false; $('#playerLinks').innerHTML = `<span class="note err">${esc(e.message)}</span>`; }
  };
  const pvb = $('#previewBtn');
  if (pvb) pvb.onclick = () => showPreview('MOBILE_FEED_STANDARD');
  const cp = $('#copyPost');
  if (cp) cp.onclick = async () => {
    try { await navigator.clipboard.writeText(detailCache.ad.post_id); cp.textContent = 'Copied'; }
    catch { cp.textContent = 'Select and copy'; }
    setTimeout(() => { cp.textContent = 'Copy'; }, 1500);
  };
  const tf = $('#tagForm');
  if (tf) tf.onsubmit = async (e) => {
    e.preventDefault();
    const tag = $('#tagIn').value.trim();
    if (!tag) return;
    await api(`/api/creative/${detailCache.ad.id}`, { method: 'POST', body: JSON.stringify({ tag }) });
    detailCache.tags = [...new Set([...detailCache.tags, tag])]; render();
  };
  document.querySelectorAll('[data-untag]').forEach((b) => b.onclick = async () => {
    const tag = b.dataset.untag;
    await api(`/api/creative/${detailCache.ad.id}`, { method: 'POST', body: JSON.stringify({ tag, remove: true }) });
    detailCache.tags = detailCache.tags.filter((t) => t !== tag); render();
  });
}

// ---------- accounts page ----------
function accountsView() {
  const admin = S.user?.admin;
  return `<div class="panel"><h2>Ad accounts</h2>
    <div class="muted" style="font-size:13px;line-height:1.5">Accounts must first be shared with ValuSync's business manager and assigned to the system user in Meta. Older history imports automatically every 3 hours, a month at a time.</div>
    <div class="tablebox"><table class="t" style="min-width:760px"><thead><tr><th scope="col">Account</th><th scope="col">Currency · time zone</th><th scope="col">Last sync</th><th scope="col">History from</th><th scope="col">Status</th>${admin ? '<th scope="col"></th>' : ''}</tr></thead>
    <tbody>${S.accounts.map((a) => `<tr><td><b>${esc(a.name || '(name loads on first sync)')}</b><div class="muted mono" style="font-size:11px">${esc(a.id)}</div></td>
      <td>${esc(a.currency || '—')} · ${esc(a.timezone || '—')}</td>
      <td>${a.last_synced_at ? esc(new Date(a.last_synced_at).toLocaleString()) : 'Never'}<div class="muted" style="font-size:11px;white-space:normal;max-width:260px;margin-left:auto">${esc(a.last_sync_status || '')}</div></td>
      <td>${a.first_date ? esc(fmtDate(a.first_date)) : '—'}${a.backfill_done ? ' (complete)' : a.backfilled_until ? ' (importing…)' : ''}</td>
      <td>${a.enabled ? '<b class="up">On</b>' : '<span class="muted">Off</span>'}</td>
      ${admin ? `<td style="display:flex;gap:6px;justify-content:flex-end">${a.enabled && !a.backfill_done ? `<button class="btn sm" data-backfill="${esc(a.id)}">Import history now</button>` : ''}<button class="btn sm" data-toggle="${esc(a.id)}" data-on="${a.enabled ? 1 : 0}">${a.enabled ? 'Turn off' : 'Turn on'}</button></td>` : ''}</tr>`).join('')}</tbody></table></div>
    ${admin ? `<form class="row" id="addAcct"><input class="btn" id="newAcct" placeholder="act_1234567890" aria-label="New ad account ID" style="width:260px"><button class="btn dark">Add account</button></form>` : '<div class="muted">Only admins can add accounts.</div>'}
  </div>`;
}
function wireAccounts() {
  const f = $('#addAcct');
  if (f) f.onsubmit = async (e) => {
    e.preventDefault();
    try { await api('/api/accounts', { method: 'POST', body: JSON.stringify({ id: $('#newAcct').value }) }); await loadAccounts(); render(); }
    catch (err) { alert(err.message); }
  };
  document.querySelectorAll('[data-backfill]').forEach((b) => b.onclick = async () => {
    b.disabled = true; b.textContent = 'Importing… (up to a minute)';
    try { const r = await api('/api/backfill', { method: 'POST', body: JSON.stringify({ account: b.dataset.backfill }) }); if (r.error) alert(r.error); }
    catch (err) { alert(err.message); }
    await loadAccounts(); render();
  });
  document.querySelectorAll('[data-toggle]').forEach((b) => b.onclick = async () => {
    await api('/api/accounts', { method: 'POST', body: JSON.stringify({ id: b.dataset.toggle, enabled: b.dataset.on !== '1' }) });
    await loadAccounts(); render();
  });
}

// ---------- main render ----------
const ctx = {
  get S() { return S; }, can,
  setAccount(id) { S.account = id; store.set('account', id); S.data = null; },
  reload: () => render(), loadAccounts: () => loadAccounts(), route
};
const MODULES = { team: Team, launch: Launcher, history: Launcher, templates: Launcher, rules: Rules, actions: Rules };

function render() {
  renderNav();
  const r = route();
  const main = $('#main');
  const need = r.view === 'grid' || r.view === 'table' || r.view === 'ad' ? 'creatives' : PAGES[r.view];
  if (!can(need)) {
    const first = firstAllowed();
    if (first && first !== r.view) { location.hash = '#/' + first; return; }
    main.innerHTML = '<div class="empty">You don\'t have access to any section yet. Ask an admin.</div>';
    return;
  }
  if (r.view === 'team') { Team.mount(main, ctx); return; }
  if (!S.accounts.length) { main.innerHTML = `<div class="empty">No ad accounts yet. ${S.user?.admin ? 'Add one under <a href="#/accounts">Ad accounts</a>.' : 'Ask an admin to give you access to one.'}</div>`; if (r.view === 'accounts') { main.innerHTML = accountsView(); wireAccounts(); } return; }
  if (r.view === 'accounts') { main.innerHTML = accountsView(); wireAccounts(); return; }
  if (MODULES[r.view]) { MODULES[r.view].mount(main, ctx, r); return; }
  if (!S.account) { main.innerHTML = '<div class="empty">All ad accounts are switched off. Turn one on under Ad accounts.</div>'; return; }
  let body;
  if (r.view === 'ad') body = detailView(r.id);
  else {
    store.set('lastList', r.view);
    if (!S.data && !S.loading) { load(); return; }
    body = !S.data ? '<div class="empty">Loading…</div>' : `${kpis()}${toolbar(r.view)}${r.view === 'table' ? tableView() : gridView()}
      <div class="foot">Hook rate = 3-sec video plays ÷ impressions. Hold rate = ThruPlays (15-sec, or the full video if shorter) ÷ impressions. Data from Meta, last synced ${acct().last_synced_at ? esc(new Date(acct().last_synced_at).toLocaleString()) : 'never'}.</div>`;
  }
  main.innerHTML = topBar() + body;
  wireTopBar();
  if (r.view === 'ad') wireDetail();
  else if (S.data) { wireToolbar(); if (r.view === 'table') wireTable(); }
}

async function loadAccounts() {
  const r = await api('/api/accounts');
  S.accounts = r.accounts;
  const enabled = S.accounts.filter((a) => a.enabled);
  if (!enabled.find((a) => a.id === S.account)) S.account = enabled[0]?.id || null;
}

let loadSeq = 0;
async function load() {
  const r = route();
  if (!S.account || !can('creatives') || !['grid', 'table', 'ad'].includes(r.view)) return render();
  const seq = ++loadSeq;
  const [since, until] = rangeFor(S.preset);
  S.data = null; S.loading = true; detailCache = null; render();
  try {
    const d = await api(`/api/creatives?account=${encodeURIComponent(S.account)}&since=${since}&until=${until}`);
    if (seq !== loadSeq) return;
    S.data = d;
  } catch (e) { S.data = { ads: [], totals: {}, previous: {} }; S.syncMsg = { err: true, text: e.message }; }
  S.loading = false;
  render();
}

document.addEventListener('click', (e) => {
  if (S.dpOpen && !e.target.closest('.dp')) { S.dpOpen = false; render(); }
});
window.addEventListener('hashchange', () => { if (!route().view.startsWith('ad')) detailCache = null; render(); window.scrollTo(0, 0); });

(async function start() {
  try {
    S.user = (await api('/api/me')).user;
    await loadAccounts();
    await load();
  } catch (e) { if (e.message !== 'signed out') $('#main').innerHTML = `<div class="note err">${esc(e.message)}</div>`; }
})();
