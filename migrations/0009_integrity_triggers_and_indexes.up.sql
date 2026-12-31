-- =====================================================
-- UP MIGRATION: 009
-- Single-update manual hours flag, soft-deleted event exclusion,
-- master cert issued_at preservation, DELETE/event-delete master sync,
-- single-query badge evaluation, lightweight volunteer_totals view,
-- unique constraints, and missing query indexes.
-- =====================================================

-- 1. Respect transaction-local manual hours override so certificate/badge triggers fire once
--    with the final admin-supplied hours value instead of interim duration hours.
CREATE OR REPLACE FUNCTION calculate_attendance_hours() RETURNS TRIGGER AS $$
DECLARE
    raw_hours NUMERIC;
BEGIN
    IF current_setting('sevalog.manual_hours', true) = 'on' THEN
        RETURN NEW;
    END IF;
    IF NEW.check_in_time IS NOT NULL AND NEW.check_out_time IS NOT NULL THEN
        raw_hours := (EXTRACT(EPOCH FROM (NEW.check_out_time - NEW.check_in_time)) / 3600.0)::NUMERIC;
        NEW.hours_logged := ROUND(raw_hours * 2.0) / 2.0;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 2. Exclude soft-deleted events and preserve original issued_at on active master certificates.
CREATE OR REPLACE FUNCTION sync_master_certificate(p_user_id UUID) RETURNS VOID AS $$
DECLARE
    total_hrs NUMERIC(9,2);
BEGIN
    IF p_user_id IS NULL THEN
        RETURN;
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended('master_certificate:' || p_user_id::TEXT, 0));

    SELECT
        COALESCE((
            SELECT SUM(a.hours_logged)
            FROM attendance a
            JOIN events e ON e.event_id = a.event_id AND e.is_deleted = FALSE
            WHERE a.volunteer_id = p_user_id AND a.status = 'present'
        ), 0) +
        COALESCE((
            SELECT SUM(t.hours_awarded)
            FROM tasks t
            WHERE t.assigned_to = p_user_id AND t.status = 'completed' AND t.is_deleted = FALSE
        ), 0)
    INTO total_hrs;

    IF total_hrs < 60 THEN
        UPDATE certificates SET revoked_at = CURRENT_TIMESTAMP
        WHERE user_id = p_user_id AND type = 'master' AND revoked_at IS NULL;
        RETURN;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM certificates WHERE user_id = p_user_id AND type = 'master') THEN
        INSERT INTO certificates (user_id, type, hours_credited, description)
        VALUES (p_user_id, 'master', total_hrs, certificate_text('master', NULL, NULL, total_hrs));
    ELSE
        UPDATE certificates
        SET hours_credited = total_hrs,
            description = certificate_text('master', NULL, NULL, total_hrs),
            issued_at = CASE WHEN revoked_at IS NOT NULL THEN CURRENT_TIMESTAMP ELSE issued_at END,
            revoked_at = NULL
        WHERE user_id = p_user_id AND type = 'master' AND (hours_credited <> total_hrs OR revoked_at IS NOT NULL);
    END IF;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION attendance_changed_master() RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.status = 'present' THEN
            PERFORM sync_master_certificate(OLD.volunteer_id);
        END IF;
        RETURN OLD;
    END IF;
    IF NEW.status = 'present' OR (TG_OP = 'UPDATE' AND OLD.status = 'present') THEN
        PERFORM sync_master_certificate(NEW.volunteer_id);
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION task_changed_master() RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.status = 'completed' THEN
            PERFORM sync_master_certificate(OLD.assigned_to);
        END IF;
        RETURN OLD;
    END IF;
    IF TG_OP = 'UPDATE' AND OLD.assigned_to IS DISTINCT FROM NEW.assigned_to THEN
        IF OLD.status = 'completed' THEN
            PERFORM sync_master_certificate(OLD.assigned_to);
        END IF;
        IF NEW.status = 'completed' THEN
            PERFORM sync_master_certificate(NEW.assigned_to);
        END IF;
        RETURN NEW;
    END IF;
    IF NEW.status = 'completed' OR (TG_OP = 'UPDATE' AND OLD.status = 'completed') THEN
        PERFORM sync_master_certificate(NEW.assigned_to);
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE FUNCTION event_deleted_master() RETURNS TRIGGER AS $$
DECLARE
    v_user_id UUID;
BEGIN
    IF NEW.is_deleted IS DISTINCT FROM OLD.is_deleted THEN
        FOR v_user_id IN (
            SELECT DISTINCT volunteer_id FROM attendance WHERE event_id = NEW.event_id AND status = 'present'
        ) LOOP
            PERFORM sync_master_certificate(v_user_id);
        END LOOP;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER trigger_attendance_master ON attendance;
CREATE TRIGGER trigger_attendance_master AFTER INSERT OR UPDATE OF status, check_in_time, check_out_time, hours_logged OR DELETE ON attendance
FOR EACH ROW EXECUTE FUNCTION attendance_changed_master();

DROP TRIGGER trigger_task_master ON tasks;
CREATE TRIGGER trigger_task_master AFTER INSERT OR UPDATE OF status, hours_awarded, is_deleted, assigned_to OR DELETE ON tasks
FOR EACH ROW EXECUTE FUNCTION task_changed_master();

CREATE TRIGGER trigger_event_deleted_master AFTER UPDATE OF is_deleted ON events
FOR EACH ROW EXECUTE FUNCTION event_deleted_master();

-- 3. Evaluate all unearned badges in a single grouped query (no N+1 loop) and exclude soft-deleted events.
CREATE OR REPLACE FUNCTION trigger_evaluate_badges_func() RETURNS TRIGGER AS $$
DECLARE
    v_user_id UUID;
    v_event_id UUID := NULL;
BEGIN
    IF TG_TABLE_NAME = 'attendance' THEN
        IF NEW.status != 'present' THEN RETURN NEW; END IF;
        v_user_id := NEW.volunteer_id;
        v_event_id := NEW.event_id;
    ELSIF TG_TABLE_NAME = 'tasks' THEN
        IF NEW.status != 'completed' OR NEW.is_deleted = TRUE THEN RETURN NEW; END IF;
        v_user_id := NEW.assigned_to;
        v_event_id := NEW.event_id;
    END IF;

    WITH att AS (
        SELECT e.category, COUNT(*)::NUMERIC AS cnt, COALESCE(SUM(a.hours_logged), 0) AS hrs
        FROM attendance a
        JOIN events e ON e.event_id = a.event_id AND e.is_deleted = FALSE
        WHERE a.volunteer_id = v_user_id AND a.status = 'present'
        GROUP BY e.category
    ),
    tsk AS (
        SELECT
            CASE WHEN e.is_deleted = FALSE THEN e.category ELSE NULL END AS category,
            COUNT(*)::NUMERIC AS cnt,
            COALESCE(SUM(t.hours_awarded), 0) AS hrs
        FROM tasks t
        LEFT JOIN events e ON e.event_id = t.event_id
        WHERE t.assigned_to = v_user_id AND t.status = 'completed' AND t.is_deleted = FALSE
        GROUP BY CASE WHEN e.is_deleted = FALSE THEN e.category ELSE NULL END
    ),
    combined AS (
        SELECT category, cnt, hrs FROM att
        UNION ALL
        SELECT category, cnt, hrs FROM tsk
    ),
    by_category AS (
        SELECT category, SUM(cnt) AS cnt, SUM(hrs) AS hrs FROM combined WHERE category IS NOT NULL GROUP BY category
    ),
    totals AS (
        SELECT COALESCE(SUM(cnt), 0) AS cnt, COALESCE(SUM(hrs), 0) AS hrs FROM combined
    ),
    qualified AS (
        SELECT b.badge_id, b.name
        FROM badges b
        CROSS JOIN totals tot
        LEFT JOIN by_category bc ON bc.category = b.target_category
        WHERE b.is_active = TRUE
          AND NOT EXISTS (SELECT 1 FROM user_badges ub WHERE ub.user_id = v_user_id AND ub.badge_id = b.badge_id)
          AND (
              (b.criteria_metric = 'events_count' AND COALESCE(CASE WHEN b.target_category IS NULL THEN tot.cnt ELSE bc.cnt END, 0) >= b.criteria_value)
              OR (b.criteria_metric = 'hours' AND COALESCE(CASE WHEN b.target_category IS NULL THEN tot.hrs ELSE bc.hrs END, 0) >= b.criteria_value)
          )
    ),
    awarded AS (
        INSERT INTO user_badges (user_id, badge_id)
        SELECT v_user_id, q.badge_id FROM qualified q
        ON CONFLICT DO NOTHING
        RETURNING badge_id
    )
    INSERT INTO event_timeline (event_id, user_id, action)
    SELECT v_event_id, v_user_id, 'Earned the "' || q.name || '" badge! 🎉'
    FROM awarded a
    JOIN qualified q ON q.badge_id = a.badge_id;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 4. Lightweight volunteer_totals view (no badge json_agg) + single LATERAL rank lookup,
--    excluding soft-deleted events from attendance totals.
CREATE VIEW volunteer_totals AS
WITH att_stats AS (
    SELECT a.volunteer_id AS user_id, COUNT(a.attendance_id) AS events_attended, COALESCE(SUM(a.hours_logged), 0) AS event_hours
    FROM attendance a
    JOIN events e ON e.event_id = a.event_id AND e.is_deleted = FALSE
    WHERE a.status = 'present'
    GROUP BY a.volunteer_id
),
task_stats AS (
    SELECT assigned_to AS user_id, COUNT(task_id) AS tasks_completed, COALESCE(SUM(hours_awarded), 0) AS task_hours
    FROM tasks WHERE status = 'completed' AND is_deleted = FALSE GROUP BY assigned_to
),
user_combined_stats AS (
    SELECT
        u.user_id, u.first_name, u.last_name,
        COALESCE(a.events_attended, 0) + COALESCE(t.tasks_completed, 0) AS total_activities_attended,
        COALESCE(a.event_hours, 0) + COALESCE(t.task_hours, 0) AS total_hours_logged
    FROM users u
    LEFT JOIN att_stats a ON u.user_id = a.user_id
    LEFT JOIN task_stats t ON u.user_id = t.user_id
    WHERE u.role = 'volunteer'
)
SELECT
    us.user_id, us.first_name, us.last_name, us.total_activities_attended, us.total_hours_logged,
    curr.name AS current_rank,
    curr.icon_name AS current_rank_icon,
    curr.color_hex AS current_rank_color,
    nxt.min_hours AS next_rank_hours
FROM user_combined_stats us
LEFT JOIN LATERAL (
    SELECT r.name, r.icon_name, r.color_hex FROM ranks r
    WHERE r.min_hours <= us.total_hours_logged ORDER BY r.min_hours DESC LIMIT 1
) curr ON TRUE
LEFT JOIN LATERAL (
    SELECT r.min_hours FROM ranks r
    WHERE r.min_hours > us.total_hours_logged ORDER BY r.min_hours ASC LIMIT 1
) nxt ON TRUE;

CREATE OR REPLACE VIEW volunteer_dashboard_stats AS
WITH user_earned_badges AS (
    SELECT ub.user_id,
           COALESCE(
               json_agg(json_build_object('badge_id', b.badge_id, 'name', b.name, 'icon_name', b.icon_name, 'awarded_at', ub.awarded_at))
               FILTER (WHERE b.badge_id IS NOT NULL),
               '[]'::json
           ) AS earned_badges
    FROM user_badges ub JOIN badges b ON ub.badge_id = b.badge_id GROUP BY ub.user_id
)
SELECT
    vt.user_id, vt.first_name, vt.last_name, vt.total_activities_attended, vt.total_hours_logged,
    vt.current_rank, vt.current_rank_icon, vt.current_rank_color, vt.next_rank_hours,
    COALESCE(ub.earned_badges, '[]'::json) AS earned_badges
FROM volunteer_totals vt
LEFT JOIN user_earned_badges ub ON vt.user_id = ub.user_id;

-- 5. Repair any certificate descriptions affected by naive REPLACE escaping in 0005,
--    and resync master certificates after earlier revocations/deletions.
UPDATE certificates c
SET description = certificate_text('event', e.category, e.title, c.hours_credited)
FROM events e
WHERE c.event_id = e.event_id
  AND c.description IS DISTINCT FROM certificate_text('event', e.category, e.title, c.hours_credited);

UPDATE certificates c
SET description = certificate_text('task', NULL, t.title, c.hours_credited)
FROM tasks t
WHERE c.task_id = t.task_id
  AND c.description IS DISTINCT FROM certificate_text('task', NULL, t.title, c.hours_credited);

DO $$
DECLARE
    v_user_id UUID;
BEGIN
    FOR v_user_id IN (
        SELECT DISTINCT user_id FROM certificates WHERE type = 'master'
    ) LOOP
        PERFORM sync_master_certificate(v_user_id);
    END LOOP;
END $$;

-- 6. Unique constraints and query performance indexes.
DROP INDEX IF EXISTS idx_users_email_lower;
CREATE UNIQUE INDEX idx_users_email_lower_unique ON users (LOWER(email));
CREATE UNIQUE INDEX idx_certificates_master_unique ON certificates (user_id) WHERE type = 'master';
CREATE UNIQUE INDEX idx_certificate_templates_category_unique ON certificate_templates (cert_type, event_category) WHERE event_category IS NOT NULL;
CREATE UNIQUE INDEX idx_certificate_templates_default_unique ON certificate_templates (cert_type) WHERE event_category IS NULL;
CREATE UNIQUE INDEX idx_ranks_min_hours_unique ON ranks (min_hours);

DROP INDEX IF EXISTS idx_events_deleted;
DROP INDEX IF EXISTS idx_gallery_posts_created;

CREATE INDEX idx_events_date_start ON events (event_date, start_time) WHERE is_deleted = FALSE;
CREATE INDEX idx_attendance_event_status ON attendance (event_id, status);
CREATE INDEX idx_attendance_volunteer_status ON attendance (volunteer_id, status);
CREATE INDEX idx_certificates_event ON certificates (event_id) WHERE event_id IS NOT NULL;
CREATE INDEX idx_certificates_task ON certificates (task_id) WHERE task_id IS NOT NULL;
CREATE INDEX idx_certificates_active_type ON certificates (type) WHERE revoked_at IS NULL;
CREATE INDEX idx_tasks_created ON tasks (created_at DESC, task_id) WHERE is_deleted = FALSE;
CREATE INDEX idx_tasks_assignee_status ON tasks (assigned_to, status) WHERE is_deleted = FALSE;
CREATE INDEX idx_tasks_public ON tasks (created_at DESC, task_id) WHERE is_deleted = FALSE AND is_public = TRUE;
CREATE INDEX idx_users_role_active_created ON users (role, is_active, created_at);
CREATE INDEX idx_users_city_norm ON users (LOWER(TRIM(city))) WHERE role = 'volunteer' AND is_active = TRUE AND city IS NOT NULL;
CREATE INDEX idx_users_college_norm ON users (LOWER(TRIM(college_name))) WHERE role = 'volunteer' AND is_active = TRUE AND college_name IS NOT NULL;
CREATE INDEX idx_event_timeline_hourly ON event_timeline (event_id, action, timestamp DESC);
CREATE INDEX idx_event_timeline_feed ON event_timeline (timestamp DESC, log_id DESC)
    WHERE action IN ('Event Published', 'Event Completed', 'Event Cancelled') OR action LIKE 'Earned the %';
CREATE INDEX idx_gallery_posts_created_id ON gallery_posts (created_at DESC, post_id);
