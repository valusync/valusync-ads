// Passes Meta's ad images through our own address, so the PowerPoint export can embed them
// (Meta's image servers don't allow other sites to read them directly). Meta images only.
const OK = /(^|\.)(fbcdn\.net|facebook\.com|fbsbx\.com|cdninstagram\.com)$/i;

export async function onRequestGet({ request }) {
  const u = new URL(request.url).searchParams.get('u') || '';
  let target;
  try { target = new URL(u); } catch { return new Response('Bad image address', { status: 400 }); }
  if (target.protocol !== 'https:' || !OK.test(target.hostname)) return new Response('Only Meta images', { status: 400 });
  const res = await fetch(target.toString(), { redirect: 'follow', cf: { cacheTtl: 86400, cacheEverything: true } });
  const type = res.headers.get('Content-Type') || '';
  if (!res.ok || !type.startsWith('image/')) return new Response('Image not available', { status: 404 });
  return new Response(res.body, { headers: { 'Content-Type': type, 'Cache-Control': 'private, max-age=86400' } });
}
