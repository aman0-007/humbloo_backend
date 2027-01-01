-- =====================================================
-- 0002: PL/pgSQL FUNCTIONS, TRIGGERS, AND VIEWS
-- =====================================================

-- 1. GENERIC & EVENT LIFECYCLE FUNCTIONS
CREATE FUNCTION update_modified_column() RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at := CURRENT_TIMESTAMP;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE FUNCTION set_event_completed_at() RETURNS TRIGGER AS $$
BEGIN
    IF NEW.status = 'completed' AND NEW.completed_at IS NULL THEN
        NEW.completed_at := CURRENT_TIMESTAMP;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Rounds duration to the nearest 30 minutes unless transaction-local manual override is active.
CREATE FUNCTION calculate_attendance_hours() RETURNS TRIGGER AS $$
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

-- 2. CERTIFICATE TEXT HELPERS
-- User-supplied titles are embedded in HTML certificate text.
CREATE FUNCTION html_escape(p_text TEXT) RETURNS TEXT AS $$
    SELECT REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(p_text, '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), '"', '&quot;'), '''', '&#39;');
$$ LANGUAGE sql IMMUTABLE;

CREATE FUNCTION certificate_text(p_type certificate_type, p_category event_category, p_title TEXT, p_hours NUMERIC) RETURNS TEXT AS $$
    SELECT REPLACE(REPLACE(template_text, '{{title}}', html_escape(COALESCE(p_title, ''))), '{{hours}}', COALESCE(p_hours, 0)::TEXT)
    FROM certificate_templates
    WHERE cert_type = p_type
      AND (p_type <> 'event' OR event_category = p_category OR event_category = 'Other')
    ORDER BY (event_category IS NOT DISTINCT FROM p_category) DESC
    LIMIT 1;
$$ LANGUAGE sql STABLE;

-- 3. EVENT & TASK CERTIFICATE SYNC
-- Event certificates follow completion and subsequent attendance corrections/deletions.
-- Preserves original issued_at while active; refreshes issued_at if re-issued after revocation.
CREATE FUNCTION sync_event_certificates(p_event_id UUID, p_user_id UUID) RETURNS VOID AS $$
BEGIN
    INSERT INTO certificates (user_id, type, event_id, hours_credited, description)
    SELECT a.volunteer_id, 'event', e.event_id, a.hours_logged, certificate_text('event', e.category, e.title, a.hours_logged)
    FROM attendance a
    JOIN events e ON e.event_id = a.event_id
    WHERE a.event_id = p_event_id
      AND e.completed_at IS NOT NULL
      AND a.status = 'present'
      AND a.hours_logged > 0
      AND (p_user_id IS NULL OR a.volunteer_id = p_user_id)
    ON CONFLICT (user_id, event_id) DO UPDATE
    SET hours_credited = EXCLUDED.hours_credited,
        description = EXCLUDED.description,
        issued_at = CASE WHEN certificates.revoked_at IS NOT NULL THEN CURRENT_TIMESTAMP ELSE certificates.issued_at END,
        revoked_at = NULL
    WHERE certificates.hours_credited IS DISTINCT FROM EXCLUDED.hours_credited
       OR certificates.description IS DISTINCT FROM EXCLUDED.description
       OR certificates.revoked_at IS NOT NULL;

    UPDATE certificates c
    SET revoked_at = CURRENT_TIMESTAMP
    WHERE c.event_id = p_event_id
      AND c.revoked_at IS NULL
      AND (p_user_id IS NULL OR c.user_id = p_user_id)
      AND NOT EXISTS (
          SELECT 1 FROM attendance a
          WHERE a.event_id = c.event_id
            AND a.volunteer_id = c.user_id
            AND a.status = 'present'
            AND a.hours_logged > 0
      );
END;
$$ LANGUAGE plpgsql;

CREATE FUNCTION event_completed_certificates() RETURNS TRIGGER AS $$
BEGIN
    IF NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed' THEN
        PERFORM sync_event_certificates(NEW.event_id, NULL);
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE FUNCTION attendance_changed_certificates() RETURNS TRIGGER AS $$
DECLARE
    v_event_id UUID := CASE WHEN TG_OP = 'DELETE' THEN OLD.event_id ELSE NEW.event_id END;
    v_user_id UUID := CASE WHEN TG_OP = 'DELETE' THEN OLD.volunteer_id ELSE NEW.volunteer_id END;
BEGIN
    IF EXISTS (SELECT 1 FROM events WHERE event_id = v_event_id AND completed_at IS NOT NULL) THEN
        PERFORM sync_event_certificates(v_event_id, v_user_id);
    END IF;
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$ LANGUAGE plpgsql;

CREATE FUNCTION task_changed_certificates() RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND OLD.assigned_to IS DISTINCT FROM NEW.assigned_to THEN
        UPDATE certificates
        SET revoked_at = CURRENT_TIMESTAMP
        WHERE task_id = NEW.task_id AND user_id = OLD.assigned_to AND revoked_at IS NULL;
    END IF;

    IF NEW.status = 'completed' AND NEW.is_deleted = FALSE AND NEW.hours_awarded > 0 THEN
        INSERT INTO certificates (user_id, type, task_id, hours_credited, description)
        VALUES (NEW.assigned_to, 'task', NEW.task_id, NEW.hours_awarded, certificate_text('task', NULL, NEW.title, NEW.hours_awarded))
        ON CONFLICT (user_id, task_id) DO UPDATE
        SET hours_credited = EXCLUDED.hours_credited,
            description = EXCLUDED.description,
            issued_at = CASE WHEN certificates.revoked_at IS NOT NULL THEN CURRENT_TIMESTAMP ELSE certificates.issued_at END,
            revoked_at = NULL
        WHERE certificates.hours_credited IS DISTINCT FROM EXCLUDED.hours_credited
           OR certificates.description IS DISTINCT FROM EXCLUDED.description
           OR certificates.revoked_at IS NOT NULL;
    ELSE
        UPDATE certificates
        SET revoked_at = CURRENT_TIMESTAMP
        WHERE task_id = NEW.task_id AND revoked_at IS NULL;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- 4. MASTER CERTIFICATE SYNC (60+ ACTIVE HOURS)
CREATE FUNCTION sync_master_certificate(p_user_id UUID) RETURNS VOID AS $$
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

CREATE FUNCTION attendance_changed_master() RETURNS TRIGGER AS $$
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

CREATE FUNCTION task_changed_master() RETURNS TRIGGER AS $$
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

-- 5. BADGE EVALUATION (Single grouped query, excludes soft-deleted events)
CREATE FUNCTION trigger_evaluate_badges_func() RETURNS TRIGGER AS $$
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

-- 6. TRIGGERS
CREATE TRIGGER set_timestamp_users BEFORE UPDATE ON users
FOR EACH ROW EXECUTE FUNCTION update_modified_column();
CREATE TRIGGER set_timestamp_events BEFORE UPDATE ON events
FOR EACH ROW EXECUTE FUNCTION update_modified_column();
CREATE TRIGGER set_timestamp_tasks BEFORE UPDATE ON tasks
FOR EACH ROW EXECUTE FUNCTION update_modified_column();

CREATE TRIGGER trigger_event_completed_at BEFORE INSERT OR UPDATE OF status ON events
FOR EACH ROW EXECUTE FUNCTION set_event_completed_at();
CREATE TRIGGER trigger_event_certificates AFTER UPDATE OF status ON events
FOR EACH ROW EXECUTE FUNCTION event_completed_certificates();
CREATE TRIGGER trigger_event_deleted_master AFTER UPDATE OF is_deleted ON events
FOR EACH ROW EXECUTE FUNCTION event_deleted_master();

CREATE TRIGGER trigger_calculate_hours BEFORE INSERT OR UPDATE OF check_in_time, check_out_time ON attendance
FOR EACH ROW WHEN (NEW.check_in_time IS NOT NULL AND NEW.check_out_time IS NOT NULL)
EXECUTE FUNCTION calculate_attendance_hours();
CREATE TRIGGER trigger_attendance_certificates AFTER INSERT OR UPDATE OF status, check_in_time, check_out_time, hours_logged OR DELETE ON attendance
FOR EACH ROW EXECUTE FUNCTION attendance_changed_certificates();
CREATE TRIGGER trigger_attendance_master AFTER INSERT OR UPDATE OF status, check_in_time, check_out_time, hours_logged OR DELETE ON attendance
FOR EACH ROW EXECUTE FUNCTION attendance_changed_master();
CREATE TRIGGER trigger_evaluate_badges AFTER INSERT OR UPDATE OF status, check_in_time, check_out_time, hours_logged ON attendance
FOR EACH ROW EXECUTE FUNCTION trigger_evaluate_badges_func();

CREATE TRIGGER trigger_task_certificates AFTER INSERT OR UPDATE OF status, hours_awarded, is_deleted, assigned_to, title ON tasks
FOR EACH ROW EXECUTE FUNCTION task_changed_certificates();
CREATE TRIGGER trigger_task_master AFTER INSERT OR UPDATE OF status, hours_awarded, is_deleted, assigned_to OR DELETE ON tasks
FOR EACH ROW EXECUTE FUNCTION task_changed_master();
CREATE TRIGGER trigger_evaluate_task_badges AFTER INSERT OR UPDATE OF status, hours_awarded, is_deleted ON tasks
FOR EACH ROW EXECUTE FUNCTION trigger_evaluate_badges_func();

-- 7. VIEWS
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

CREATE VIEW volunteer_dashboard_stats AS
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
