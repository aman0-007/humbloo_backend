const { NOW_IST, REGISTERED_COUNT, EVENT_END } = require('../../common/sql');

const EVENT_HOURS_SQL = `SELECT COALESCE(SUM(a.hours_logged), 0) FROM attendance a JOIN events e ON e.event_id = a.event_id WHERE a.status = 'present' AND e.is_deleted = FALSE`;
const TASK_HOURS_SQL = `SELECT COALESCE(SUM(hours_awarded), 0) FROM tasks WHERE status = 'completed' AND is_deleted = FALSE`;

const impactSummary = async (db) =>
    (
        await db.query(`
            WITH ev AS (
                SELECT
                    COUNT(*)::integer AS events_created,
                    COUNT(*) FILTER (WHERE completed_at IS NOT NULL)::integer AS events_completed,
                    COUNT(*) FILTER (WHERE status = 'published')::integer AS events_active
                FROM events WHERE is_deleted = FALSE
            ),
            tk AS (
                SELECT
                    COUNT(*)::integer AS tasks_created,
                    COUNT(*) FILTER (WHERE status = 'completed')::integer AS tasks_completed,
                    COALESCE(SUM(hours_awarded) FILTER (WHERE status = 'completed'), 0)::float AS task_hours
                FROM tasks WHERE is_deleted = FALSE
            ),
            att AS (
                SELECT
                    COALESCE(SUM(a.hours_logged) FILTER (WHERE a.status = 'present'), 0)::float AS event_hours,
                    COUNT(*) FILTER (WHERE a.status = 'present')::integer AS attendances,
                    COUNT(*) FILTER (WHERE a.status IN ('registered', 'present'))::integer AS registrations
                FROM attendance a
                JOIN events e ON e.event_id = a.event_id AND e.is_deleted = FALSE
            ),
            cert AS (
                SELECT
                    COUNT(*)::integer AS certificates,
                    COUNT(*) FILTER (WHERE type = 'master')::integer AS master_certificates,
                    COUNT(*) FILTER (WHERE type = 'event')::integer AS event_certificates,
                    COUNT(*) FILTER (WHERE type = 'task')::integer AS task_certificates
                FROM certificates WHERE revoked_at IS NULL
            ),
            vol AS (
                SELECT
                    COUNT(*)::integer AS total_volunteers,
                    COUNT(*) FILTER (WHERE
                        EXISTS (
                            SELECT 1 FROM attendance a
                            JOIN events e ON e.event_id = a.event_id AND e.is_deleted = FALSE
                            WHERE a.volunteer_id = u.user_id AND a.status = 'present'
                        )
                        OR EXISTS (
                            SELECT 1 FROM tasks t
                            WHERE t.assigned_to = u.user_id AND t.status = 'completed' AND t.is_deleted = FALSE
                        )
                    )::integer AS active_volunteers
                FROM users u WHERE u.role = 'volunteer' AND u.is_active = TRUE
            )
            SELECT
                att.event_hours, tk.task_hours,
                vol.total_volunteers, vol.active_volunteers,
                ev.events_created, ev.events_completed, ev.events_active,
                tk.tasks_created, tk.tasks_completed,
                att.attendances, att.registrations,
                cert.certificates, cert.master_certificates, cert.event_certificates, cert.task_certificates,
                (SELECT COUNT(*)::integer FROM user_badges ub JOIN users u ON u.user_id = ub.user_id WHERE u.is_active = TRUE) AS badges
            FROM ev, tk, att, cert, vol`)
    ).rows[0];

const impactByCategory = async (db) =>
    (
        await db.query(`
            SELECT e.category, COUNT(DISTINCT e.event_id)::integer AS events_count,
                   COALESCE(SUM(a.hours_logged), 0)::float AS hours_logged,
                   COUNT(a.attendance_id)::integer AS volunteer_participations
            FROM events e LEFT JOIN attendance a ON a.event_id = e.event_id AND a.status = 'present'
            WHERE e.is_deleted = FALSE AND (e.status = 'published' OR e.completed_at IS NOT NULL OR a.attendance_id IS NOT NULL)
            GROUP BY e.category ORDER BY hours_logged DESC, events_count DESC, e.category`)
    ).rows;

const rankDistribution = async (db) =>
    (
        await db.query(`
            SELECT r.name AS rank_name, r.min_hours::float AS min_hours, r.color_hex, r.icon_name,
                   COUNT(u.user_id)::integer AS volunteer_count
            FROM ranks r
            LEFT JOIN volunteer_totals s ON s.current_rank = r.name
            LEFT JOIN users u ON u.user_id = s.user_id AND u.is_active = TRUE
            GROUP BY r.rank_id ORDER BY r.min_hours`)
    ).rows;

const adminOverview = async (db) =>
    (
        await db.query(`
            WITH ev AS (
                SELECT
                    COUNT(*) FILTER (WHERE completed_at IS NOT NULL)::integer AS total_completed_events,
                    COUNT(*) FILTER (WHERE status = 'published' AND CURRENT_TIMESTAMP < ${EVENT_END})::integer AS upcoming_published_events,
                    COUNT(*) FILTER (WHERE status = 'published' AND CURRENT_TIMESTAMP >= ${EVENT_END})::integer AS events_awaiting_completion,
                    COUNT(*) FILTER (WHERE status = 'draft')::integer AS action_required_drafts
                FROM events e WHERE e.is_deleted = FALSE
            ),
            usr AS (
                SELECT
                    COUNT(*) FILTER (WHERE is_active = TRUE)::integer AS total_active_volunteers,
                    COUNT(*) FILTER (WHERE created_at >= date_trunc('month', ${NOW_IST}) AT TIME ZONE 'Asia/Kolkata')::integer AS new_volunteers_this_month
                FROM users WHERE role = 'volunteer'
            )
            SELECT
                usr.total_active_volunteers,
                usr.new_volunteers_this_month,
                ((${EVENT_HOURS_SQL}) + (${TASK_HOURS_SQL}))::numeric(10,2) AS total_seva_hours,
                ev.total_completed_events,
                ev.upcoming_published_events,
                ev.events_awaiting_completion,
                ev.action_required_drafts
            FROM ev, usr`)
    ).rows[0];

const topVolunteers = async (db) =>
    (
        await db.query(`
            SELECT u.user_id, u.first_name, u.last_name, s.total_hours_logged, s.total_activities_attended
            FROM volunteer_totals s JOIN users u ON u.user_id = s.user_id
            WHERE u.is_active = TRUE AND s.total_hours_logged > 0
            ORDER BY s.total_hours_logged DESC, u.first_name, u.user_id LIMIT 5`)
    ).rows;

const upcomingEvents = async (db) =>
    (
        await db.query(`
            SELECT e.event_id, e.title, e.event_date, e.start_time, e.volunteers_needed, ${REGISTERED_COUNT} AS current_registered_count
            FROM events e
            WHERE e.is_deleted = FALSE AND e.status = 'published' AND CURRENT_TIMESTAMP < ${EVENT_END}
            ORDER BY e.event_date, e.start_time, e.event_id LIMIT 5`)
    ).rows;

const recentActivity = async (db) =>
    (
        await db.query(`
            SELECT t.log_id, t.timestamp, u.first_name AS actor_first_name, u.last_name AS actor_last_name, e.title AS event_title,
                   CASE WHEN t.action LIKE 'Admin manually updated attendance%' THEN 'Attendance updated' ELSE t.action END AS action
            FROM event_timeline t
            LEFT JOIN users u ON u.user_id = t.user_id
            LEFT JOIN events e ON e.event_id = t.event_id
            WHERE t.action NOT LIKE '%QR Generated' AND COALESCE(e.is_deleted, FALSE) = FALSE
            ORDER BY t.timestamp DESC, t.log_id DESC LIMIT 5`)
    ).rows;

module.exports = {
    impactSummary, impactByCategory, rankDistribution, adminOverview, topVolunteers, upcomingEvents, recentActivity,
};
