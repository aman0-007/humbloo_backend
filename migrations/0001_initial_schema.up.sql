-- =====================================================
-- CHEMBUR SAMITHI SEVA MANAGEMENT SYSTEM
-- Initial Schema (Tables, PL/pgSQL Functions, Triggers, Views, Seed Data, Indexes)
-- =====================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- =====================================================
-- 1. ENUM TYPES
-- =====================================================
CREATE TYPE user_role AS ENUM ('admin', 'volunteer');
CREATE TYPE attendance_status AS ENUM ('registered', 'withdrawn', 'present', 'absent', 'waitlisted');
CREATE TYPE blood_group_type AS ENUM ('A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-');
CREATE TYPE event_lifecycle_status AS ENUM ('draft', 'published', 'completed', 'cancelled', 'archived');
CREATE TYPE task_status AS ENUM ('assigned', 'in_progress', 'pending_verification', 'completed', 'cancelled');
CREATE TYPE badge_metric AS ENUM ('hours', 'events_count');
CREATE TYPE certificate_type AS ENUM ('event', 'master', 'task');
CREATE TYPE event_category AS ENUM (
    'Teaching & Mentorship',
    'Tech & Development',
    'Media & Photography',
    'Content & Design',
    'Wall Painting',
    'Core & Planning',
    'Other'
);

-- =====================================================
-- 2. CORE TABLES
-- =====================================================
CREATE TABLE users (
    user_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    role user_role NOT NULL DEFAULT 'volunteer',
    admin_level VARCHAR(20) NOT NULL DEFAULT 'coordinator',
    first_name VARCHAR(50) NOT NULL,
    last_name VARCHAR(50) NOT NULL,
    email VARCHAR(255) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    token_version INTEGER NOT NULL DEFAULT 0,
    email_verified_at TIMESTAMP WITH TIME ZONE,
    phone_number VARCHAR(20) UNIQUE,
    date_of_birth DATE,
    gender VARCHAR(20),
    blood_group blood_group_type,
    residential_address TEXT,
    city VARCHAR(100) DEFAULT 'Mumbai',
    state VARCHAR(100) DEFAULT 'Maharashtra',
    pincode VARCHAR(10),
    emergency_contact_name VARCHAR(100),
    emergency_contact_relation VARCHAR(50),
    emergency_contact_number VARCHAR(20),
    medical_conditions TEXT,
    education_level VARCHAR(100),
    college_name VARCHAR(150),
    profession VARCHAR(150),
    skills TEXT[],
    languages_spoken TEXT[],
    interested_activities TEXT[],
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    deleted_at TIMESTAMP WITH TIME ZONE,
    deleted_by UUID REFERENCES users(user_id),
    CONSTRAINT chk_admin_level CHECK (admin_level IN ('full', 'coordinator')),
    CONSTRAINT chk_college_or_profession CHECK (college_name IS NOT NULL OR profession IS NOT NULL)
);

CREATE TABLE events (
    event_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    created_by UUID REFERENCES users(user_id) ON DELETE SET NULL,
    title VARCHAR(200) NOT NULL,
    description TEXT,
    category event_category DEFAULT 'Other',
    status event_lifecycle_status DEFAULT 'draft',
    event_date DATE NOT NULL,
    start_time TIME NOT NULL,
    end_time TIME NOT NULL,
    registration_deadline TIMESTAMP WITH TIME ZONE,
    registration_open BOOLEAN DEFAULT FALSE,
    completed_at TIMESTAMP WITH TIME ZONE,
    volunteers_needed INTEGER NOT NULL CHECK (volunteers_needed > 0),
    min_volunteers INTEGER DEFAULT 1,
    max_volunteers INTEGER,
    location_name VARCHAR(150) NOT NULL,
    location_address TEXT NOT NULL,
    google_maps_link VARCHAR(255),
    contact_person_name VARCHAR(100),
    contact_person_phone VARCHAR(20),
    is_deleted BOOLEAN DEFAULT FALSE,
    deleted_at TIMESTAMP WITH TIME ZONE,
    deleted_by UUID REFERENCES users(user_id),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT chk_volunteer_limits CHECK (max_volunteers IS NULL OR max_volunteers >= min_volunteers),
    CONSTRAINT chk_time_order CHECK (end_time > start_time),
    CONSTRAINT chk_registration_deadline CHECK (
        registration_deadline IS NULL OR registration_deadline <= (event_date + end_time) AT TIME ZONE 'Asia/Kolkata'
    )
);

CREATE TABLE attendance (
    attendance_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id UUID NOT NULL REFERENCES events(event_id) ON DELETE CASCADE,
    volunteer_id UUID NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    marked_by UUID REFERENCES users(user_id) ON DELETE SET NULL,
    status attendance_status NOT NULL,
    check_in_time TIMESTAMP WITH TIME ZONE,
    check_out_time TIMESTAMP WITH TIME ZONE,
    hours_logged NUMERIC(5,2) DEFAULT 0.00 CHECK (hours_logged >= 0),
    feedback TEXT,
    admin_remarks TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT unique_volunteer_per_event UNIQUE (event_id, volunteer_id),
    CONSTRAINT chk_checkout_after_checkin CHECK (check_out_time IS NULL OR check_in_time IS NULL OR check_out_time >= check_in_time)
);

CREATE TABLE event_timeline (
    log_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id UUID REFERENCES events(event_id) ON DELETE CASCADE,
    user_id UUID REFERENCES users(user_id) ON DELETE SET NULL,
    action VARCHAR(255) NOT NULL,
    timestamp TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- =====================================================
-- 3. TASK MANAGEMENT TABLES
-- =====================================================
CREATE TABLE tasks (
    task_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    event_id UUID REFERENCES events(event_id) ON DELETE CASCADE,
    created_by UUID REFERENCES users(user_id) ON DELETE SET NULL,
    assigned_to UUID NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    title VARCHAR(200) NOT NULL,
    description TEXT,
    deadline TIMESTAMP WITH TIME ZONE,
    status task_status DEFAULT 'assigned',
    is_public BOOLEAN DEFAULT TRUE,
    volunteer_remarks TEXT,
    admin_remarks TEXT,
    hours_awarded NUMERIC(5,2) DEFAULT 0.00 CHECK (hours_awarded >= 0),
    is_deleted BOOLEAN DEFAULT FALSE,
    deleted_at TIMESTAMP WITH TIME ZONE,
    deleted_by UUID REFERENCES users(user_id),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE task_timeline (
    log_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    task_id UUID NOT NULL REFERENCES tasks(task_id) ON DELETE CASCADE,
    user_id UUID REFERENCES users(user_id) ON DELETE SET NULL,
    action VARCHAR(255) NOT NULL,
    timestamp TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- =====================================================
-- 4. CERTIFICATES & TEMPLATES
-- =====================================================
CREATE TABLE certificate_templates (
    template_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    cert_type certificate_type NOT NULL,
    event_category event_category, -- NULL for task and master templates
    template_text TEXT NOT NULL
);

CREATE TABLE certificates (
    certificate_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(user_id) ON DELETE CASCADE,
    type certificate_type NOT NULL DEFAULT 'event',
    event_id UUID REFERENCES events(event_id) ON DELETE CASCADE,
    task_id UUID REFERENCES tasks(task_id) ON DELETE CASCADE,
    hours_credited NUMERIC(7,2) NOT NULL DEFAULT 0.00 CHECK (hours_credited >= 0),
    description TEXT,
    issued_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    revoked_at TIMESTAMP WITH TIME ZONE,
    CONSTRAINT unique_event_certificate UNIQUE (user_id, event_id),
    CONSTRAINT unique_task_certificate UNIQUE (user_id, task_id)
);

-- =====================================================
-- 5. GAMIFICATION & GALLERY
-- =====================================================
CREATE TABLE ranks (
    rank_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(50) NOT NULL UNIQUE,
    min_hours NUMERIC(7,2) NOT NULL,
    icon_name VARCHAR(50) DEFAULT 'shield',
    color_hex VARCHAR(20) DEFAULT '#3B82F6',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE badges (
    badge_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(100) NOT NULL UNIQUE,
    description TEXT,
    icon_name VARCHAR(50) DEFAULT 'medal',
    target_category event_category,
    criteria_metric badge_metric NOT NULL,
    criteria_value INTEGER NOT NULL,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE user_badges (
    user_id UUID REFERENCES users(user_id) ON DELETE CASCADE,
    badge_id UUID REFERENCES badges(badge_id) ON DELETE CASCADE,
    awarded_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, badge_id)
);

CREATE TABLE gallery_posts (
    post_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title VARCHAR(150) NOT NULL,
    category VARCHAR(60) NOT NULL,
    description TEXT,
    people_reached INTEGER NOT NULL DEFAULT 0 CHECK (people_reached >= 0),
    image_type VARCHAR(20) NOT NULL CHECK (image_type IN ('image/jpeg', 'image/png', 'image/webp')),
    image_data BYTEA NOT NULL,
    created_by UUID REFERENCES users(user_id) ON DELETE SET NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- =====================================================
-- 6. SEED DATA (Templates, Ranks, Badges)
-- =====================================================
INSERT INTO certificate_templates (cert_type, event_category, template_text) VALUES
('master', NULL, '<p class="cert-text">in recognition of their outstanding overall dedication, logging <strong style="color: #0F172A;">{{hours}} verified hours</strong> and completing the core Neev community service requirement.</p>'),
('task', NULL, '<p class="cert-text">for taking initiative, showing great accountability, and successfully delivering the critical organizational task: <br><strong style="color: #0F172A; font-size: 1.1em;">"{{title}}"</strong>.</p>'),
('event', 'Teaching & Mentorship', '<p class="cert-text">for their invaluable guidance, patience, and mentorship provided to scholarship students during the <strong style="color: #0F172A;">{{title}}</strong> initiative.</p>'),
('event', 'Tech & Development', '<p class="cert-text">for their technical excellence and code contributions towards building the <strong style="color: #0F172A;">{{title}}</strong> platform.</p>'),
('event', 'Media & Photography', '<p class="cert-text">for capturing the spirit of our community through exceptional visual coverage of the <strong style="color: #0F172A;">{{title}}</strong>.</p>'),
('event', 'Content & Design', '<p class="cert-text">for their creative vision and design contributions powering the <strong style="color: #0F172A;">{{title}}</strong> initiative.</p>'),
('event', 'Wall Painting', '<p class="cert-text">for their artistic effort and hard work in beautifying community spaces during the <strong style="color: #0F172A;">{{title}}</strong> drive.</p>'),
('event', 'Core & Planning', '<p class="cert-text">for their exceptional leadership and organizational skills executing the <strong style="color: #0F172A;">{{title}}</strong>.</p>'),
('event', 'Other', '<p class="cert-text">for their active participation and successful completion of the <strong style="color: #0F172A;">{{title}}</strong> initiative.</p>');

INSERT INTO ranks (name, min_hours, icon_name, color_hex) VALUES
('Neev Initiate', 0, 'user', '#94A3B8'),
('Spark of Change', 15, 'zap', '#FBBF24'),
('Guiding Light', 30, 'compass', '#34D399'),
('Values Catalyst', 45, 'flame', '#F43F5E'),
('Neev Ambassador', 60, 'award', '#8B5CF6'),
('Neev Luminary', 80, 'crown', '#F59E0B'),
('Neev Visionary', 100, 'diamond', '#06B6D4');

INSERT INTO badges (name, description, icon_name, target_category, criteria_metric, criteria_value) VALUES
('The First Brick', 'Completed your very first Neev task or event.', 'check-circle', NULL, 'events_count', 1),
('Halfway There!', 'Logged 30 hours. You are halfway to your college requirement!', 'star', NULL, 'hours', 30),
('The Finisher', 'Successfully completed the 60-hour Neev program requirement.', 'flag', NULL, 'hours', 60),
('SME Buddy', 'Mentored scholarship students for 10 hours.', 'book-open', 'Teaching & Mentorship', 'hours', 10),
('Knowledge Weaver', 'Dedicated 25+ hours to resolving student doubts and mobile addiction counseling.', 'heart-handshake', 'Teaching & Mentorship', 'hours', 25),
('Digital Builder', 'Contributed 10 hours to building the Neev student tracking platform.', 'code', 'Tech & Development', 'hours', 10),
('System Architect', 'Logged 25+ hours writing code and managing tech data.', 'cpu', 'Tech & Development', 'hours', 25),
('Lens Master', 'Covered 3 events as the official Neev photographer.', 'camera', 'Media & Photography', 'events_count', 3),
('Creative Artisan', 'Designed content or graphics for 5 different Neev tasks.', 'palette', 'Content & Design', 'events_count', 5),
('Mural Maestro', 'Dedicated 10 hours to beautifying spaces through wall painting.', 'paint-bucket', 'Wall Painting', 'hours', 10),
('Core Coordinator', 'Planned and executed 5 organizational tasks for the Neev initiative.', 'clipboard-list', 'Core & Planning', 'events_count', 5),
('Digital Megaphone', 'Managed social media or content for 10 activities.', 'share-2', 'Content & Design', 'events_count', 10),
('Code Ninja', 'Logged 40+ hours developing the Neev tracking platform.', 'terminal-square', 'Tech & Development', 'hours', 40),
('Street Picasso', 'Transformed communities with 20+ hours of wall painting.', 'brush', 'Wall Painting', 'hours', 20),
('Mindful Mentor', 'Dedicated 20 hours to ethics counseling and study focus sessions.', 'brain-circuit', 'Teaching & Mentorship', 'hours', 20),
('SME Champion', 'Attended 10 different mentorship sessions with scholarship students.', 'users', 'Teaching & Mentorship', 'events_count', 10),
('Master Organizer', 'Planned, assigned, and executed 15 core tasks.', 'layers', 'Core & Planning', 'events_count', 15),
('Consistent Contributor', 'Completed 10 total activities (Tasks or Events).', 'activity', NULL, 'events_count', 10),
('Relentless Seva', 'Completed 25 total activities. Your dedication is unmatched!', 'flame', NULL, 'events_count', 25),
('Century Club', 'Logged a massive 100 hours in the Neev program.', 'trophy', NULL, 'hours', 100),
('The Extra Mile', 'Reached 75 hours, going 15 hours beyond the college requirement.', 'rocket', NULL, 'hours', 75);

-- =====================================================
-- 7. PL/pgSQL FUNCTIONS & TRIGGERS
-- =====================================================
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

-- Event certificates follow completion and subsequent attendance corrections.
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
        revoked_at = NULL;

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
BEGIN
    IF EXISTS (SELECT 1 FROM events WHERE event_id = NEW.event_id AND completed_at IS NOT NULL) THEN
        PERFORM sync_event_certificates(NEW.event_id, NEW.volunteer_id);
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE FUNCTION task_changed_certificates() RETURNS TRIGGER AS $$
BEGIN
    IF NEW.status = 'completed' AND NEW.is_deleted = FALSE AND NEW.hours_awarded > 0 THEN
        INSERT INTO certificates (user_id, type, task_id, hours_credited, description)
        VALUES (NEW.assigned_to, 'task', NEW.task_id, NEW.hours_awarded, certificate_text('task', NULL, NEW.title, NEW.hours_awarded))
        ON CONFLICT (user_id, task_id) DO UPDATE
        SET hours_credited = EXCLUDED.hours_credited,
            description = EXCLUDED.description,
            revoked_at = NULL;
    ELSE
        UPDATE certificates
        SET revoked_at = CURRENT_TIMESTAMP
        WHERE task_id = NEW.task_id AND revoked_at IS NULL;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Master certificate: issued at 60+ active hours, revoked below 60, preserves original issued_at while active.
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

-- Evaluates all unearned active badges in a single grouped query while excluding soft-deleted events.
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
CREATE TRIGGER trigger_attendance_certificates AFTER INSERT OR UPDATE OF status, check_in_time, check_out_time, hours_logged ON attendance
FOR EACH ROW EXECUTE FUNCTION attendance_changed_certificates();
CREATE TRIGGER trigger_attendance_master AFTER INSERT OR UPDATE OF status, check_in_time, check_out_time, hours_logged OR DELETE ON attendance
FOR EACH ROW EXECUTE FUNCTION attendance_changed_master();
CREATE TRIGGER trigger_evaluate_badges AFTER INSERT OR UPDATE OF status, check_in_time, check_out_time, hours_logged ON attendance
FOR EACH ROW EXECUTE FUNCTION trigger_evaluate_badges_func();

CREATE TRIGGER trigger_task_certificates AFTER INSERT OR UPDATE OF status, hours_awarded, is_deleted ON tasks
FOR EACH ROW EXECUTE FUNCTION task_changed_certificates();
CREATE TRIGGER trigger_task_master AFTER INSERT OR UPDATE OF status, hours_awarded, is_deleted, assigned_to OR DELETE ON tasks
FOR EACH ROW EXECUTE FUNCTION task_changed_master();
CREATE TRIGGER trigger_evaluate_task_badges AFTER INSERT OR UPDATE OF status, hours_awarded, is_deleted ON tasks
FOR EACH ROW EXECUTE FUNCTION trigger_evaluate_badges_func();

-- =====================================================
-- 8. VIEWS
-- =====================================================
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

-- =====================================================
-- 9. UNIQUE CONSTRAINTS & PERFORMANCE INDEXES
-- =====================================================
CREATE UNIQUE INDEX idx_users_email_lower_unique ON users (LOWER(email));
CREATE UNIQUE INDEX idx_users_phone_digits_unique ON users (regexp_replace(phone_number, '\D', '', 'g')) WHERE phone_number IS NOT NULL;
CREATE UNIQUE INDEX idx_certificates_master_unique ON certificates (user_id) WHERE type = 'master';
CREATE UNIQUE INDEX idx_certificate_templates_category_unique ON certificate_templates (cert_type, event_category) WHERE event_category IS NOT NULL;
CREATE UNIQUE INDEX idx_certificate_templates_default_unique ON certificate_templates (cert_type) WHERE event_category IS NULL;
CREATE UNIQUE INDEX idx_ranks_min_hours_unique ON ranks (min_hours);

CREATE INDEX idx_users_role_active_created ON users (role, is_active, created_at);
CREATE INDEX idx_users_city_norm ON users (LOWER(TRIM(city))) WHERE role = 'volunteer' AND is_active = TRUE AND city IS NOT NULL;
CREATE INDEX idx_users_college_norm ON users (LOWER(TRIM(college_name))) WHERE role = 'volunteer' AND is_active = TRUE AND college_name IS NOT NULL;

CREATE INDEX idx_events_status ON events (status);
CREATE INDEX idx_events_date_start ON events (event_date, start_time) WHERE is_deleted = FALSE;

CREATE INDEX idx_attendance_status ON attendance (status);
CREATE INDEX idx_attendance_event_status ON attendance (event_id, status);
CREATE INDEX idx_attendance_volunteer_status ON attendance (volunteer_id, status);
CREATE INDEX idx_attendance_event_waitlist ON attendance (event_id, created_at) WHERE status = 'waitlisted';

CREATE INDEX idx_tasks_event ON tasks (event_id);
CREATE INDEX idx_tasks_assignee ON tasks (assigned_to);
CREATE INDEX idx_tasks_status ON tasks (status);
CREATE INDEX idx_tasks_created ON tasks (created_at DESC, task_id) WHERE is_deleted = FALSE;
CREATE INDEX idx_tasks_assignee_status ON tasks (assigned_to, status) WHERE is_deleted = FALSE;
CREATE INDEX idx_tasks_public ON tasks (created_at DESC, task_id) WHERE is_deleted = FALSE AND is_public = TRUE;

CREATE INDEX idx_certificates_user ON certificates (user_id, issued_at DESC, certificate_id DESC);
CREATE INDEX idx_certificates_event ON certificates (event_id) WHERE event_id IS NOT NULL;
CREATE INDEX idx_certificates_task ON certificates (task_id) WHERE task_id IS NOT NULL;
CREATE INDEX idx_certificates_active_type ON certificates (type) WHERE revoked_at IS NULL;

CREATE INDEX idx_event_timeline_event ON event_timeline (event_id, timestamp DESC, log_id DESC);
CREATE INDEX idx_event_timeline_recent ON event_timeline (timestamp DESC, log_id DESC);
CREATE INDEX idx_event_timeline_hourly ON event_timeline (event_id, action, timestamp DESC);
CREATE INDEX idx_event_timeline_feed ON event_timeline (timestamp DESC, log_id DESC)
    WHERE action IN ('Event Published', 'Event Completed', 'Event Cancelled') OR action LIKE 'Earned the %';
CREATE INDEX idx_task_timeline_task ON task_timeline (task_id, timestamp DESC, log_id DESC);

CREATE INDEX idx_gallery_posts_created_id ON gallery_posts (created_at DESC, post_id);
