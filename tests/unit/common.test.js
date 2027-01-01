const { test } = require('node:test');
const assert = require('node:assert/strict');
require('../helpers/env');
const { parseIstDateTime, istDate } = require('../../src/common/time');
const { likePattern } = require('../../src/common/sql');
const { escapeHtml } = require('../../src/common/html');
const { fromDatabaseError } = require('../../src/common/errors');
const { register } = require('../../src/modules/auth/auth.schema');
const { readSessionCookie } = require('../../src/common/cookies');
const { date: dateSchema, hours: hoursSchema } = require('../../src/common/schemas');
const { loadMigrations } = require('../../src/config/migrations');
const passwordResetEmail = require('../../src/templates/passwordResetEmail');

test('timestamps without an offset are India time', () => {
    assert.equal(parseIstDateTime('2026-05-12T10:00').toISOString(), '2026-05-12T04:30:00.000Z');
    assert.equal(parseIstDateTime('2026-05-12t10:00').toISOString(), '2026-05-12T04:30:00.000Z');
    assert.equal(parseIstDateTime('2026-05-12 10:00:00 +05:30').toISOString(), '2026-05-12T04:30:00.000Z');
    assert.equal(parseIstDateTime('2026-05-12T10:00:00Z').toISOString(), '2026-05-12T10:00:00.000Z');
    assert.equal(parseIstDateTime('2026-05-12').toISOString(), '2026-05-11T18:30:00.000Z');
    assert.equal(parseIstDateTime('2026-02-29T10:00'), null);
    assert.equal(parseIstDateTime('2026-02-31T10:00'), null);
    assert.equal(parseIstDateTime('2026-04-31'), null);
    assert.equal(parseIstDateTime('2026-05-01T24:00'), null);
    assert.equal(parseIstDateTime('May 1, 2026 Z'), null);
    assert.equal(parseIstDateTime('123456Z'), null);
    assert.equal(parseIstDateTime('nonsense'), null);
    assert.equal(istDate(new Date('2026-05-10T20:00:00Z')), '2026-05-11');
});

test('escaping', () => {
    assert.equal(likePattern('50%_a\\'), '%50\\%\\_a\\\\%');
    assert.equal(escapeHtml(`<b a="1">'&`), '&lt;b a=&quot;1&quot;&gt;&#39;&amp;');
    const mail = passwordResetEmail({ name: '<img src=x>', email: 'a@b.c', resetUrl: 'https://x/y' });
    assert.ok(!mail.html.includes('<img src=x>'));
    assert.ok(mail.html.includes('https://x/y'));
});

test('cookies preserve "=" characters in values', () => {
    assert.equal(readSessionCookie({ headers: { cookie: 'other=1; sevalog_session=abc=def==' } }), 'abc=def==');
    assert.equal(readSessionCookie({ headers: { cookie: 'sevalog_session=' } }), null);
});

test('database errors become safe API errors', () => {
    assert.equal(fromDatabaseError({ code: '23505', constraint: 'idx_users_email_lower_unique' }).status, 409);
    assert.equal(fromDatabaseError({ code: '23505', constraint: 'idx_users_email_lower_unique' }).status, 409);
    assert.equal(fromDatabaseError({ code: '22001' }).status, 400);
    assert.equal(fromDatabaseError({ code: '40P01' }).status, 503);
    assert.equal(fromDatabaseError({ code: '57014' }).status, 503);
    assert.equal(fromDatabaseError({ code: 'ECONNREFUSED' }).status, 503);
    assert.equal(fromDatabaseError(new Error('boom')), null);
});

test('registration input is validated and cleaned', () => {
    const valid = { firstName: ' Asha ', lastName: 'Rao', email: ' A@Example.ORG ', password: ' 12345678', profession: 'Teacher', phoneNumber: '   ', bloodGroup: '' };
    const parsed = register.parse(valid);
    assert.equal(parsed.firstName, 'Asha');
    assert.equal(parsed.email, 'a@example.org');
    assert.equal(parsed.password, ' 12345678', 'passwords are never trimmed');
    assert.equal(parsed.phoneNumber, null);
    const fails = (changes) => assert.equal(register.safeParse({ ...valid, ...changes }).success, false, JSON.stringify(changes));
    fails({ email: 'not-an-email' });
    fails({ password: 'short' });
    fails({ password: 'x'.repeat(73) });
    fails({ phoneNumber: 'abc' });
    fails({ phoneNumber: '1-------- ' });
    fails({ phoneNumber: '1 2-------' });
    fails({ firstName: 'x'.repeat(80) });
    fails({ profession: '' });
    fails({ dateOfBirth: '2999-01-01' });
    assert.equal(dateSchema('Date').safeParse('2026-05-01GARBAGE').success, false);
    for (const bad of ['', true, false, []]) assert.equal(hoursSchema('Hours', 24).safeParse(bad).success, false);
    assert.equal(hoursSchema('Hours', 24).parse('2.5'), 2.5);
});

test('migration files are numbered without gaps', () => {
    loadMigrations().forEach((m, i) => assert.equal(m.version, i + 1, m.id));
});
