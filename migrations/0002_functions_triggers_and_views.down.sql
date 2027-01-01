-- Removes all views, triggers, and PL/pgSQL functions added by migration 0002.

DROP VIEW IF EXISTS volunteer_dashboard_stats CASCADE;
DROP VIEW IF EXISTS volunteer_totals CASCADE;

DROP TRIGGER IF EXISTS trigger_evaluate_task_badges ON tasks;
DROP TRIGGER IF EXISTS trigger_task_master ON tasks;
DROP TRIGGER IF EXISTS trigger_task_certificates ON tasks;
DROP TRIGGER IF EXISTS trigger_evaluate_badges ON attendance;
DROP TRIGGER IF EXISTS trigger_attendance_master ON attendance;
DROP TRIGGER IF EXISTS trigger_attendance_certificates ON attendance;
DROP TRIGGER IF EXISTS trigger_calculate_hours ON attendance;
DROP TRIGGER IF EXISTS trigger_event_deleted_master ON events;
DROP TRIGGER IF EXISTS trigger_event_certificates ON events;
DROP TRIGGER IF EXISTS trigger_event_completed_at ON events;
DROP TRIGGER IF EXISTS set_timestamp_tasks ON tasks;
DROP TRIGGER IF EXISTS set_timestamp_events ON events;
DROP TRIGGER IF EXISTS set_timestamp_users ON users;

DROP FUNCTION IF EXISTS trigger_evaluate_badges_func() CASCADE;
DROP FUNCTION IF EXISTS event_deleted_master() CASCADE;
DROP FUNCTION IF EXISTS task_changed_master() CASCADE;
DROP FUNCTION IF EXISTS attendance_changed_master() CASCADE;
DROP FUNCTION IF EXISTS sync_master_certificate(UUID) CASCADE;
DROP FUNCTION IF EXISTS task_changed_certificates() CASCADE;
DROP FUNCTION IF EXISTS attendance_changed_certificates() CASCADE;
DROP FUNCTION IF EXISTS event_completed_certificates() CASCADE;
DROP FUNCTION IF EXISTS sync_event_certificates(UUID, UUID) CASCADE;
DROP FUNCTION IF EXISTS certificate_text(certificate_type, event_category, TEXT, NUMERIC) CASCADE;
DROP FUNCTION IF EXISTS html_escape(TEXT) CASCADE;
DROP FUNCTION IF EXISTS calculate_attendance_hours() CASCADE;
DROP FUNCTION IF EXISTS set_event_completed_at() CASCADE;
DROP FUNCTION IF EXISTS update_modified_column() CASCADE;
