# Upgrading to version 2

Deploy the API and the website together: the website uses new endpoints.

## Before you start

These were published in the Git history of this public repository, so treat them as known to everybody:

1. **Change the database password, the email app password and `JWT_SECRET`.** Deleting the file from Git does not help. A new `JWT_SECRET` signs everybody out once.
2. **Change the password of every admin account created by the old `scripts/initialSeed.js`** with `npm run admin:create`, or deactivate accounts you do not use.

## Steps

1. Back up: `pg_dump "$DATABASE_URL" -Fc -f before-v2.dump`
2. Update `.env`:
   - `JWT_SECRET`: at least 32 characters, `openssl rand -hex 32`
   - `FRONTEND_URL`: the address of the website. Now required in production; password reset links use it.
   - `NODE_ENV=production`
   - `CORS_ORIGINS`: any other website address that calls the API
   - `APP_URL` is no longer used.
3. `npm ci --omit=dev` (the project now uses `package-lock.json`; `bun.lock` is gone)
4. Tell the migration tool what the database already has, then upgrade:

   ```bash
   npm run db:baseline -- 2
   ```
   ```bash
   npm run db:up
   ```

   Use `baseline 1` if the file `db_initialization002.up.sql` (rounding hours to 30 minutes) was never applied.
5. Restart the API and check `/api/ready`.

To go back: restore the backup, or run `npm run db:down -- 7` (after `baseline 2`) or `npm run db:down -- 8` (after `baseline 1`) and start the old version. Note that rolling back `0006` drops all `gallery_posts` data.

## What the migrations change in existing data

- Registration deadlines later than the end of their event are moved to the end.
- Certificates of volunteers who were later marked as not present, and of deleted or non-completed tasks, are revoked. The verification page then says so. Older certificates with 0 hours stay valid.
- Migration `0009` repairs any certificate descriptions affected by naive HTML escaping in `0005`, resyncs master certificates, excludes soft-deleted events from stats/ranks/master certificates/badges, enforces case-insensitive email uniqueness (resolve any pre-existing case-only duplicate emails before running `0009`), and adds missing unique/query indexes.

## What behaves differently

- The website signs in with a cookie that scripts cannot read, instead of a token in the browser storage. Everybody signs in again once (and once after upgrading to purpose-derived JWT keys). `FRONTEND_URL` must use `https://` in production; `COOKIE_SAME_SITE=none` also requires `https://` on `FRONTEND_URL`.
- New volunteers confirm their email address before they can sign up for events, so email settings must work. Existing accounts count as confirmed.
- Admins have a level. Existing admins stay `full`. Make a coordinator with `ADMIN_EMAIL=... ADMIN_PASSWORD=... ADMIN_LEVEL=coordinator npm run admin:create`.
- Without a database the API does not start. The old built-in fake database, which accepted fake logins, is gone.
- Passwords need 8 characters (up to 72 UTF-8 bytes). Existing shorter ones still work until they are changed.
- Changing a password issues a new token/cookie for the current session and signs out all other devices; resetting a password or deactivating an account signs that user out everywhere.
- 10 failed logins block that account for that IP address for 15 minutes (`LOGIN_MAX_FAILURES`), and `LOGIN_MAX_FAILURES * 10` failed logins block that IP across all accounts.
- When a place becomes free, the first person on the waitlist gets it automatically.
- Event/task certificates need more than 0 hours and follow later corrections of attendance; master certificates require at least 60 total hours.
- Only its creator manages a task. If that admin was deactivated, every admin can.
- Public event data no longer contains the contact's phone number.
