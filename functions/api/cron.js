// Called every 3 hours by the small "valusync-ads-cron" Worker.
// Refreshes the last 7 days for every account, then imports older history bit by bit.
import { json } from '../../lib/http.js';
import { syncAccount, backfillStep } from '../../lib/sync.js';

async function run(env) {
  const started = Date.now();
  const accounts = (await env.DB.prepare('SELECT id FROM accounts WHERE enabled = 1').all()).results;
  const report = [];
  for (const a of accounts) {
    const r = await syncAccount(env, a.id, { days: 7 });
    report.push({ account: a.id, ...r });
  }
  // Use the remaining time to import history, a month at a time.
  for (const a of accounts) {
    for (let i = 0; i < 6 && Date.now() - started < 80000; i++) {
      try {
        const b = await backfillStep(env, a.id);
        if (b.done) break;
      } catch (e) { report.push({ account: a.id, backfill_error: e.message }); break; }
    }
  }
  return report;
}

export async function onRequest({ request, env }) {
  const key = request.headers.get('x-cron-key') || new URL(request.url).searchParams.get('key');
  if (!env.CRON_KEY || key !== env.CRON_KEY) return json({ error: 'Forbidden' }, 403);
  return json({ ok: true, report: await run(env) });
}
