const { Params, setClause } = require('../../common/sql');

const TASK_FIELDS = `
    t.task_id, t.event_id, t.created_by, t.assigned_to, t.title, t.description, t.deadline, t.status,
    t.is_public, t.volunteer_remarks, t.admin_remarks, t.hours_awarded, t.created_at, t.updated_at`;
const RETURN_FIELDS = TASK_FIELDS.replace(/\bt\./g, '');

const TASK_VIEW = `
    SELECT ${TASK_FIELDS}, e.title AS event_title,
           c.first_name AS creator_first, c.last_name AS creator_last, COALESCE(c.is_active, FALSE) AS creator_is_active,
           a.first_name AS assignee_first, a.last_name AS assignee_last`;
const TASK_JOINS = `
    FROM tasks t
    LEFT JOIN events e ON e.event_id = t.event_id
    LEFT JOIN users c ON c.user_id = t.created_by
    LEFT JOIN users a ON a.user_id = t.assigned_to`;

const lock = async (db, taskId) =>
    (
        await db.query(
            `SELECT ${TASK_FIELDS}, COALESCE((SELECT c.is_active FROM users c WHERE c.user_id = t.created_by), FALSE) AS creator_is_active
             FROM tasks t WHERE t.task_id = $1 AND t.is_deleted = FALSE FOR UPDATE OF t`,
            [taskId]
        )
    ).rows[0];

async function insert(db, fields) {
    const entries = Object.entries(fields).filter(([, v]) => v !== undefined && v !== null);
    const { rows } = await db.query(
        `INSERT INTO tasks (${entries.map(([c]) => c).join(', ')}) VALUES (${entries.map((_, i) => `$${i + 1}`).join(', ')})
         RETURNING ${RETURN_FIELDS}`,
        entries.map(([, v]) => v)
    );
    return rows[0];
}

async function update(db, taskId, fields) {
    const params = new Params();
    const set = setClause(fields, params);
    return (await db.query(`UPDATE tasks SET ${set} WHERE task_id = ${params.add(taskId)} RETURNING ${RETURN_FIELDS}`, params.values)).rows[0];
}

const isActiveUser = async (db, userId) =>
    (await db.query('SELECT 1 FROM users WHERE user_id = $1 AND is_active = TRUE', [userId])).rowCount > 0;

const isActiveEvent = async (db, eventId) =>
    (await db.query('SELECT 1 FROM events WHERE event_id = $1 AND is_deleted = FALSE', [eventId])).rowCount > 0;

const listActiveAdmins = async (db) =>
    (await db.query(`SELECT user_id, first_name, last_name, role FROM users WHERE role = 'admin' AND is_active = TRUE ORDER BY first_name, last_name, user_id`)).rows;

const log = (db, taskId, userId, action) =>
    db.query('INSERT INTO task_timeline (task_id, user_id, action) VALUES ($1, $2, $3)', [taskId, userId, action]);

function buildWhere({ event_id, status, assigned_to }, params) {
    const where = ['t.is_deleted = FALSE'];
    if (event_id) where.push(`t.event_id = ${params.add(event_id)}`);
    if (status) where.push(`t.status = ${params.add(status)}`);
    if (assigned_to) where.push(`t.assigned_to = ${params.add(assigned_to)}`);
    return where.join(' AND ');
}

async function list(db, filters) {
    const params = new Params();
    const whereSql = buildWhere(filters, params);
    const { rows } = await db.query(
        `${TASK_VIEW}, COUNT(*) OVER()::integer AS full_count ${TASK_JOINS}
         WHERE ${whereSql} ORDER BY t.created_at DESC, t.task_id
         LIMIT ${params.add(filters.limit)} OFFSET ${params.add(filters.offset)}`,
        params.values
    );
    return rows;
}

async function count(db, filters) {
    const params = new Params();
    const whereSql = buildWhere(filters, params);
    return (await db.query(`SELECT COUNT(*)::integer AS total FROM tasks t WHERE ${whereSql}`, params.values)).rows[0].total;
}

const listVisibleTo = async (db, userId, { limit, offset }) =>
    (
        await db.query(
            `${TASK_VIEW}, COUNT(*) OVER()::integer AS full_count ${TASK_JOINS}
             WHERE t.is_deleted = FALSE AND (t.assigned_to = $1 OR t.is_public = TRUE)
             ORDER BY (t.assigned_to = $1) DESC, t.created_at DESC, t.task_id LIMIT $2 OFFSET $3`,
            [userId, limit, offset]
        )
    ).rows;

const countVisibleTo = async (db, userId) =>
    (await db.query(`SELECT COUNT(*)::integer AS total FROM tasks t WHERE t.is_deleted = FALSE AND (t.assigned_to = $1 OR t.is_public = TRUE)`, [userId]))
        .rows[0].total;

const findById = async (db, taskId) => (await db.query(`${TASK_VIEW} ${TASK_JOINS} WHERE t.task_id = $1 AND t.is_deleted = FALSE`, [taskId])).rows[0];

const timeline = async (db, taskId) =>
    (
        await db.query(
            `SELECT l.action, l.timestamp, u.first_name, u.last_name
             FROM task_timeline l LEFT JOIN users u ON u.user_id = l.user_id
             WHERE l.task_id = $1 ORDER BY l.timestamp DESC, l.log_id DESC LIMIT 200`,
            [taskId]
        )
    ).rows;

module.exports = {
    lock, insert, update, isActiveUser, isActiveEvent, listActiveAdmins, log, list, count, listVisibleTo, countVisibleTo, findById, timeline,
};
