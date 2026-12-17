// Small helpers shared by every page of the app.

export const $ = (sel, el = document) => el.querySelector(sel);
export const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const store = {
  get(k, d) { try { const v = localStorage.getItem('vs.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('vs.' + k, JSON.stringify(v)); } catch { /* private mode */ } }
};

export async function api(path, opts = {}) {
  const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...opts });
  if (res.status === 401) { location.href = '/login.html'; throw new Error('signed out'); }
  const body = await res.json().catch(() => ({}));
  if (res.status === 403 && body.pending) { location.href = '/pending.html'; throw new Error('pending'); }
  if (!res.ok && !('ok' in body)) {
    const err = new Error(body.error || `Request failed (${res.status})`);
    err.body = body; err.status = res.status;
    throw err;
  }
  return body;
}

export function moneyIn(cur, v, digits) {
  if (v == null || !isFinite(v)) return '—';
  const d = digits ?? (Math.abs(v) >= 1000 ? 0 : 2);
  try { return new Intl.NumberFormat(cur === 'INR' ? 'en-IN' : 'en-US', { style: 'currency', currency: cur || 'USD', currencyDisplay: 'narrowSymbol', maximumFractionDigits: d, minimumFractionDigits: d }).format(v); }
  catch { return Number(v).toFixed(d); }
}

export const fmtWhen = (iso) => {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleDateString([], { day: 'numeric', month: 'short' }) + ', ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
};

export function toast(text, bad = false) {
  let t = $('#toast');
  if (!t) { t = document.createElement('div'); t.id = 'toast'; t.setAttribute('role', 'status'); document.body.appendChild(t); }
  t.className = bad ? 'toast bad' : 'toast';
  t.textContent = text;
  t.style.display = 'block';
  clearTimeout(t._h);
  t._h = setTimeout(() => { t.style.display = 'none'; }, bad ? 6000 : 3000);
}

// A small dialog that asks for text (used for "Ignore" reasons). Resolves to the text, or null.
export function askText({ title, label, placeholder = '', ok = 'Save', min = 0 }) {
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'modal-wrap';
    wrap.innerHTML = `<div class="modal" role="dialog" aria-modal="true" aria-labelledby="mT">
      <h2 id="mT">${esc(title)}</h2>
      <label class="f">${esc(label)}<textarea class="in" rows="3" placeholder="${esc(placeholder)}"></textarea></label>
      <div class="row" style="justify-content:flex-end"><button class="btn sm" data-x>Cancel</button><button class="btn sm dark" data-ok>${esc(ok)}</button></div></div>`;
    document.body.appendChild(wrap);
    const ta = $('textarea', wrap);
    ta.focus();
    const done = (v) => { wrap.remove(); resolve(v); };
    $('[data-x]', wrap).onclick = () => done(null);
    wrap.onclick = (e) => { if (e.target === wrap) done(null); };
    wrap.onkeydown = (e) => { if (e.key === 'Escape') done(null); };
    $('[data-ok]', wrap).onclick = () => {
      const v = ta.value.trim();
      if (v.length < min) { ta.setAttribute('aria-invalid', 'true'); ta.focus(); return; }
      done(v);
    };
  });
}

// Header used by the non-dashboard pages: title, account picker, optional right side.
export function pageHead(title, sub, { accounts, account, right = '', picker = true } = {}) {
  const pick = picker && accounts ? `<label class="ctl acct"><span class="ctl-l">Account</span><select id="phAcct" aria-label="Ad account">
      ${accounts.filter((x) => x.enabled).map((x) => `<option value="${esc(x.id)}" ${x.id === account ? 'selected' : ''}>${esc(x.name || x.id)}${x.currency ? ' · ' + esc(x.currency) : ''}</option>`).join('')}
    </select></label>` : '';
  return `<div class="topbar"><div class="tb-title"><h1>${esc(title)}</h1>${sub ? `<div class="sub">${sub}</div>` : ''}</div>
    ${pick || right ? `<div class="tb-ctrls">${pick}${right ? `<div class="tb-right">${right}</div>` : ''}</div>` : ''}</div>`;
}
