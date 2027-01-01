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

test('every down migration restores exactly the schema from before its up migration', async () => {
    const beforeSteps = [await snapshot()];
    for (const _ of all) {
        await migrator().up(1);
        beforeSteps.push(await snapshot());
    }
    for (let i = all.length - 1; i >= 0; i -= 1) {
        await migrator().down(1);
        assert.deepEqual(await snapshot(), beforeSteps[i], `after reverting ${all[i].id}`);
    }
    await migrator().up();
    assert.deepEqual(await snapshot(), beforeSteps.at(-1));
    assert.equal((await client.query('SELECT COUNT(*)::int AS c FROM certificate_templates')).rows[0].c, 9);
    assert.equal((await client.query('SELECT COUNT(*)::int AS c FROM ranks')).rows[0].c, 7);
    assert.equal((await client.query('SELECT COUNT(*)::int AS c FROM badges')).rows[0].c, 21);
});

test('databases without a history or from older migration files are refused and left unchanged', async () => {
    await client.query(all[0].up);
    await assert.rejects(migrator().up(), /new, empty database/);

    await client.query(`DROP SCHEMA ${SCHEMA} CASCADE; CREATE SCHEMA ${SCHEMA}`);
    await migrator().up();
    await client.query(`UPDATE schema_migrations SET name = '0002_from_an_older_release' WHERE version = 2`);
    for (const command of ['up', 'down', 'status']) await assert.rejects(migrator()[command](all.length), /different set of migration files/, command);
    assert.ok((await client.query(`SELECT to_regclass('users') AS t`)).rows[0].t);
});

test('reverting the seed data keeps badges that volunteers have earned', async () => {
    await migrator().up();
    await client.query(`
        INSERT INTO users (user_id, first_name, last_name, email, password_hash, profession)
            VALUES ('00000000-0000-4000-8000-000000000001', 'V', '1', 'v@example.org', 'x', 'x');
        INSERT INTO tasks (assigned_to, title, status, hours_awarded) VALUES ('00000000-0000-4000-8000-000000000001', 'T', 'completed', 3);`);
    await migrator().down(all.length - 2); // the seed data is migration 3
    await migrator().up();
    assert.equal((await client.query('SELECT COUNT(*)::int AS c FROM user_badges')).rows[0].c, 1);
    assert.equal((await client.query('SELECT COUNT(*)::int AS c FROM badges')).rows[0].c, 21);
});

test('the ranks get new names at the same hours, and the old ones back', async () => {
    const names = async () => (await client.query('SELECT name FROM ranks ORDER BY min_hours')).rows.map((r) => r.name);
    await migrator().up(3);
    const old = await names();
    assert.equal(old[1], 'Spark of Change');
    await migrator().up(1);
    assert.deepEqual(await names(), ['New Friend', 'Helping Hand', 'Steady Light', 'Warm Heart', 'Torchbearer', 'Community Pillar', 'Living Example']);
    await migrator().down(1);
    assert.deepEqual(await names(), old);
});

test('the old program name is gone everywhere, also from issued certificates', async () => {
    const texts = async () => (await client.query(`
        SELECT description AS text FROM badges UNION ALL SELECT name FROM ranks UNION ALL SELECT template_text FROM certificate_templates
        UNION ALL SELECT description FROM certificates ORDER BY 1`)).rows.map((r) => r.text);
    await migrator().up(4);
    await client.query(`
        INSERT INTO users (user_id, first_name, last_name, email, password_hash, profession)
            VALUES ('00000000-0000-4000-8000-000000000001', 'V', '1', 'v@example.org', 'x', 'x');
        INSERT INTO tasks (assigned_to, title, status, hours_awarded) VALUES ('00000000-0000-4000-8000-000000000001', 'T', 'completed', 60);`);
    const old = await texts();
    assert.equal(old.filter((t) => /neev/i.test(t)).length, 10, '8 badges, the template and the certificate');
    await migrator().up(1);
    assert.deepEqual((await texts()).filter((t) => /neev/i.test(t)), []);
    assert.ok((await texts()).some((t) => t.includes('60.00 verified hours</strong> and completing the core community service requirement')));
    await migrator().down(1);
    assert.deepEqual(await texts(), old);
});

test('a failing migration leaves nothing behind, and edited files are detected', async () => {
    const broken = [...all, { version: all.length + 1, id: '9999_broken', up: 'CREATE TABLE half (id int); SELECT nope;', down: '' }];
    await assert.rejects(migrator(broken).up(), /9999_broken \(up\) failed and was rolled back/);
    assert.equal((await client.query(`SELECT to_regclass('half') AS t`)).rows[0].t, null);
    assert.equal((await migrator().status()).filter((m) => m.appliedAt).length, all.length);
    await assert.rejects(migrator([{ ...all[0], up: `${all[0].up} -- edited` }, ...all.slice(1)]).up(), /edited after it was applied/);
});

test('certificate rules, escaping, constraints, normalized phones, and deleted events', async () => {
    await migrator().up();
    await client.query(`
        INSERT INTO users (user_id, first_name, last_name, email, phone_number, password_hash, profession) VALUES
            ('00000000-0000-4000-8000-000000000001', 'V', '1', 'Quote@Example.org', '+91 98765 43210', 'x', 'x'),
            ('00000000-0000-4000-8000-000000000002', 'V', '2', 'Second@Example.org', '+91 98765 43211', 'x', 'x');
        INSERT INTO events (event_id, title, status, event_date, start_time, end_time, volunteers_needed, location_name, location_address)
            VALUES ('00000000-0000-4000-8000-0000000000e1', 'A & "B" <C>', 'published', '2026-01-10', '10:00', '12:00', 5, 'x', 'x');
        INSERT INTO attendance (event_id, volunteer_id, status, check_in_time, check_out_time)
            VALUES ('00000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-000000000001', 'present', '2026-01-10T10:00+05:30', '2026-01-10T12:00+05:30');
        UPDATE events SET status = 'completed';`);

    const eventCert = (await client.query(`SELECT description, issued_at FROM certificates WHERE type = 'event'`)).rows[0];
    assert.ok(eventCert.description.includes('<p class="cert-text">'));
    assert.ok(eventCert.description.includes('A &amp; &quot;B&quot; &lt;C&gt;'));

    // Certificate target check prevents mismatched event/task/master references
    await assert.rejects(
        client.query(`INSERT INTO certificates (user_id, type, event_id) VALUES ('00000000-0000-4000-8000-000000000002', 'master', '00000000-0000-4000-8000-0000000000e1')`),
        (err) => err.code === '23514'
    );

    // Case-insensitive email and digit-normalized phone uniqueness
    await assert.rejects(
        client.query(`INSERT INTO users (first_name, last_name, email, password_hash, profession) VALUES ('V', '3', 'quote@example.org', 'x', 'x')`),
        (err) => err.code === '23505'
    );
    await assert.rejects(
        client.query(`INSERT INTO users (first_name, last_name, email, phone_number, password_hash, profession) VALUES ('V', '3', 'other@example.org', '+91-98765-43210', 'x', 'x')`),
        (err) => err.code === '23505'
    );
    // Negative hours rejected
    await assert.rejects(
        client.query(`UPDATE attendance SET hours_logged = -1 WHERE event_id = '00000000-0000-4000-8000-0000000000e1'`),
        (err) => err.code === '23514'
    );
    // Unused legacy view is absent
    assert.equal((await client.query(`SELECT to_regclass('active_events_view') AS v`)).rows[0].v, null);

    // Reassigning a completed task revokes the old assignee's cert and issues one for the new assignee
    await client.query(`
        INSERT INTO tasks (task_id, assigned_to, title, status, hours_awarded)
            VALUES ('00000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-000000000001', 'Big Task', 'completed', 58);`);
    const beforeDel = (await client.query(`SELECT revoked_at, issued_at FROM certificates WHERE type = 'master'`)).rows[0];
    assert.equal(beforeDel.revoked_at, null);

    // Increasing hours while active keeps original issued_at
    await client.query(`
        INSERT INTO tasks (task_id, assigned_to, title, status, hours_awarded)
            VALUES ('00000000-0000-4000-8000-0000000000f2', '00000000-0000-4000-8000-000000000001', 'Extra Task', 'completed', 2);`);
    const afterAdd = (await client.query(`SELECT hours_credited, issued_at FROM certificates WHERE type = 'master'`)).rows[0];
    assert.equal(afterAdd.hours_credited, '62.00');
    assert.equal(afterAdd.issued_at.toISOString(), beforeDel.issued_at.toISOString());

    // Title update refreshes task certificate HTML description
    await client.query(`UPDATE tasks SET title = 'Renamed <Task>', assigned_to = '00000000-0000-4000-8000-000000000002' WHERE task_id = '00000000-0000-4000-8000-0000000000f2'`);
    const taskCerts = (await client.query(`SELECT user_id, revoked_at, description FROM certificates WHERE task_id = '00000000-0000-4000-8000-0000000000f2' ORDER BY user_id`)).rows;
    assert.equal(taskCerts.length, 2);
    assert.ok(taskCerts[0].revoked_at, 'previous assignee task cert revoked');
    assert.equal(taskCerts[1].revoked_at, null, 'new assignee task cert issued');
    assert.ok(taskCerts[1].description.includes('Renamed &lt;Task&gt;'));

    // Deleting the completed event changes nothing for the volunteer
    const hours = async () => (await client.query(`SELECT total_hours_logged FROM volunteer_totals WHERE user_id = '00000000-0000-4000-8000-000000000001'`)).rows[0].total_hours_logged;
    const master = async () => (await client.query(`SELECT revoked_at FROM certificates WHERE type = 'master' AND user_id = '00000000-0000-4000-8000-000000000001'`)).rows[0];
    assert.equal(await hours(), '60.00');
    await client.query(`UPDATE events SET is_deleted = TRUE WHERE event_id = '00000000-0000-4000-8000-0000000000e1'`);
    assert.equal(await hours(), '60.00');
    assert.equal((await master()).revoked_at, null);

    // Deleting attendance revokes the event certificate
    await client.query(`DELETE FROM attendance WHERE event_id = '00000000-0000-4000-8000-0000000000e1' AND volunteer_id = '00000000-0000-4000-8000-000000000001'`);
    const eventCertAfter = (await client.query(`SELECT revoked_at FROM certificates WHERE type = 'event'`)).rows[0];
    assert.ok(eventCertAfter.revoked_at);
    assert.equal(await hours(), '58.00');
    assert.ok((await master()).revoked_at, 'below 60 hours the master certificate is revoked');
});
