// Database schema. Tables are created automatically the first time the app runs,
// so nobody has to run migrations by hand.

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY,              -- e.g. act_2092707437773163
    name TEXT,
    currency TEXT,
    timezone TEXT,
    enabled INTEGER NOT NULL DEFAULT 1,
    last_synced_at TEXT,
    last_sync_status TEXT,
    backfilled_until TEXT,            -- oldest date already imported (YYYY-MM-DD)
    backfill_done INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS ads (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    name TEXT,
    status TEXT,
    effective_status TEXT,
    campaign_id TEXT, campaign_name TEXT,
    adset_id TEXT, adset_name TEXT,
    creative_id TEXT,
    format TEXT,                      -- video | image | carousel | flexible | other
    thumbnail_url TEXT,
    image_url TEXT,
    video_id TEXT,
    body TEXT, title TEXT, cta TEXT, link_url TEXT,
    preview_link TEXT,
    created_time TEXT,
    updated_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS ads_account ON ads(account_id)`,
  `CREATE TABLE IF NOT EXISTS daily (
    ad_id TEXT NOT NULL,
    account_id TEXT NOT NULL,
    date TEXT NOT NULL,               -- YYYY-MM-DD in the ad account's time zone
    spend REAL DEFAULT 0,
    impressions INTEGER DEFAULT 0,
    link_clicks INTEGER DEFAULT 0,
    purchases REAL DEFAULT 0,
    revenue REAL DEFAULT 0,
    video_3s INTEGER DEFAULT 0,
    thruplays INTEGER DEFAULT 0,
    p25 INTEGER DEFAULT 0, p50 INTEGER DEFAULT 0, p75 INTEGER DEFAULT 0, p100 INTEGER DEFAULT 0,
    PRIMARY KEY (ad_id, date)
  )`,
  `CREATE INDEX IF NOT EXISTS daily_account_date ON daily(account_id, date)`,
  `CREATE TABLE IF NOT EXISTS tags (
    ad_id TEXT NOT NULL,
    tag TEXT NOT NULL,
    PRIMARY KEY (ad_id, tag)
  )`
];

// Columns added after the first release. Adding one that already exists just errors, which we ignore.
const MIGRATIONS = [
  'ALTER TABLE ads ADD COLUMN post_id TEXT',
  'ALTER TABLE ads ADD COLUMN ig_permalink TEXT'
];

let ready = false;

export async function ensureSchema(db) {
  if (ready) return;
  await db.batch(SCHEMA.map((s) => db.prepare(s)));
  for (const m of MIGRATIONS) { try { await db.prepare(m).run(); } catch { /* already there */ } }
  ready = true;
}

// Adds the starter accounts listed in the STARTER_ACCOUNTS setting (comma separated).
export async function seedAccounts(env) {
  const ids = String(env.STARTER_ACCOUNTS || '')
    .split(',').map((s) => s.trim()).filter(Boolean)
    .map((s) => (s.startsWith('act_') ? s : 'act_' + s.replace(/\D/g, '')));
  for (const id of ids) {
    await env.DB.prepare('INSERT OR IGNORE INTO accounts (id) VALUES (?)').bind(id).run();
  }
}
