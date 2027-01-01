-- =====================================================
-- 0001: CORE SCHEMA (Extensions, ENUMs, Tables, Constraints, Indexes)
-- =====================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. ENUM TYPES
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

-- 2. CORE TABLES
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

-- 3. TASK TABLES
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

-- 4. CERTIFICATES & TEMPLATES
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
    CONSTRAINT unique_task_certificate UNIQUE (user_id, task_id),
    CONSTRAINT chk_certificate_target CHECK (
        (type = 'master' AND event_id IS NULL AND task_id IS NULL)
        OR (type = 'event' AND event_id IS NOT NULL AND task_id IS NULL)
        OR (type = 'task' AND task_id IS NOT NULL AND event_id IS NULL)
    )
);

-- 5. GAMIFICATION & GALLERY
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

-- 6. UNIQUE CONSTRAINTS & PERFORMANCE INDEXES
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
