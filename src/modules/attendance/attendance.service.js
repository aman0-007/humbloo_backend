const { withTransaction } = require('../../config/database');
const { badRequest, notFound } = require('../../common/errors');
const { HOUR, MINUTE } = require('../../common/time');
const events = require('../events/events.repository');
const timeline = require('../events/timeline.repository');
const { assertCheckoutWindow, CHECKIN_OPENS_BEFORE } = require('../events/events.rules');
const { verifyQrToken } = require('../auth/tokens');
const repository = require('./attendance.repository');
const { promoteWaitlist } = require('./waitlist');

const { ACTIONS } = timeline;
const WITHDRAW_CUTOFF = 30 * MINUTE;
const TIMES_AROUND_EVENT = 12 * HOUR;
const TAKES_A_PLACE = ['registered', 'present'];

/** Lock order is always event first, then attendance, so requests cannot deadlock. */
async function lockEvent(client, eventId) {
    const event = await events.lock(client, eventId);
    if (!event) throw notFound('Event not found.');
    return event;
}

const register = (eventId, userId) =>
    withTransaction(async (client) => {
        const event = await lockEvent(client, eventId);
        const now = event.db_now;
        if (event.status !== 'published') throw badRequest('Registration is not available for this event.');
        if (now >= event.starts_at) throw badRequest('Registration has closed. The event has already started.');
        if (event.registration_deadline && now > event.registration_deadline) {
            throw badRequest('The registration deadline for this event has passed.');
        }

        const existing = await repository.lockForVolunteer(client, eventId, userId);
        if (existing?.status === 'registered') throw badRequest('You have already registered.', 'ALREADY_REGISTERED');
        if (existing?.status === 'waitlisted') throw badRequest('You are already on the waitlist.', 'ALREADY_WAITLISTED');
        if (existing && ['present', 'absent'].includes(existing.status)) throw badRequest('Attendance has already been marked.');

        const registered = await events.countRegistered(client, eventId);
        const isFull = event.max_volunteers != null && registered >= event.max_volunteers;
        const attendance = await repository.signUp(client, eventId, userId, isFull ? 'waitlisted' : 'registered');
        await timeline.log(client, eventId, userId, isFull ? ACTIONS.waitlisted : ACTIONS.registered);
        return attendance;
    });

const withdraw = (eventId, userId) =>
    withTransaction(async (client) => {
        const event = await lockEvent(client, eventId);
        if (event.status !== 'published') throw badRequest('Withdrawal is not allowed for this event.');

        const attendance = await repository.lockForVolunteer(client, eventId, userId);
        if (!attendance) throw badRequest('You are not registered for this event.');
        if (attendance.status === 'withdrawn') throw badRequest('You have already withdrawn from this event.');
        if (!['registered', 'waitlisted'].includes(attendance.status)) throw badRequest('Attendance has already been marked.');
        const nowMs = event.db_now.getTime();
        if (attendance.status === 'registered' && nowMs >= event.starts_at.getTime() - WITHDRAW_CUTOFF) {
            throw badRequest('Cannot withdraw within 30 minutes of the event start time.');
        }
        if (attendance.status === 'waitlisted' && nowMs >= event.starts_at.getTime()) {
            throw badRequest('Cannot withdraw after the event has started.');
        }

        await repository.update(client, attendance.attendance_id, { status: 'withdrawn' });
        await timeline.log(client, eventId, userId, ACTIONS.withdrew);
        await promoteWaitlist(client, eventId, event);
    });

const checkIn = (token, userId) => {
    const eventId = verifyQrToken(token, 'checkin');
    return withTransaction(async (client) => {
        const event = await lockEvent(client, eventId);
        const now = event.db_now;
        if (event.status !== 'published') throw badRequest('Check-in is unavailable for this event status.');
        if (now.getTime() < event.starts_at.getTime() - CHECKIN_OPENS_BEFORE) {
            throw badRequest('Check-in opens 30 minutes before the event.');
        }
        if (now > event.ends_at) throw badRequest('Event has already ended.');

        const attendance = await repository.lockForVolunteer(client, eventId, userId);
        if (!attendance) throw badRequest('You are not registered for this event.');
        if (attendance.status === 'present') throw badRequest('Already checked in.');
        if (attendance.status !== 'registered') throw badRequest(`Cannot check in. Current status is '${attendance.status}'.`);

        const updated = await repository.update(client, attendance.attendance_id, { status: 'present', check_in_time: now });
        await timeline.log(client, eventId, userId, ACTIONS.checkedIn);
        return updated;
    });
};

const checkOut = (token, userId) => {
    const eventId = verifyQrToken(token, 'checkout');
    return withTransaction(async (client) => {
        const event = await lockEvent(client, eventId);
        const now = event.db_now;
        if (event.status !== 'published') throw badRequest('Checkout is unavailable for this event.');
        assertCheckoutWindow(event, now);

        const attendance = await repository.lockForVolunteer(client, eventId, userId);
        if (!attendance) throw badRequest('You are not registered for this event.');
        if (attendance.status !== 'present') throw badRequest('You must check in before checking out.');
        if (attendance.check_out_time) throw badRequest('You have already checked out.');

        const updated = await repository.update(client, attendance.attendance_id, { check_out_time: now });
        await timeline.log(client, eventId, userId, ACTIONS.checkedOut);
        return updated;
    });
};

/**
 * Times to fill in when an admin marks somebody present without giving times or
 * hours: the full schedule once the event is over, otherwise "checked in now".
 */
function defaultTimes(event, current, changes, now = new Date()) {
    const isPresent = (changes.status ?? current.status) === 'present';
    const adminDecides = ['check_in_time', 'check_out_time', 'hours_logged'].some((key) => changes[key] !== undefined);
    if (!isPresent || adminDecides || changes.status !== 'present' || Number(current.hours_logged) > 0) return {};

    if (now <= event.ends_at) return current.check_in_time ? {} : { check_in_time: now };
    const checkIn = current.check_in_time || event.starts_at;
    if (current.check_out_time) return { check_in_time: checkIn };
    return { check_in_time: checkIn, check_out_time: new Date(Math.max(checkIn, event.ends_at)) };
}

/** What an admin may change depends on the state of the event. `registered` is only needed for a move to "registered". */
function assertManualChange(event, current, changes, registered = 0) {
    const now = event.db_now;
    const target = changes.status ?? current.status;
    if (target !== current.status) {
        if (['registered', 'waitlisted'].includes(target) && event.status !== 'published') {
            throw badRequest('This event is closed. Attendance can only be present, absent or withdrawn.');
        }
        if (target === 'present' && event.status !== 'published' && !event.completed_at) {
            throw badRequest('Nobody can be marked present at an event that did not take place.');
        }
        const needsAPlace = target === 'registered' && !TAKES_A_PLACE.includes(current.status);
        if (needsAPlace && event.max_volunteers != null && registered >= event.max_volunteers) {
            throw badRequest('This event is full. Raise the maximum number of volunteers first.');
        }
    }
    if (target !== 'present') {
        if (changes.check_in_time != null || changes.check_out_time != null || changes.hours_logged > 0) {
            throw badRequest('Attendance times and hours can only be set when status is present.');
        }
        return;
    }
    if (now.getTime() < event.starts_at.getTime() - CHECKIN_OPENS_BEFORE) {
        throw badRequest('Volunteers can be marked present from 30 minutes before the event starts.');
    }
    for (const time of [changes.check_in_time, changes.check_out_time].filter(Boolean)) {
        if (time > now) throw badRequest('Attendance times cannot be in the future.');
        if (time < event.starts_at.getTime() - TIMES_AROUND_EVENT || time > event.ends_at.getTime() + TIMES_AROUND_EVENT) {
            throw badRequest('Attendance times must be within 12 hours of the event.');
        }
    }
}

/** `find` locates the attendance row: by registration ID or by volunteer ID. */
const updateManually = (eventId, find, input, adminId) =>
    withTransaction(async (client) => {
        const event = await lockEvent(client, eventId);
        const current = await find(client);
        if (!current) throw notFound('No attendance record found for this volunteer at this event.');

        const { hours_logged: hours, status, ...rest } = input;
        const targetStatus = status ?? current.status;
        assertManualChange(event, current, input, targetStatus === 'registered' ? await events.countRegistered(client, eventId) : 0);

        const leavingPresent = current.status === 'present' && targetStatus !== 'present';
        const clearsATime = ['check_in_time', 'check_out_time'].some((key) => rest[key] === null && current[key] !== null);
        const resolvedHours = hours ?? (clearsATime || leavingPresent ? 0 : undefined);
        const clearedTimes = leavingPresent ? { check_in_time: null, check_out_time: null } : {};
        const changes = { ...rest, ...clearedTimes, status, hours_logged: resolvedHours };
        const payload = { ...changes, ...defaultTimes(event, current, changes, event.db_now), marked_by: adminId };

        // Save in a single UPDATE; when explicit hours are supplied, tell the trigger not to overwrite them
        // so downstream certificate and badge triggers fire once with the final hours value.
        // The setting ends with the transaction, so nothing has to be undone when the update fails.
        if (resolvedHours !== undefined) await repository.setManualHours(client, true);
        const updated = await repository.update(client, current.attendance_id, payload);
        if (resolvedHours !== undefined) await repository.setManualHours(client, false);

        await timeline.log(client, eventId, adminId, `Admin manually updated attendance for volunteer ${current.volunteer_id}`);
        const freedAPlace = TAKES_A_PLACE.includes(current.status) && !TAKES_A_PLACE.includes(updated.status);
        if (freedAPlace) await promoteWaitlist(client, eventId, event);
        return updated;
    });

const updateByRegistration = (eventId, attendanceId, changes, adminId) =>
    updateManually(eventId, (client) => repository.lockById(client, eventId, attendanceId), changes, adminId);

const updateByVolunteer = (eventId, { volunteer_id: volunteerId, ...changes }, adminId) =>
    updateManually(eventId, (client) => repository.lockForVolunteer(client, eventId, volunteerId), changes, adminId);

module.exports = { register, withdraw, checkIn, checkOut, updateByRegistration, updateByVolunteer, defaultTimes };
