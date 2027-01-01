const {
    EVENT_START, EVENT_END, REGISTERED_COUNT, REGISTRATION_OPEN, DYNAMIC_STATUS, HAS_ENDED, likePattern, Params, setClause,
} = require('../../common/sql');

const ADMIN_EVENT_FIELDS = `
    e.event_id, e.created_by, e.title, e.description, e.category, e.status, e.event_date, e.start_time, e.end_time,
    e.registration_deadline, e.volunteers_needed, e.min_volunteers, e.max_volunteers, e.location_name,
    e.location_address, e.google_maps_link, e.contact_person_name, e.contact_person_phone, e.completed_at,
    e.created_at, e.updated_at`;

const STATIC_STATUSES = new Set(['draft', 'completed', 'cancelled', 'archived']);

const SORT_COLUMNS = {
    created: (dir) => `e.created_at ${dir}`,
    date: (dir) => `e.event_date ${dir}, e.start_time ${dir}`,
    volunteers: (dir) => `volunteers_registered ${dir}`,
    status: (dir) => `dynamic_status ${dir}`,
};

/** Columns of an event card on the public site. */
const PUBLIC_CARD = `
    e.event_id, e.title, e.category, e.status, e.event_date, e.start_time, e.end_time, e.location_name,
    e.volunteers_needed, e.max_volunteers, e.registration_deadline,
    ${REGISTRATION_OPEN} AS registration_open,
    ${REGISTERED_COUNT} AS current_registered,
    ${DYNAMIC_STATUS} AS time_phase`;

const PUBLIC_DETAILS = `${PUBLIC_CARD}, e.description, e.location_address, e.google_maps_link, e.contact_person_name`;

/** Reads and locks an event together with its start and end as exact instants and DB time. */
const lock = async (db, eventId) =>
    (
        await db.query(
            `SELECT e.*, ${EVENT_START} AS starts_at, ${EVENT_END} AS ends_at, CURRENT_TIMESTAMP AS db_now
             FROM events e WHERE e.event_id = $1 AND e.is_deleted = FALSE FOR UPDATE`,
            [eventId]
        )
    ).rows[0];

/** Lock-free read for frequent QR refreshes. */
const findForQr = async (db, eventId) =>
    (
        await db.query(
            `SELECT e.event_id, e.status, ${EVENT_START} AS starts_at, ${EVENT_END} AS ends_at, CURRENT_TIMESTAMP AS db_now
             FROM events e WHERE e.event_id = $1 AND e.is_deleted = FALSE`,
            [eventId]
        )
    ).rows[0];

async function insert(db, fields, adminId) {
    const entries = Object.entries({ ...fields, created_by: adminId }).filter(([, v]) => v !== undefined);
    const { rows } = await db.query(
        `INSERT INTO events (${entries.map(([c]) => c).join(', ')}) VALUES (${entries.map((_, i) => `$${i + 1}`).join(', ')})
         RETURNING ${ADMIN_EVENT_FIELDS.replace(/\be\./g, '')}`,
        entries.map(([, v]) => v)
    );
    return rows[0];
}

async function update(db, eventId, fields) {
    const params = new Params();
    const set = setClause(fields, params);
    return (
        await db.query(
            `UPDATE events SET ${set} WHERE event_id = ${params.add(eventId)}
             RETURNING ${ADMIN_EVENT_FIELDS.replace(/\be\./g, '')}`,
            params.values
        )
    ).rows[0];
}

const countRegistered = async (db, eventId) =>
    (await db.query(`SELECT ${REGISTERED_COUNT} AS total FROM events e WHERE e.event_id = $1`, [eventId])).rows[0].total;

function buildAdminWhere({ search, location, category, status }, params) {
    const where = ['e.is_deleted = FALSE'];
    if (search) where.push(`e.title ILIKE ${params.add(likePattern(search))}`);
    if (location) {
        const term = params.add(likePattern(location));
        where.push(`(e.location_name ILIKE ${term} OR e.location_address ILIKE ${term})`);
    }
    if (category) where.push(`e.category = ${params.add(category)}`);
    if (status === 'published' || STATIC_STATUSES.has(status)) where.push(`e.status = ${params.add(status)}`);
    else if (status) where.push(`${DYNAMIC_STATUS} = ${params.add(status)}`);
    return where.join(' AND ');
}

async function listForAdmin(db, filters) {
    const params = new Params();
    const whereSql = buildAdminWhere(filters, params);
    const { rows } = await db.query(
        `SELECT ${ADMIN_EVENT_FIELDS}, ${REGISTRATION_OPEN} AS registration_open, ${REGISTERED_COUNT} AS volunteers_registered,
                ${DYNAMIC_STATUS} AS dynamic_status, ${HAS_ENDED} AS has_ended,
                COUNT(*) OVER()::integer AS full_count
         FROM events e
         WHERE ${whereSql}
         ORDER BY ${SORT_COLUMNS[filters.sortBy](filters.sortOrder)}, e.event_id
         LIMIT ${params.add(filters.limit)} OFFSET ${params.add(filters.offset)}`,
        params.values
    );
    return rows;
}

async function countForAdmin(db, filters) {
    const params = new Params();
    const whereSql = buildAdminWhere(filters, params);
    return (await db.query(`SELECT COUNT(*)::integer AS total FROM events e WHERE ${whereSql}`, params.values)).rows[0].total;
}

const findForAdmin = async (db, eventId) =>
    (
        await db.query(
            `SELECT ${ADMIN_EVENT_FIELDS}, ${REGISTRATION_OPEN} AS registration_open, ${DYNAMIC_STATUS} AS dynamic_status, ${HAS_ENDED} AS has_ended,
                    u.first_name AS creator_first, u.last_name AS creator_last
             FROM events e LEFT JOIN users u ON u.user_id = e.created_by
             WHERE e.event_id = $1 AND e.is_deleted = FALSE`,
            [eventId]
        )
    ).rows[0];

/** Visible events together with this volunteer's own registration (capped for safety). */
const listForVolunteer = async (db, userId) =>
    (
        await db.query(
            `SELECT e.event_id, e.title, e.description, e.category, e.event_date, e.start_time, e.end_time,
                    e.location_name, e.location_address, e.google_maps_link, e.contact_person_name, e.contact_person_phone,
                    e.volunteers_needed, e.max_volunteers, e.registration_deadline, e.status,
                    ${DYNAMIC_STATUS} AS dynamic_status, ${HAS_ENDED} AS has_ended,
                    ${REGISTRATION_OPEN} AS registration_open,
                    (e.max_volunteers IS NOT NULL AND reg.total >= e.max_volunteers) AS is_full,
                    (e.status = 'published' AND (
                        (mine.status = 'registered' AND CURRENT_TIMESTAMP < ${EVENT_START} - INTERVAL '30 minutes')
                        OR (mine.status = 'waitlisted' AND CURRENT_TIMESTAMP < ${EVENT_START})
                    )) IS TRUE AS can_withdraw,
                    reg.total AS current_registrations,
                    mine.attendance_id, mine.status AS user_registration_status, mine.check_in_time, mine.check_out_time, mine.hours_logged
             FROM events e
             LEFT JOIN attendance mine ON mine.event_id = e.event_id AND mine.volunteer_id = $1
             LEFT JOIN LATERAL (
                 SELECT COUNT(*)::integer AS total FROM attendance a
                 WHERE a.event_id = e.event_id AND a.status IN ('registered', 'present')
             ) reg ON TRUE
             WHERE e.is_deleted = FALSE AND (
                 e.status IN ('published', 'completed', 'cancelled')
                 OR (e.status = 'archived' AND mine.status = 'present')
             )
             ORDER BY (CASE WHEN e.status = 'published' AND CURRENT_TIMESTAMP < ${EVENT_END} THEN 0 ELSE 1 END),
                      CASE WHEN e.status = 'published' AND CURRENT_TIMESTAMP < ${EVENT_END} THEN e.event_date END ASC,
                      e.event_date DESC, e.start_time ASC, e.event_id
             LIMIT 200`,
            [userId]
        )
    ).rows;

const findLatestPublic = async (db) =>
    (
        await db.query(
            `SELECT ${PUBLIC_DETAILS} FROM events e
             WHERE e.is_deleted = FALSE AND e.status = 'published' AND CURRENT_TIMESTAMP < ${EVENT_END}
             ORDER BY e.event_date, e.start_time, e.event_id LIMIT 1`
        )
    ).rows[0];

const publicFilter = (period) =>
    period === 'past'
        ? `(e.completed_at IS NOT NULL AND e.status IN ('completed', 'archived'))`
        : `(e.status = 'published' AND CURRENT_TIMESTAMP < ${EVENT_END})`;

const listPublic = async (db, { period, limit, offset }) => {
    const dir = period === 'past' ? 'DESC' : 'ASC';
    const { rows } = await db.query(
        `SELECT ${PUBLIC_CARD}, COUNT(*) OVER()::integer AS full_count FROM events e
         WHERE e.is_deleted = FALSE AND ${publicFilter(period)}
         ORDER BY e.event_date ${dir}, e.start_time ${dir}, e.event_id LIMIT $1 OFFSET $2`,
        [limit, offset]
    );
    return rows;
};

const countPublic = async (db, { period }) =>
    (await db.query(`SELECT COUNT(*)::integer AS total FROM events e WHERE e.is_deleted = FALSE AND ${publicFilter(period)}`)).rows[0].total;

const findPublic = async (db, eventId) =>
    (
        await db.query(
            `SELECT ${PUBLIC_DETAILS} FROM events e
             WHERE e.event_id = $1 AND e.is_deleted = FALSE
               AND (e.status = 'published' OR (e.completed_at IS NOT NULL AND e.status IN ('completed', 'archived')))`,
            [eventId]
        )
    ).rows[0];

module.exports = {
    lock, findForQr, insert, update, countRegistered, listForAdmin, countForAdmin, findForAdmin,
    listForVolunteer, findLatestPublic, listPublic, countPublic, findPublic,
};
