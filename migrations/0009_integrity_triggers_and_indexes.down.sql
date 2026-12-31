-- Reverts migration 0009 back to the exact schema after migration 0008.
DROP INDEX IF EXISTS idx_gallery_posts_created_id;
DROP INDEX IF EXISTS idx_event_timeline_feed;
DROP INDEX IF EXISTS idx_event_timeline_hourly;
DROP INDEX IF EXISTS idx_users_college_norm;
DROP INDEX IF EXISTS idx_users_city_norm;
DROP INDEX IF EXISTS idx_users_role_active_created;
DROP INDEX IF EXISTS idx_tasks_public;
DROP INDEX IF EXISTS idx_tasks_assignee_status;
DROP INDEX IF EXISTS idx_tasks_created;
DROP INDEX IF EXISTS idx_certificates_active_type;
DROP INDEX IF EXISTS idx_certificates_task;
DROP INDEX IF EXISTS idx_certificates_event;
DROP INDEX IF EXISTS idx_events_date_start;
DROP INDEX IF EXISTS idx_attendance_volunteer_status;
DROP INDEX IF EXISTS idx_attendance_event_status;
DROP INDEX IF EXISTS idx_ranks_min_hours_unique;
DROP INDEX IF EXISTS idx_certificate_templates_default_unique;
DROP INDEX IF EXISTS idx_certificate_templates_category_unique;
DROP INDEX IF EXISTS idx_certificates_master_unique;
DROP INDEX IF EXISTS idx_users_email_lower_unique;

CREATE INDEX idx_users_email_lower ON users (LOWER(email));
CREATE INDEX idx_events_deleted ON events(is_deleted);
CREATE INDEX idx_gallery_posts_created ON gallery_posts (created_at DESC);

DROP TRIGGER IF EXISTS trigger_event_deleted_master ON events;
DROP FUNCTION IF EXISTS event_deleted_master();

DROP TRIGGER IF EXISTS trigger_attendance_master ON attendance;
DROP TRIGGER IF EXISTS trigger_task_master ON tasks;

CREATE OR REPLACE VIEW volunteer_dashboard_stats AS
WITH att_stats AS (
    SELECT volunteer_id AS user_id, COUNT(attendance_id) AS events_attended, COALESCE(SUM(hours_logged), 0) AS event_hours
    FROM attendance WHERE status = 'present' GROUP BY volunteer_id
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
),
user_earned_badges AS (
    SELECT ub.user_id, COALESCE(json_agg(json_build_object('badge_id', b.badge_id, 'name', b.name, 'icon_name', b.icon_name, 'awarded_at', ub.awarded_at)) FILTER (WHERE b.badge_id IS NOT NULL), '[]'::json) as earned_badges
    FROM user_badges ub JOIN badges b ON ub.badge_id = b.badge_id GROUP BY ub.user_id
)
SELECT
    us.user_id, us.first_name, us.last_name, us.total_activities_attended, us.total_hours_logged,
    (SELECT name FROM ranks r WHERE r.min_hours <= us.total_hours_logged ORDER BY r.min_hours DESC LIMIT 1) AS current_rank,
    (SELECT icon_name FROM ranks r WHERE r.min_hours <= us.total_hours_logged ORDER BY r.min_hours DESC LIMIT 1) AS current_rank_icon,
    (SELECT color_hex FROM ranks r WHERE r.min_hours <= us.total_hours_logged ORDER BY r.min_hours DESC LIMIT 1) AS current_rank_color,
    (SELECT min_hours FROM ranks r WHERE r.min_hours > us.total_hours_logged ORDER BY r.min_hours ASC LIMIT 1) AS next_rank_hours,
    COALESCE(ub.earned_badges, '[]'::json) AS earned_badges
FROM user_combined_stats us
LEFT JOIN user_earned_badges ub ON us.user_id = ub.user_id;

DROP VIEW IF EXISTS volunteer_totals;

CREATE OR REPLACE FUNCTION calculate_attendance_hours() RETURNS TRIGGER AS $$
DECLARE
    raw_hours NUMERIC;
BEGIN
    IF NEW.check_in_time IS NOT NULL AND NEW.check_out_time IS NOT NULL THEN
        -- 1. Calculate the exact decimal hours
        raw_hours := (EXTRACT(EPOCH FROM (NEW.check_out_time - NEW.check_in_time)) / 3600.0)::NUMERIC;
        
        -- 2. Round to the nearest 0.5 (30-minute intervals)
        NEW.hours_logged := ROUND(raw_hours * 2.0) / 2.0;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION sync_master_certificate(p_user_id UUID) RETURNS VOID AS $$
DECLARE
    total_hrs NUMERIC(9,2);
BEGIN
    -- One at a time per volunteer, otherwise two check-outs could both insert one.
    PERFORM pg_advisory_xact_lock(hashtextextended('master_certificate:' || p_user_id::TEXT, 0));

    SELECT
        COALESCE((SELECT SUM(hours_logged) FROM attendance WHERE volunteer_id = p_user_id AND status = 'present'), 0) +
        COALESCE((SELECT SUM(hours_awarded) FROM tasks WHERE assigned_to = p_user_id AND status = 'completed' AND is_deleted = FALSE), 0)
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
        SET hours_credited = total_hrs, description = certificate_text('master', NULL, NULL, total_hrs),
            issued_at = CURRENT_TIMESTAMP, revoked_at = NULL
        WHERE user_id = p_user_id AND type = 'master' AND (hours_credited <> total_hrs OR revoked_at IS NOT NULL);
    END IF;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION attendance_changed_master() RETURNS TRIGGER AS $$
BEGIN
    IF NEW.status = 'present' OR (TG_OP = 'UPDATE' AND OLD.status = 'present') THEN
        PERFORM sync_master_certificate(NEW.volunteer_id);
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION task_changed_master() RETURNS TRIGGER AS $$
BEGIN
    IF NEW.status = 'completed' OR (TG_OP = 'UPDATE' AND OLD.status = 'completed') THEN
        PERFORM sync_master_certificate(NEW.assigned_to);
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION trigger_evaluate_badges_func() RETURNS TRIGGER AS $$
DECLARE
    v_user_id UUID;
    v_event_id UUID := NULL;
    badge_rec RECORD;
    current_stat NUMERIC;
BEGIN
    IF TG_TABLE_NAME = 'attendance' THEN
        IF NEW.status != 'present' THEN RETURN NEW; END IF;
        v_user_id := NEW.volunteer_id;
        v_event_id := NEW.event_id;
    ELSIF TG_TABLE_NAME = 'tasks' THEN
        IF NEW.status != 'completed' THEN RETURN NEW; END IF;
        v_user_id := NEW.assigned_to;
        v_event_id := NEW.event_id;
    END IF;

    FOR badge_rec IN (
        SELECT b.* FROM badges b WHERE b.is_active = TRUE AND b.badge_id NOT IN (SELECT badge_id FROM user_badges WHERE user_id = v_user_id)
    ) LOOP
        IF badge_rec.criteria_metric = 'events_count' THEN
            SELECT 
                (SELECT COUNT(*) FROM attendance a LEFT JOIN events e ON a.event_id = e.event_id WHERE a.volunteer_id = v_user_id AND a.status = 'present' AND (badge_rec.target_category IS NULL OR e.category = badge_rec.target_category))
                +
                (SELECT COUNT(*) FROM tasks t LEFT JOIN events e ON t.event_id = e.event_id WHERE t.assigned_to = v_user_id AND t.status = 'completed' AND t.is_deleted = FALSE AND (badge_rec.target_category IS NULL OR e.category = badge_rec.target_category))
            INTO current_stat;
        ELSIF badge_rec.criteria_metric = 'hours' THEN
            SELECT 
                (SELECT COALESCE(SUM(hours_logged), 0) FROM attendance a LEFT JOIN events e ON a.event_id = e.event_id WHERE a.volunteer_id = v_user_id AND a.status = 'present' AND (badge_rec.target_category IS NULL OR e.category = badge_rec.target_category))
                +
                (SELECT COALESCE(SUM(hours_awarded), 0) FROM tasks t LEFT JOIN events e ON t.event_id = e.event_id WHERE t.assigned_to = v_user_id AND t.status = 'completed' AND t.is_deleted = FALSE AND (badge_rec.target_category IS NULL OR e.category = badge_rec.target_category))
            INTO current_stat;
        END IF;

        IF current_stat >= badge_rec.criteria_value THEN
            INSERT INTO user_badges (user_id, badge_id) VALUES (v_user_id, badge_rec.badge_id) ON CONFLICT DO NOTHING;
            IF FOUND THEN
                INSERT INTO event_timeline (event_id, user_id, action) VALUES (v_event_id, v_user_id, 'Earned the "' || badge_rec.name || '" badge! 🎉');
            END IF;
        END IF;
    END LOOP;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trigger_attendance_master AFTER INSERT OR UPDATE OF status, check_in_time, check_out_time, hours_logged ON attendance
FOR EACH ROW EXECUTE FUNCTION attendance_changed_master();
CREATE TRIGGER trigger_task_master AFTER INSERT OR UPDATE OF status, hours_awarded, is_deleted ON tasks
FOR EACH ROW EXECUTE FUNCTION task_changed_master();
