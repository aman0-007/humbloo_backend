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

-- 4. CREDITED ACTIVITIES
-- The single definition of what counts towards hours, ranks, badges and the master certificate:
--   * a volunteer was present at an event and has hours. Deleting a completed event does not take
--     them away; an event deleted before it was completed never counts.
--   * a completed task that was not deleted.
CREATE VIEW credited_activities AS
SELECT a.volunteer_id AS user_id, 'event'::text AS source, a.event_id, e.category, a.hours_logged AS hours
FROM attendance a
JOIN events e ON e.event_id = a.event_id
WHERE a.status = 'present' AND a.hours_logged > 0 AND (e.is_deleted = FALSE OR e.completed_at IS NOT NULL)
UNION ALL
SELECT t.assigned_to, 'task'::text, t.event_id, e.category, COALESCE(t.hours_awarded, 0)
FROM tasks t
LEFT JOIN events e ON e.event_id = t.event_id
WHERE t.status = 'completed' AND t.is_deleted = FALSE;

-- 5. MASTER CERTIFICATE (60+ HOURS) AND BADGES
-- Awards of one volunteer are recalculated by one transaction at a time.
CREATE FUNCTION lock_volunteer_awards(p_user_id UUID) RETURNS VOID AS $$
    SELECT pg_advisory_xact_lock(hashtextextended('volunteer_awards:' || p_user_id::TEXT, 0));
$$ LANGUAGE sql;

-- Call before changing the attendance of a whole event. Always locking in the same order
-- keeps two events with the same volunteers from blocking each other.
CREATE FUNCTION lock_event_awards(p_event_id UUID) RETURNS VOID AS $$
DECLARE
    v_user_id UUID;
BEGIN
    FOR v_user_id IN SELECT volunteer_id FROM attendance WHERE event_id = p_event_id ORDER BY volunteer_id LOOP
        PERFORM lock_volunteer_awards(v_user_id);
    END LOOP;
END;
$$ LANGUAGE plpgsql;

CREATE FUNCTION sync_master_certificate(p_user_id UUID) RETURNS VOID AS $$
DECLARE
    total_hrs NUMERIC(9,2);
BEGIN
    SELECT COALESCE(SUM(hours), 0) INTO total_hrs FROM credited_activities WHERE user_id = p_user_id;

    IF total_hrs < 60 THEN
        UPDATE certificates SET revoked_at = CURRENT_TIMESTAMP
        WHERE user_id = p_user_id AND type = 'master' AND revoked_at IS NULL;
        RETURN;
    END IF;

    INSERT INTO certificates (user_id, type, hours_credited, description)
    VALUES (p_user_id, 'master', total_hrs, certificate_text('master', NULL, NULL, total_hrs))
    ON CONFLICT (user_id) WHERE type = 'master' DO UPDATE
    SET hours_credited = EXCLUDED.hours_credited,
        description = EXCLUDED.description,
        issued_at = CASE WHEN certificates.revoked_at IS NOT NULL THEN CURRENT_TIMESTAMP ELSE certificates.issued_at END,
        revoked_at = NULL
    WHERE certificates.hours_credited <> EXCLUDED.hours_credited OR certificates.revoked_at IS NOT NULL;
END;
$$ LANGUAGE plpgsql;

-- Awards badges that were reached and takes back active badges that are no longer reached after a correction.
CREATE FUNCTION sync_badges(p_user_id UUID, p_event_id UUID) RETURNS VOID AS $$
DECLARE
    reached UUID[];
BEGIN
    WITH mine AS MATERIALIZED (
        SELECT category, hours FROM credited_activities WHERE user_id = p_user_id
    )
    SELECT COALESCE(array_agg(b.badge_id), '{}') INTO reached
    FROM badges b
    CROSS JOIN LATERAL (
        SELECT COUNT(*) AS activities, COALESCE(SUM(m.hours), 0) AS hours
        FROM mine m WHERE b.target_category IS NULL OR m.category = b.target_category
    ) s
    WHERE b.is_active = TRUE
      AND CASE b.criteria_metric WHEN 'hours' THEN s.hours ELSE s.activities END >= b.criteria_value;

    WITH awarded AS (
        INSERT INTO user_badges (user_id, badge_id)
        SELECT p_user_id, badge_id FROM unnest(reached) AS r(badge_id)
        ON CONFLICT DO NOTHING
        RETURNING badge_id
    )
    INSERT INTO event_timeline (event_id, user_id, action)
    SELECT p_event_id, p_user_id, 'Earned the "' || b.name || '" badge! 🎉'
    FROM awarded JOIN badges b USING (badge_id);

    WITH taken_back AS (
        DELETE FROM user_badges ub USING badges b
        WHERE ub.user_id = p_user_id AND b.badge_id = ub.badge_id AND b.is_active = TRUE AND ub.badge_id <> ALL (reached)
        RETURNING b.name
    )
    DELETE FROM event_timeline t USING taken_back
    WHERE t.user_id = p_user_id AND t.action = 'Earned the "' || taken_back.name || '" badge! 🎉';
END;
$$ LANGUAGE plpgsql;

CREATE FUNCTION sync_volunteer_awards(p_user_id UUID, p_event_id UUID) RETURNS VOID AS $$
BEGIN
    PERFORM lock_volunteer_awards(p_user_id);
    PERFORM sync_master_certificate(p_user_id);
    PERFORM sync_badges(p_user_id, p_event_id);
END;
$$ LANGUAGE plpgsql;

-- 6. TRIGGER FUNCTIONS
CREATE FUNCTION attendance_changed() RETURNS TRIGGER AS $$
DECLARE
    v_row attendance := CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
BEGIN
    IF EXISTS (SELECT 1 FROM events WHERE event_id = v_row.event_id AND completed_at IS NOT NULL) THEN
        PERFORM sync_event_certificates(v_row.event_id, v_row.volunteer_id);
    END IF;
    IF v_row.status = 'present' OR (TG_OP = 'UPDATE' AND OLD.status = 'present') THEN
        PERFORM sync_volunteer_awards(v_row.volunteer_id, v_row.event_id);
    END IF;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE FUNCTION event_changed() RETURNS TRIGGER AS $$
DECLARE
    v_user_id UUID;
BEGIN
    IF NEW.status = 'completed' AND OLD.status IS DISTINCT FROM 'completed' THEN
        PERFORM sync_event_certificates(NEW.event_id, NULL);
    END IF;
    IF NEW.is_deleted IS DISTINCT FROM OLD.is_deleted OR NEW.category IS DISTINCT FROM OLD.category THEN
        FOR v_user_id IN
            SELECT user_id FROM (
                SELECT volunteer_id AS user_id FROM attendance WHERE event_id = NEW.event_id AND status = 'present'
                UNION
                SELECT assigned_to FROM tasks WHERE event_id = NEW.event_id AND status = 'completed'
            ) affected ORDER BY user_id
        LOOP
            PERFORM sync_volunteer_awards(v_user_id, NEW.event_id);
        END LOOP;
    END IF;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE FUNCTION task_changed_awards() RETURNS TRIGGER AS $$
BEGIN
    IF TG_OP <> 'INSERT' AND OLD.status = 'completed' AND (TG_OP = 'DELETE' OR OLD.assigned_to <> NEW.assigned_to) THEN
        PERFORM sync_volunteer_awards(OLD.assigned_to, OLD.event_id);
    END IF;
    IF TG_OP <> 'DELETE' AND (NEW.status = 'completed' OR (TG_OP = 'UPDATE' AND OLD.status = 'completed')) THEN
        PERFORM sync_volunteer_awards(NEW.assigned_to, NEW.event_id);
    END IF;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;

-- 7. TRIGGERS
CREATE TRIGGER set_timestamp_users BEFORE UPDATE ON users
FOR EACH ROW EXECUTE FUNCTION update_modified_column();
CREATE TRIGGER set_timestamp_events BEFORE UPDATE ON events
FOR EACH ROW EXECUTE FUNCTION update_modified_column();
CREATE TRIGGER set_timestamp_tasks BEFORE UPDATE ON tasks
FOR EACH ROW EXECUTE FUNCTION update_modified_column();

CREATE TRIGGER trigger_event_completed_at BEFORE INSERT OR UPDATE OF status ON events
FOR EACH ROW EXECUTE FUNCTION set_event_completed_at();
CREATE TRIGGER trigger_event_changed AFTER UPDATE OF status, is_deleted, category ON events
FOR EACH ROW EXECUTE FUNCTION event_changed();

CREATE TRIGGER trigger_calculate_hours BEFORE INSERT OR UPDATE OF check_in_time, check_out_time ON attendance
FOR EACH ROW WHEN (NEW.check_in_time IS NOT NULL AND NEW.check_out_time IS NOT NULL)
EXECUTE FUNCTION calculate_attendance_hours();
CREATE TRIGGER trigger_attendance_changed AFTER INSERT OR UPDATE OF status, check_in_time, check_out_time, hours_logged OR DELETE ON attendance
FOR EACH ROW EXECUTE FUNCTION attendance_changed();

CREATE TRIGGER trigger_task_certificates AFTER INSERT OR UPDATE OF status, hours_awarded, is_deleted, assigned_to, title ON tasks
FOR EACH ROW EXECUTE FUNCTION task_changed_certificates();
CREATE TRIGGER trigger_task_awards AFTER INSERT OR UPDATE OF status, hours_awarded, is_deleted, assigned_to OR DELETE ON tasks
FOR EACH ROW EXECUTE FUNCTION task_changed_awards();

-- 8. VIEWS
CREATE VIEW volunteer_totals AS
WITH credited AS (
    SELECT user_id, COUNT(*) AS activities, SUM(hours) AS hours FROM credited_activities GROUP BY user_id
),
user_combined_stats AS (
    SELECT
        u.user_id, u.first_name, u.last_name,
        COALESCE(c.activities, 0) AS total_activities_attended,
        COALESCE(c.hours, 0) AS total_hours_logged
    FROM users u
    LEFT JOIN credited c ON c.user_id = u.user_id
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
