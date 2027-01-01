/** Audit log of an event. The action text of public milestones is matched by the community feed. */
const ACTIONS = {
    created: 'Event created as Draft',
    published: 'Event Published',
    updated: 'Event details manually updated by admin',
    completed: 'Event Completed',
    cancelled: 'Event Cancelled',
    archived: 'Event Archived',
    deleted: 'Event soft-deleted by system administrator',
    registered: 'Volunteer registration completed',
    waitlisted: 'Volunteer joined the waitlist',
    promoted: 'Volunteer moved from the waitlist to registered',
    withdrew: 'Volunteer withdrew from event',
    checkedIn: 'Volunteer checked in via QR',
    checkedOut: 'Volunteer checked out via QR',
    checkedInBySound: 'Volunteer checked in by sound',
    checkedOutBySound: 'Volunteer checked out by sound',
    checkinQr: 'Check-in QR Generated',
    checkoutQr: 'Checkout QR Generated',
};

const log = (db, eventId, userId, action) =>
    db.query('INSERT INTO event_timeline (event_id, user_id, action) VALUES ($1, $2, $3)', [eventId, userId, action]);

/** The kiosk refreshes its QR code every 25 seconds; keep one entry per hour instead of one per refresh. */
const logHourly = async (db, eventId, userId, action) => {
    await db.query(
        `WITH guard AS (
             SELECT pg_advisory_xact_lock(hashtextextended($1::text || ':' || $3::text, 0))
         )
         INSERT INTO event_timeline (event_id, user_id, action)
         SELECT $1::uuid, $2::uuid, $3::varchar
         FROM guard
         WHERE NOT EXISTS (
             SELECT 1 FROM event_timeline
             WHERE event_id = $1::uuid AND action = $3::varchar AND timestamp > CURRENT_TIMESTAMP - INTERVAL '1 hour'
         )`,
        [eventId, userId, action]
    );
};

const listForEvent = async (db, eventId) =>
    (
        await db.query(
            `SELECT t.log_id, t.action, t.timestamp, u.user_id, u.first_name, u.last_name
             FROM event_timeline t LEFT JOIN users u ON u.user_id = t.user_id
             WHERE t.event_id = $1 ORDER BY t.timestamp DESC, t.log_id DESC LIMIT 200`,
            [eventId]
        )
    ).rows;

module.exports = { ACTIONS, log, logHourly, listForEvent };
