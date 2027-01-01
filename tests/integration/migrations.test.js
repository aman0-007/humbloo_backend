const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
require('../helpers/env');
const { Client } = require('pg');
const { env } = require('../../src/config/env');
const { ensureDatabase } = require('../helpers/database');
const { loadMigrations, createMigrator } = require('../../src/config/migrations');

const SCHEMA = 'migrations_test';
const all = loadMigrations();
let client;
const migrator = (migrations = all) => createMigrator(client, { migrations, log: () => {} });

/** Everything that defines the schema, as comparable text. */
async function snapshot() {
    const { rows } = await client.query(`
        SELECT 'column ' || table_name || '.' || column_name || ' ' || data_type || COALESCE(numeric_precision::text, '') || COALESCE(column_default, '') AS item
        FROM information_schema.columns WHERE table_schema = '${SCHEMA}' AND table_name <> 'schema_migrations'
        UNION ALL SELECT 'index ' || indexdef FROM pg_indexes WHERE schemaname = '${SCHEMA}' AND tablename <> 'schema_migrations'
        UNION ALL SELECT 'trigger ' || pg_get_triggerdef(t.oid) FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
            WHERE c.relnamespace = '${SCHEMA}'::regnamespace AND NOT t.tgisinternal
        UNION ALL SELECT 'constraint ' || conrelid::regclass || ' ' || pg_get_constraintdef(oid) FROM pg_constraint
            WHERE connamespace = '${SCHEMA}'::regnamespace AND conrelid <> COALESCE(to_regclass('schema_migrations'), 0)
        UNION ALL SELECT 'function ' || regexp_replace(pg_get_functiondef(oid), '\\s+', ' ', 'g') FROM pg_proc WHERE pronamespace = '${SCHEMA}'::regnamespace
            AND prolang <> (SELECT oid FROM pg_language WHERE lanname = 'c') -- pgcrypto stays installed
        UNION ALL SELECT 'view ' || viewname || definition FROM pg_views WHERE schemaname = '${SCHEMA}'
        UNION ALL SELECT 'type ' || typname FROM pg_type WHERE typnamespace = '${SCHEMA}'::regnamespace AND typtype = 'e'
        ORDER BY 1`);
    return rows.map((r) => r.item);
}

before(async () => {
    await ensureDatabase();
    client = new Client(env.db);
    await client.connect();
});
beforeEach(() => client.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE; CREATE SCHEMA ${SCHEMA}; SET search_path TO ${SCHEMA}`));
after(async () => {
    await client.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await client.end();
});

test('single initial schema migrates up, down to empty, and back identically', async () => {
    assert.equal(all.length, 1, 'initial setup uses one consolidated migration pair');
    const empty = await snapshot();
    await migrator().up();
    const applied = await snapshot();
    assert.ok(applied.length > empty.length);
    await migrator().down(1);
    assert.deepEqual(await snapshot(), empty);
    await migrator().up();
    assert.deepEqual(await snapshot(), applied);
});

test('an existing database is refused until it is adopted with baseline', async () => {
    const second = { version: 2, id: '0002_marker', up: 'CREATE TABLE marker (id int PRIMARY KEY)', down: 'DROP TABLE marker' };
    const two = [all[0], second];
    await client.query(all[0].up);
    await assert.rejects(migrator(two).up(), /baseline/);
    await migrator(two).baseline(1);
    assert.deepEqual(await migrator(two).up(), ['0002_marker']);
    assert.ok((await migrator(two).status()).every((m) => m.appliedAt));
});

test('a failing migration leaves nothing behind, and edited files are detected', async () => {
    const broken = [all[0], { version: 2, id: '0002_broken', up: 'CREATE TABLE half (id int); SELECT nope;', down: '' }];
    await assert.rejects(migrator(broken).up(), /0002_broken \(up\) failed and was rolled back/);
    assert.equal((await client.query(`SELECT to_regclass('half') AS t`)).rows[0].t, null);
    assert.equal((await migrator().status()).filter((m) => m.appliedAt).length, 1);
    await assert.rejects(migrator([{ ...all[0], up: `${all[0].up} -- edited` }]).up(), /edited after it was applied/);
});

test('initial schema enforces escaping, constraints, normalized phones, and soft-deleted event exclusion', async () => {
    await migrator().up();
    await client.query(`
        INSERT INTO users (user_id, first_name, last_name, email, phone_number, password_hash, profession)
            VALUES ('00000000-0000-4000-8000-000000000001', 'V', '1', 'Quote@Example.org', '+91 98765 43210', 'x', 'x');
        INSERT INTO events (event_id, title, status, event_date, start_time, end_time, volunteers_needed, location_name, location_address)
            VALUES ('00000000-0000-4000-8000-0000000000e1', 'A & "B" <C>', 'published', '2026-01-10', '10:00', '12:00', 5, 'x', 'x');
        INSERT INTO attendance (event_id, volunteer_id, status, check_in_time, check_out_time)
            VALUES ('00000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-000000000001', 'present', '2026-01-10T10:00+05:30', '2026-01-10T12:00+05:30');
        UPDATE events SET status = 'completed';`);

    const { description } = (await client.query('SELECT description FROM certificates')).rows[0];
    assert.ok(description.includes('<p class="cert-text">'));
    assert.ok(description.includes('A &amp; &quot;B&quot; &lt;C&gt;'));

    // Case-insensitive email and digit-normalized phone uniqueness
    await assert.rejects(
        client.query(`INSERT INTO users (first_name, last_name, email, password_hash, profession) VALUES ('V', '2', 'quote@example.org', 'x', 'x')`),
        (err) => err.code === '23505'
    );
    await assert.rejects(
        client.query(`INSERT INTO users (first_name, last_name, email, phone_number, password_hash, profession) VALUES ('V', '2', 'other@example.org', '+91-98765-43210', 'x', 'x')`),
        (err) => err.code === '23505'
    );
    // Negative hours rejected
    await assert.rejects(
        client.query(`UPDATE attendance SET hours_logged = -1 WHERE event_id = '00000000-0000-4000-8000-0000000000e1'`),
        (err) => err.code === '23514'
    );
    // Unused legacy view is absent
    assert.equal((await client.query(`SELECT to_regclass('active_events_view') AS v`)).rows[0].v, null);

    // Soft-deleting an event excludes its hours from volunteer_totals and master certs
    await client.query(`
        INSERT INTO tasks (assigned_to, title, status, hours_awarded)
            VALUES ('00000000-0000-4000-8000-000000000001', 'Big Task', 'completed', 58);`);
    const beforeDel = (await client.query(`SELECT revoked_at, issued_at FROM certificates WHERE type = 'master'`)).rows[0];
    assert.equal(beforeDel.revoked_at, null);

    // Increasing hours while active keeps original issued_at
    await client.query(`
        INSERT INTO tasks (task_id, assigned_to, title, status, hours_awarded)
            VALUES ('00000000-0000-4000-8000-0000000000f2', '00000000-0000-4000-8000-000000000001', 'Extra Task', 'completed', 2);`);
    const afterAdd = (await client.query(`SELECT hours_credited, issued_at FROM certificates WHERE type = 'master'`)).rows[0];
    assert.equal(afterAdd.hours_credited, '62.00');
    assert.equal(afterAdd.issued_at.toISOString(), beforeDel.issued_at.toISOString());

    await client.query(`DELETE FROM tasks WHERE task_id = '00000000-0000-4000-8000-0000000000f2'`);
    await client.query(`UPDATE events SET is_deleted = TRUE WHERE event_id = '00000000-0000-4000-8000-0000000000e1'`);
    const total = (await client.query(`SELECT total_hours_logged FROM volunteer_totals`)).rows[0];
    assert.equal(total.total_hours_logged, '58.00');
    const afterDel = (await client.query(`SELECT revoked_at FROM certificates WHERE type = 'master'`)).rows[0];
    assert.ok(afterDel.revoked_at);
});
