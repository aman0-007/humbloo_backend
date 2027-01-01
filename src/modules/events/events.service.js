const { pool, withTransaction } = require('../../config/database');
const { badRequest, notFound } = require('../../common/errors');
const { splitCount } = require('../../common/http');
const { istInstant } = require('../../common/time');
const repository = require('./events.repository');
const timeline = require('./timeline.repository');
const rules = require('./events.rules');
const attendance = require('../attendance/attendance.repository');
const { promoteWaitlist } = require('../attendance/waitlist');
const { signQrToken } = require('../auth/tokens');

const { ACTIONS } = timeline;
const QR_REFRESH_MS = 25_000;

const withRegistrationStatus = (event) => {
    const message = rules.registrationStatus(event);
    return { ...event, registration_status_message: message, is_full: message === 'Full' };
};

const create = (fields, adminId) => {
    const event = { ...fields, category: fields.category || 'Other', min_volunteers: fields.min_volunteers ?? 1 };
    rules.assertValidEvent(event);
    return withTransaction(async (client) => {
        const created = await repository.insert(client, event, adminId);
        await timeline.log(client, created.event_id, adminId, ACTIONS.created);
        return created;
    });
};

const update = (eventId, changes, adminId) =>
    withTransaction(async (client) => {
        const current = await repository.lock(client, eventId);
        if (!current) throw notFound('Event not found.');
        if (!['draft', 'published'].includes(current.status)) throw badRequest('Cannot edit completed, cancelled, or archived events.');

        const defined = Object.fromEntries(Object.entries(changes).filter(([, v]) => v !== undefined));
        const merged = { ...current, ...defined };
        const scheduleChanged =
            merged.event_date !== current.event_date || merged.start_time.slice(0, 5) !== current.start_time.slice(0, 5);
        const deadlineChanged = defined.registration_deadline != null
            && defined.registration_deadline.getTime() !== current.registration_deadline?.getTime();
        rules.assertValidEvent(merged, { mustBeInFuture: scheduleChanged, deadlineChanged, now: current.db_now });
        if (scheduleChanged && (await attendance.hasPresent(client, eventId))) {
            throw badRequest('The start cannot be changed any more because volunteers have already checked in.');
        }
        const registered = await repository.countRegistered(client, eventId);
        if (merged.max_volunteers != null && merged.max_volunteers < registered) {
            throw badRequest(`Maximum volunteers cannot be lower than the ${registered} already registered.`);
        }

        const updated = await repository.update(client, eventId, defined);
        await timeline.log(client, eventId, adminId, ACTIONS.updated);
        const freedCapacity =
            merged.max_volunteers !== current.max_volunteers &&
            (merged.max_volunteers == null || (current.max_volunteers != null && merged.max_volunteers > current.max_volunteers));
        if (freedCapacity) {
            await promoteWaitlist(client, eventId, {
                ...updated,
                starts_at: istInstant(updated.event_date, updated.start_time),
                db_now: current.db_now,
            });
        }
        return updated;
    });

/** Shared flow of every status change: lock, check, apply side effects, save, log. */
const transition = ({ from, to, error, action, before }) => (eventId, adminId) =>
    withTransaction(async (client) => {
        const event = await repository.lock(client, eventId);
        if (!event) throw notFound('Event not found.');
        if (!from.includes(event.status)) throw badRequest(error, 'INVALID_EVENT_STATUS');
        const extra = before ? await before(client, event, adminId) : {};
        const updated = await repository.update(client, eventId, { status: to, ...extra });
        await timeline.log(client, eventId, adminId, action);
        return updated;
    });

const publish = transition({
    from: ['draft'], to: 'published', error: 'Only Draft events can be published.', action: ACTIONS.published,
    before: async (_client, event) => {
        if (event.db_now >= event.starts_at) throw badRequest('This event has already started. Change its date before publishing.');
        rules.assertDeadlineAhead(event, event.db_now);
        return { registration_open: true };
    },
});

const complete = transition({
    from: ['published'], to: 'completed', error: 'Only published events can be completed.', action: ACTIONS.completed,
    before: async (client, event) => {
        if (event.db_now < event.ends_at) throw badRequest('The event cannot be completed before its scheduled end time.');
        await attendance.lockAwards(client, event.event_id);
        await attendance.setStatusForEvent(client, event.event_id, ['registered'], 'absent');
        await attendance.setStatusForEvent(client, event.event_id, ['waitlisted'], 'withdrawn');
        await attendance.checkOutRemaining(client, event.event_id, event.ends_at);
        return { registration_open: false };
    },
});

const cancel = transition({
    from: ['draft', 'published'], to: 'cancelled', error: 'Only Draft or Published events can be cancelled.', action: ACTIONS.cancelled,
    before: async (client, event) => {
        await attendance.lockAwards(client, event.event_id);
        await attendance.setStatusForEvent(client, event.event_id, ['registered', 'waitlisted', 'absent'], 'withdrawn');
        await attendance.checkOutRemaining(client, event.event_id, new Date(Math.min(event.db_now.getTime(), event.ends_at.getTime())));
        return { registration_open: false };
    },
});

const archive = transition({
    from: ['completed', 'cancelled'], to: 'archived', error: 'Only completed or cancelled events can be archived.', action: ACTIONS.archived,
});

/** Soft delete: the row stays. Hours, badges and certificates of a completed event stay valid; other events stop counting. */
const remove = (eventId, adminId) =>
    withTransaction(async (client) => {
        const event = await repository.lock(client, eventId);
        if (!event) throw notFound('Event not found or already deleted.');
        await attendance.lockAwards(client, eventId);
        const isOpen = ['draft', 'published'].includes(event.status);
        if (isOpen) {
            await attendance.setStatusForEvent(client, eventId, ['registered', 'waitlisted', 'absent'], 'withdrawn');
            if (event.status === 'published') {
                await attendance.checkOutRemaining(client, eventId, new Date(Math.min(event.db_now.getTime(), event.ends_at.getTime())));
            }
        }
        const updated = await repository.update(client, eventId, {
            is_deleted: true, deleted_at: event.db_now, deleted_by: adminId, status: isOpen ? 'cancelled' : undefined,
            registration_open: isOpen ? false : undefined,
        });
        await timeline.log(client, eventId, adminId, ACTIONS.deleted);
        return updated;
    });

async function createQrToken(eventId, type, adminId) {
    const event = await repository.findForQr(pool, eventId);
    if (!event) throw notFound('Event not found.');
    rules.assertQrWindow(event, type, event.db_now);
    await timeline.logHourly(pool, eventId, adminId, type === 'checkin' ? ACTIONS.checkinQr : ACTIONS.checkoutQr);
    return { type, token: signQrToken(eventId, type), refreshIntervalMs: QR_REFRESH_MS };
}

async function listForAdmin(filters) {
    const raw = await repository.listForAdmin(pool, filters);
    const fallbackTotal = !raw.length && filters.offset > 0 ? await repository.countForAdmin(pool, filters) : 0;
    return splitCount(raw, fallbackTotal);
}

async function getForAdmin(eventId) {
    const event = await repository.findForAdmin(pool, eventId);
    if (!event) throw notFound('Event not found.');
    const [roster, log] = await Promise.all([attendance.roster(pool, eventId), timeline.listForEvent(pool, eventId)]);
    return { ...event, roster, timeline: log };
}

const listForVolunteer = (userId) => repository.listForVolunteer(pool, userId);

async function getLatestPublic() {
    const event = await repository.findLatestPublic(pool);
    return event ? withRegistrationStatus(event) : null;
}

async function listPublic(filters) {
    const raw = await repository.listPublic(pool, filters);
    const fallbackTotal = !raw.length && filters.offset > 0 ? await repository.countPublic(pool, filters) : 0;
    const { rows, total } = splitCount(raw, fallbackTotal);
    return { rows: rows.map(withRegistrationStatus), total };
}

async function getPublic(eventId) {
    const event = await repository.findPublic(pool, eventId);
    if (!event) throw notFound('Event not found or unavailable.');
    return withRegistrationStatus(event);
}

module.exports = {
    create, update, publish, complete, cancel, archive, remove, createQrToken,
    listForAdmin, getForAdmin, listForVolunteer, getLatestPublic, listPublic, getPublic,
};
