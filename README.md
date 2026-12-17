# ValuSync Ads — creative analytics dashboard

Internal web app for the ValuSync team: every Meta ad creative with spend, ROAS, CPA, CTR,
hook rate and hold rate, by date range, with a Sync button and auto-sync every 3 hours.

- **Hook rate** = 3-second video plays ÷ impressions
- **Hold rate** = ThruPlays (15 seconds, or the whole video if shorter) ÷ impressions
- **Attribution** = whatever each ad set uses in Ads Manager (ValuSync default: 7-day click, 1-day view)

Runs on Cloudflare (Pages + D1 database + one small scheduled Worker), about **$5 a month**.

---

## One-time setup (about 45 minutes)

### 1. Database
Cloudflare dashboard → **Storage & databases → D1** → **Create database** → name it `valusync-ads`.

### 2. The web app (Cloudflare Pages)
1. **Workers & Pages → Create → Pages → Connect to Git** → choose `valusync/valusync-ads`.
2. Framework preset: **None**. Build command: *leave empty*. Build output directory: `public`.
3. **Save and Deploy.** It will show an error page until the next steps are done; that's expected.
4. In the project: **Settings → Bindings → Add → D1 database**. Variable name `DB`, database `valusync-ads`.

### 3. Settings (project → Settings → Variables and secrets, Production)

| Name | Type | Value |
|---|---|---|
| `META_TOKEN` | Secret | The Meta system user key |
| `SESSION_SECRET` | Secret | Any long random text (40+ characters, generate one in your password manager) |
| `CRON_KEY` | Secret | Another long random text, different from the one above |
| `GOOGLE_CLIENT_ID` | Text | From step 4 |
| `GOOGLE_CLIENT_SECRET` | Secret | From step 4 |
| `ALLOWED_DOMAIN` | Text | `valusyncmedia.com` |
| `ADMIN_EMAILS` | Text | `shivam@valusyncmedia.com` (comma-separate more admins) |
| `STARTER_ACCOUNTS` | Text | `act_2092707437773163` |

Optional: `ALLOWED_EMAILS` (people outside the company domain, comma separated), `META_API_VERSION` (default `v25.0`).

After changing settings: **Deployments → latest → Retry deployment**, so the app picks them up.

### 4. "Sign in with Google"
1. Go to console.cloud.google.com, signed in as your ValuSync Google account. Create a project called `ValuSync Ads`.
2. **Google Auth Platform → Branding**: app name `ValuSync Ads`, your support email. **Audience: Internal** (only ValuSync Workspace accounts can sign in).
3. **Clients → Create client → Web application.** Authorized redirect URIs:
   - `https://valusync-ads.pages.dev/api/auth/callback` (use your real `*.pages.dev` address)
   - later also `https://ads.valusyncmedia.com/api/auth/callback`
4. Copy the Client ID and Client secret into step 3.

### 5. Auto-sync every 3 hours (small Worker)
1. **Workers & Pages → Create → Worker** → name `valusync-ads-cron` → Deploy.
2. **Edit code** → replace everything with the contents of `sync-worker/index.js` → Deploy.
3. **Settings → Triggers → Add Cron Trigger** → `0 */3 * * *`.
4. **Settings → Variables and secrets**: `DASHBOARD_URL` = your dashboard address, `CRON_KEY` (Secret) = the same value as in step 3.

### 6. Meta
In ValuSync's business manager, on the system user → **Assign assets**: add each ad account (full control),
and also the brand's **Facebook Page**. Without the Page, Meta may refuse to play the video files.

### 7. First data
Open the dashboard → **Sync now** (pulls the last 3 days) → **Accounts & access → Import history now**
(pulls older months). After that, the auto-sync keeps it current and keeps importing history.

### 8. Subdomain (when ready)
1. Pages project → **Custom domains → Set up a custom domain** → `ads.valusyncmedia.com`.
2. GoDaddy → DNS for valusyncmedia.com → **Add record**: type `CNAME`, name `ads`, value `valusync-ads.pages.dev`.
   Nothing else in GoDaddy changes; email and the website are untouched.
3. Add the new redirect URI in Google (step 4.3) and update `DASHBOARD_URL` in the cron Worker.

---

## Adding accounts
Share the client's ad account with ValuSync's business manager (full control), assign it to the system user,
then **Accounts & access → Add account** in the dashboard.

## Naming convention (powers the tags and Group by)
Recommended: `ANGLE_HOOK_FORMAT_vN`, e.g. `PRICEOBJ_H1_UGC_v2`.
The reader is forgiving: any order, any separator (`_ - |` or spaces), any letter case, and extra words
like "Copy" are fine. It looks for a hook (`H1`, `Hook2`), a version (`v3`), a known format word
(UGC, Static, Carousel, Reel, Testimonial, Review, Founder, Demo…) and takes the first other word as the angle.
The full ad name from Meta is always shown; tags are an extra layer. Names with none of these just show without tags.
You can also add manual tags to any creative on its detail page.

## Files
- `public/` — the screens (plain HTML, CSS, JavaScript)
- `functions/` — the server side (sign-in, data, sync)
- `lib/` — shared code: database, Meta API, sync logic
- `sync-worker/` — the 3-hourly trigger
