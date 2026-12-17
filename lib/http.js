export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers }
  });
}

export function bad(message, status = 400) { return json({ error: message }, status); }

const YMD = /^\d{4}-\d{2}-\d{2}$/;
export function isYmd(s) { return typeof s === 'string' && YMD.test(s); }
export function isAccountId(s) { return typeof s === 'string' && /^act_\d{5,25}$/.test(s); }
