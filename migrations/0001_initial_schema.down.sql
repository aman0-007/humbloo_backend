-- Removes every view, trigger, function, table and enum type of the application.
-- ALL DATA IS LOST. The database itself and pgcrypto extension are kept.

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

DROP TABLE IF EXISTS gallery_posts CASCADE;
DROP TABLE IF EXISTS user_badges CASCADE;
DROP TABLE IF EXISTS badges CASCADE;
DROP TABLE IF EXISTS ranks CASCADE;
DROP TABLE IF EXISTS certificates CASCADE;
DROP TABLE IF EXISTS certificate_templates CASCADE;
DROP TABLE IF EXISTS task_timeline CASCADE;
DROP TABLE IF EXISTS tasks CASCADE;
DROP TABLE IF EXISTS event_timeline CASCADE;
DROP TABLE IF EXISTS attendance CASCADE;
DROP TABLE IF EXISTS events CASCADE;
DROP TABLE IF EXISTS users CASCADE;

DROP TYPE IF EXISTS event_category CASCADE;
DROP TYPE IF EXISTS certificate_type CASCADE;
DROP TYPE IF EXISTS badge_metric CASCADE;
DROP TYPE IF EXISTS task_status CASCADE;
DROP TYPE IF EXISTS event_lifecycle_status CASCADE;
DROP TYPE IF EXISTS blood_group_type CASCADE;
DROP TYPE IF EXISTS attendance_status CASCADE;
DROP TYPE IF EXISTS user_role CASCADE;
