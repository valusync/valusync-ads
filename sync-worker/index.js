// "valusync-ads-cron" — a tiny Worker that wakes the dashboard every 3 hours
// so it refreshes data even when nobody presses Sync.
// Settings it needs (Worker → Settings → Variables and secrets):
//   DASHBOARD_URL  e.g. https://valusync-ads.pages.dev  (later https://ads.valusyncmedia.com)
//   CRON_KEY       the same secret value as the dashboard's CRON_KEY
export default {
  async scheduled(event, env, ctx) {
    const res = await fetch(`${env.DASHBOARD_URL.replace(/\/$/, '')}/api/cron`, {
      method: 'POST',
      headers: { 'x-cron-key': env.CRON_KEY }
    });
    console.log('cron', res.status, (await res.text()).slice(0, 2000));
  }
};
