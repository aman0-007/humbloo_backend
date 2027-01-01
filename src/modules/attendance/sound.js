/**
 * Keys for checking in by sound. A member's phone plays its ticket, an organiser's phone hears it.
 * Nothing is stored: every key follows from the server secret and the event.
 * The format is described in https://github.com/aman0-007/noctule/blob/main/docs/KEYS.md.
 */
const crypto = require('crypto');
const { deriveKey } = require('../auth/tokens');
const { CHECKIN_OPENS_BEFORE, CHECKOUT_CLOSES_AFTER } = require('../events/events.rules');
const { MINUTE } = require('../../common/time');

const SOUND_KEY = deriveKey('sound');
const PURPOSE = 'ticket';
/** The same for all events. Their secrets tell them apart. */
const DOMAIN = 1;
const CLOCK_DIFFERENCE = 5 * MINUTE;

const seconds = (ms) => Math.floor(ms / 1000);
const validUntil = (event) => seconds(event.ends_at.getTime() + CHECKOUT_CLOSES_AFTER);
const eventSecret = (eventId) => crypto.createHmac('sha256', SOUND_KEY).update(eventId).digest();

/** The number that stands for a registration in the sound: 48 bits, because that is what fits. */
const soundNumber = (attendanceId) => crypto.createHash('sha256').update(attendanceId).digest().readUIntBE(0, 6);

function ticketSecret(secret, domain, number) {
    const scope = Buffer.alloc(8);
    scope.writeUInt16BE(domain, 0);
    scope.writeUIntBE(number, 2, 6);
    return Buffer.from(crypto.hkdfSync('sha256', secret, Buffer.alloc(32), Buffer.concat([Buffer.from(`sonic/v1/${PURPOSE}`), scope]), 32));
}

/** For the organiser's phone: recognises every ticket of this event. */
const organiserKey = (event) => ({
    domainId: DOMAIN,
    secret: eventSecret(event.event_id).toString('base64'),
    validFrom: seconds(event.starts_at.getTime() - CHECKIN_OPENS_BEFORE - CLOCK_DIFFERENCE),
    validUntil: validUntil(event),
});

/** For one member's phone: only speaks for this registration. */
function memberTicket(event, attendanceId) {
    const subjectId = soundNumber(attendanceId);
    const secret = ticketSecret(eventSecret(event.event_id), DOMAIN, subjectId);
    return { purpose: PURPOSE, domainId: DOMAIN, subjectId, secret: secret.toString('base64'), validUntil: validUntil(event) };
}

module.exports = { soundNumber, ticketSecret, organiserKey, memberTicket };
