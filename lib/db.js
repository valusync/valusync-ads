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
  )`,
  // Team & access
  `CREATE TABLE IF NOT EXISTS members (
    email TEXT PRIMARY KEY,
    name TEXT,
    role TEXT NOT NULL DEFAULT 'creative',   -- admin | buyer | creative | client
    sections TEXT NOT NULL DEFAULT '[]',     -- JSON list of section ids
    accounts TEXT NOT NULL DEFAULT '[]',     -- JSON list of ad account ids, or *
    status TEXT NOT NULL DEFAULT 'pending',  -- pending | active | blocked
    requested_at TEXT, approved_at TEXT, approved_by TEXT, last_seen_at TEXT
  )`,
  // Bulk launcher
  `CREATE TABLE IF NOT EXISTS templates (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id TEXT NOT NULL,
    name TEXT NOT NULL,
    kind TEXT NOT NULL,                      -- testing | scaling
    settings TEXT NOT NULL,                  -- JSON
    updated_at TEXT, updated_by TEXT
  )`,
  `CREATE TABLE IF NOT EXISTS launches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id TEXT NOT NULL,
    created_by TEXT, created_at TEXT,
    status TEXT NOT NULL DEFAULT 'ready',    -- ready | running | done | done_with_errors | failed
    plan TEXT NOT NULL,                      -- JSON, what was asked for
    state TEXT NOT NULL DEFAULT '{}',        -- JSON, Meta IDs and errors so far
    summary TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS launches_account ON launches(account_id, id)`,
  // Rules & action list
  `CREATE TABLE IF NOT EXISTS account_settings (
    account_id TEXT PRIMARY KEY,
    settings TEXT NOT NULL                   -- JSON: targets, prefixes, campaign kinds
  )`,
  `CREATE TABLE IF NOT EXISTS rules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id TEXT NOT NULL,
    kind TEXT NOT NULL,                      -- testing | scaling
    position INTEGER NOT NULL DEFAULT 0,
    enabled INTEGER NOT NULL DEFAULT 1,
    rule TEXT NOT NULL                       -- JSON: level, window, conditions, action
  )`,
  `CREATE TABLE IF NOT EXISTS flags (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id TEXT NOT NULL,
    rule_id INTEGER NOT NULL,
    object_type TEXT NOT NULL,               -- ad | campaign
    object_id TEXT NOT NULL,
    object_name TEXT, campaign_name TEXT, campaign_kind TEXT,
    action TEXT NOT NULL, label TEXT, reason TEXT, post_id TEXT,
    status TEXT NOT NULL DEFAULT 'open',     -- open | done | ignored | cleared
    note TEXT,
    created_at TEXT, updated_at TEXT, resolved_at TEXT, resolved_by TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS flags_account ON flags(account_id, status)`,
  // Weekly reports (slide decks)
  `CREATE TABLE IF NOT EXISTS reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id TEXT NOT NULL,
    title TEXT NOT NULL,
    since TEXT NOT NULL, until TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'draft',    -- draft | ready
    snapshot TEXT NOT NULL,                  -- JSON: the numbers when the report was made
    notes TEXT NOT NULL DEFAULT '{}',        -- JSON: the team's words, per slide
    created_by TEXT, created_at TEXT, updated_by TEXT, updated_at TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS reports_account ON reports(account_id, id)`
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
