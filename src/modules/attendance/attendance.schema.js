const { z } = require('zod');
const s = require('../../common/schemas');

const STATUSES = ['registered', 'withdrawn', 'present', 'absent', 'waitlisted'];

/** Only the fields that are sent are changed. A null time clears it. */
const changes = {
    status: z.enum(STATUSES, { error: `Invalid attendance status. Allowed values: ${STATUSES.join(', ')}` }).optional(),
    check_in_time: s.dateTime('Check-in time'),
    check_out_time: s.dateTime('Check-out time'),
    hours_logged: s.hours('Hours', 24).optional(),
    admin_remarks: s.clearableText('Remarks', 1000),
};

const hasChange = ({ volunteer_id: _ignored, ...v }) => Object.values(v).some((x) => x !== undefined);
const NOTHING = 'No updatable attendance fields provided in request body.';

const updateByVolunteer = z.object({ volunteer_id: s.uuid('volunteer ID'), ...changes }).refine(hasChange, NOTHING);
const updateByRegistration = z.object(changes).refine(hasChange, NOTHING);
const registrationParams = z.object({ id: s.uuid('event ID'), registrationId: s.uuid('registration ID') });

const qrQuery = z.object({ type: z.enum(['checkin', 'checkout'], { error: 'Invalid QR type.' }).default('checkin') });

/** `subject_id` is the number of the ticket that was heard: 48 bits. */
const soundCheck = z.object({
    type: z.enum(['checkin', 'checkout'], { error: 'Type must be checkin or checkout.' }),
    subject_id: z.number({ error: 'Ticket number is required.' }).int('Invalid ticket number.').min(0, 'Invalid ticket number.').max(2 ** 48 - 1, 'Invalid ticket number.'),
});

/** Older clients send `qrToken`. */
const scan = z.preprocess(
    (body) => ({ token: body?.token || body?.qrToken }),
    z.object({ token: z.string({ error: 'QR token is required.' }).min(1, 'QR token is required.').max(4000) })
);

module.exports = { updateByVolunteer, updateByRegistration, registrationParams, qrQuery, soundCheck, scan };
