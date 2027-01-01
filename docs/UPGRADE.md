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
4. Create a new, empty database, put its address in `DATABASE_URL`, and build the schema. Databases from older releases cannot be upgraded; the command refuses them and changes nothing.

   ```bash
   npm run db:up
   ```
5. Create your admin account: `ADMIN_EMAIL=... ADMIN_PASSWORD=... npm run admin:create`
6. Start the API and check `/api/ready`.

To roll back all five migrations (`0001_schema_and_indexes`, `0002_functions_triggers_and_views`, `0003_seed_data`, `0004_rank_names`, `0005_remove_old_program_name`), run `npm run db:down -- 5` (this deletes all data).

## What the initial schema enforces

- Registration deadlines are validated against event end time in `Asia/Kolkata`.
- Certificate descriptions are HTML-escaped; event and task certificates follow corrections and revoke cleanly when eligibility disappears. Master certificates require at least 60 active hours and preserve original `issued_at` while active.
- Deleting a completed event hides it but keeps its hours, badges and certificates. An event deleted before completion does not count.
- Badges and certificates are taken back when a correction removes the hours they were based on.
- Case-insensitive email uniqueness (`idx_users_email_lower_unique`) and digit-normalized phone uniqueness (`idx_users_phone_digits_unique`) are enforced in PostgreSQL.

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
- The photo gallery and its endpoints are gone.
