const { test } = require('node:test');
const assert = require('node:assert/strict');
require('../helpers/env');
const { ticketSecret, organiserKey, memberTicket } = require('../../src/modules/attendance/sound');

const event = (id) => ({ event_id: id, starts_at: new Date('2027-01-10T01:30:00Z'), ends_at: new Date('2027-01-10T05:00:00Z') });

test('ticket keys are the ones that the phones expect', () => {
    // The example of the noctule documentation
    const secret = Buffer.from('bm9jdHVsZS1leGFtcGxlLWtleS1kby1ub3QtdXNlLWl0IQ==', 'base64');
    assert.equal(ticketSecret(secret, 1, 42).toString('base64'), '2QJigMW7k002m5DwmBhafGk9/O7Fvo4hoh9Lycx49QA=');
});

test('every event has its own key, and the key works for the time of the event', () => {
    const key = organiserKey(event('a'));
    assert.equal(Buffer.from(key.secret, 'base64').length, 32);
    assert.notEqual(key.secret, organiserKey(event('b')).secret);
    assert.equal(new Date(key.validFrom * 1000).toISOString(), '2027-01-10T00:55:00.000Z');
    assert.equal(new Date(key.validUntil * 1000).toISOString(), '2027-01-10T07:00:00.000Z');
    const [one, other] = [memberTicket(event('a'), 'x'), memberTicket(event('a'), 'y')];
    assert.notEqual(one.subjectId, other.subjectId);
    assert.notEqual(one.secret, other.secret);
    assert.ok(one.subjectId < 2 ** 48);
});
