/**
 * Numbers for the statistics page of organisers. "Volunteers" are active accounts with the role volunteer.
 * What counts as hours is defined once, in the view credited_activities.
 */
const { NOW_IST, EVENT_END, COUNTS_IN_STATISTICS } = require('../../common/sql');

const MONTH_START = (column) => `date_trunc('month', ${column} AT TIME ZONE 'Asia/Kolkata')`;

/** One row per volunteer with their hours. Every query about people starts from here. */
const PEOPLE = `people AS (
    SELECT u.*, s.total_hours_logged::float AS hours, s.total_activities_attended::integer AS activities
    FROM users u JOIN volunteer_totals s ON s.user_id = u.user_id
    WHERE u.is_active = TRUE
)`;

/** Columns that every group of volunteers has. */
const GROUP_NUMBERS = `
    COUNT(*)::integer AS volunteers,
    COUNT(*) FILTER (WHERE activities > 0)::integer AS active_volunteers,
    COALESCE(SUM(hours), 0)::float AS hours`;

const people = async (db) =>
    (
        await db.query(`
            WITH ${PEOPLE}
            SELECT ${GROUP_NUMBERS},
                   COUNT(*) FILTER (WHERE activities > 1)::integer AS returning_volunteers,
                   COUNT(*) FILTER (WHERE hours >= 60)::integer AS reached_60_hours,
                   COUNT(*) FILTER (WHERE ${MONTH_START('created_at')} = date_trunc('month', ${NOW_IST}))::integer AS new_this_month,
                   COUNT(*) FILTER (WHERE email_verified_at IS NULL)::integer AS unconfirmed_email,
                   COALESCE(SUM(activities), 0)::integer AS activities,
                   COALESCE(percentile_cont(0.5) WITHIN GROUP (ORDER BY hours) FILTER (WHERE activities > 0), 0)::float AS median_hours,
                   (SELECT COUNT(*)::integer FROM users WHERE role = 'volunteer' AND is_active = FALSE) AS deactivated,
                   (SELECT COALESCE(SUM(hours), 0)::float FROM credited_activities) AS hours_of_everybody
            FROM people`)
    ).rows[0];

/** People type their gender in different ways, so the usual ones are put together. */
const byGender = async (db) =>
    (
        await db.query(`
            WITH ${PEOPLE}, named AS (
                SELECT *, CASE
                    WHEN LOWER(TRIM(gender)) IN ('female', 'f', 'woman', 'girl') THEN 'Female'
                    WHEN LOWER(TRIM(gender)) IN ('male', 'm', 'man', 'boy') THEN 'Male'
                    WHEN COALESCE(TRIM(gender), '') = '' THEN 'Not given'
                    ELSE 'Other' END AS name
                FROM people
            )
            SELECT g.name,
                   COUNT(n.user_id)::integer AS volunteers,
                   COUNT(n.user_id) FILTER (WHERE n.activities > 0)::integer AS active_volunteers,
                   COALESCE(SUM(n.hours), 0)::float AS hours
            FROM (VALUES (1, 'Female'), (2, 'Male'), (3, 'Other'), (4, 'Not given')) AS g (position, name)
            LEFT JOIN named n ON n.name = g.name
            GROUP BY g.position, g.name ORDER BY g.position`)
    ).rows;

const byAge = async (db) =>
    (
        await db.query(`
            WITH ${PEOPLE}, aged AS (
                SELECT *, date_part('year', age((${NOW_IST})::date, date_of_birth)) AS years FROM people
            )
            SELECT g.name,
                   COUNT(a.user_id)::integer AS volunteers,
                   COUNT(a.user_id) FILTER (WHERE a.activities > 0)::integer AS active_volunteers,
                   COALESCE(SUM(a.hours), 0)::float AS hours
            FROM (VALUES (1, 'Under 18', 0, 17), (2, '18 to 20', 18, 20), (3, '21 to 25', 21, 25), (4, '26 to 35', 26, 35),
                         (5, '36 to 50', 36, 50), (6, 'Over 50', 51, 200), (7, 'Not given', NULL, NULL)) AS g (position, name, youngest, oldest)
            LEFT JOIN aged a ON a.years BETWEEN g.youngest AND g.oldest OR (a.years IS NULL AND g.youngest IS NULL)
            GROUP BY g.position, g.name ORDER BY g.position`)
    ).rows;

/** The largest groups by a text that people typed. Spelling in capitals or small letters makes no difference. */
const byText = async (db, column) =>
    (
        await db.query(`
            WITH ${PEOPLE}
            SELECT mode() WITHIN GROUP (ORDER BY TRIM(${column}::text)) AS name, ${GROUP_NUMBERS}
            FROM people WHERE COALESCE(TRIM(${column}::text), '') <> ''
            GROUP BY LOWER(TRIM(${column}::text)) ORDER BY volunteers DESC, hours DESC, LOWER(TRIM(${column}::text)) LIMIT 10`)
    ).rows;
const byCollege = (db) => byText(db, 'college_name');
const byCity = (db) => byText(db, 'city');
const byBloodGroup = (db) => byText(db, 'blood_group');

const interests = async (db) =>
    (
        await db.query(`
            WITH ${PEOPLE}
            SELECT mode() WITHIN GROUP (ORDER BY TRIM(i.name)) AS name, COUNT(DISTINCT user_id)::integer AS volunteers
            FROM people, unnest(interested_activities) AS i (name) WHERE TRIM(i.name) <> ''
            GROUP BY LOWER(TRIM(i.name)) ORDER BY volunteers DESC, LOWER(TRIM(i.name)) LIMIT 10`)
    ).rows;

/** The last twelve months, this one included. Hours count in the month of the outing, or when the task was accepted. */
const months = async (db) =>
    (
        await db.query(`
            WITH m AS (
                SELECT generate_series(date_trunc('month', ${NOW_IST}) - INTERVAL '11 months', date_trunc('month', ${NOW_IST}), INTERVAL '1 month') AS month
            ),
            credited AS (
                SELECT a.volunteer_id AS user_id, date_trunc('month', e.event_date::timestamp) AS month, a.hours_logged AS hours
                FROM attendance a JOIN events e ON e.event_id = a.event_id
                WHERE a.status = 'present' AND a.hours_logged > 0 AND ${COUNTS_IN_STATISTICS}
                UNION ALL
                SELECT t.assigned_to, ${MONTH_START(`COALESCE((
                    SELECT MAX(l.timestamp) FROM task_timeline l WHERE l.task_id = t.task_id AND l.action LIKE 'Task verified and completed%'
                ), t.updated_at)`)}, COALESCE(t.hours_awarded, 0)
                FROM tasks t WHERE t.status = 'completed' AND t.is_deleted = FALSE
            )
            SELECT to_char(m.month, 'YYYY-MM') AS month,
                   (SELECT COUNT(*)::integer FROM users u WHERE u.role = 'volunteer' AND ${MONTH_START('u.created_at')} = m.month) AS new_volunteers,
                   (SELECT COUNT(*)::integer FROM events e WHERE e.completed_at IS NOT NULL AND date_trunc('month', e.event_date::timestamp) = m.month) AS outings,
                   COUNT(DISTINCT c.user_id)::integer AS active_volunteers,
                   COALESCE(SUM(c.hours), 0)::float AS hours
            FROM m LEFT JOIN credited c ON c.month = m.month
            GROUP BY m.month ORDER BY m.month`)
    ).rows;

/** Places and attendance are about outings that were closed. */
const outings = async (db) =>
    (
        await db.query(`
            WITH ev AS (SELECT * FROM events e WHERE ${COUNTS_IN_STATISTICS}),
            closed AS (
                SELECT e.event_id, e.volunteers_needed,
                       COUNT(*) FILTER (WHERE a.status = 'present')::integer AS present,
                       COUNT(*) FILTER (WHERE a.status = 'absent')::integer AS absent,
                       COUNT(*) FILTER (WHERE a.status = 'withdrawn')::integer AS withdrawn
                FROM ev e LEFT JOIN attendance a ON a.event_id = e.event_id
                WHERE e.completed_at IS NOT NULL GROUP BY e.event_id, e.volunteers_needed
            )
            SELECT
                (SELECT COUNT(*)::integer FROM ev e WHERE e.completed_at IS NOT NULL) AS completed,
                (SELECT COUNT(*)::integer FROM ev e WHERE e.status = 'published' AND CURRENT_TIMESTAMP < ${EVENT_END}) AS upcoming,
                (SELECT COUNT(*)::integer FROM ev e WHERE e.status = 'published' AND CURRENT_TIMESTAMP >= ${EVENT_END}) AS to_close,
                (SELECT COUNT(*)::integer FROM ev e WHERE e.status = 'draft') AS drafts,
                (SELECT COUNT(*)::integer FROM ev e WHERE e.status = 'cancelled') AS cancelled,
                COALESCE(SUM(present), 0)::integer AS present,
                COALESCE(SUM(absent), 0)::integer AS absent,
                COALESCE(SUM(withdrawn), 0)::integer AS withdrawn,
                COALESCE(AVG(present), 0)::float AS average_people,
                COALESCE(SUM(volunteers_needed), 0)::integer AS people_needed
            FROM closed`)
    ).rows[0];

const tasks = async (db) =>
    (
        await db.query(`
            SELECT COUNT(*)::integer AS total,
                   COUNT(*) FILTER (WHERE status IN ('assigned', 'in_progress'))::integer AS open,
                   COUNT(*) FILTER (WHERE status = 'pending_verification')::integer AS to_check,
                   COUNT(*) FILTER (WHERE status = 'completed')::integer AS completed,
                   COUNT(*) FILTER (WHERE status = 'cancelled')::integer AS cancelled,
                   COUNT(*) FILTER (WHERE status IN ('assigned', 'in_progress') AND deadline < CURRENT_TIMESTAMP)::integer AS late,
                   COALESCE(SUM(hours_awarded) FILTER (WHERE status = 'completed'), 0)::float AS hours
            FROM tasks WHERE is_deleted = FALSE`)
    ).rows[0];

const certificates = async (db) =>
    (
        await db.query(`
            SELECT COUNT(*)::integer AS total,
                   COUNT(*) FILTER (WHERE type = 'event')::integer AS for_outings,
                   COUNT(*) FILTER (WHERE type = 'task')::integer AS for_tasks,
                   COUNT(*) FILTER (WHERE type = 'master')::integer AS for_60_hours
            FROM certificates WHERE revoked_at IS NULL`)
    ).rows[0];

const badges = async (db) =>
    (
        await db.query(`
            SELECT b.name, COUNT(u.user_id)::integer AS volunteers
            FROM badges b
            LEFT JOIN user_badges ub ON ub.badge_id = b.badge_id
            LEFT JOIN users u ON u.user_id = ub.user_id AND u.is_active = TRUE AND u.role = 'volunteer'
            GROUP BY b.badge_id ORDER BY volunteers DESC, b.name`)
    ).rows;

const topOutings = async (db) =>
    (
        await db.query(`
            SELECT e.event_id, e.title, e.event_date, COUNT(*)::integer AS volunteers, SUM(a.hours_logged)::float AS hours
            FROM events e JOIN attendance a ON a.event_id = e.event_id AND a.status = 'present' AND a.hours_logged > 0
            WHERE ${COUNTS_IN_STATISTICS}
            GROUP BY e.event_id ORDER BY hours DESC, e.event_date DESC, e.event_id LIMIT 5`)
    ).rows;

module.exports = {
    people, byGender, byAge, byCollege, byCity, byBloodGroup, interests, months, outings, tasks, certificates, badges, topOutings,
};
