-- Removes all views, triggers, and PL/pgSQL functions added by migration 0002.

DROP VIEW volunteer_dashboard_stats;
DROP VIEW volunteer_totals;

DROP TRIGGER trigger_task_awards ON tasks;
DROP TRIGGER trigger_task_certificates ON tasks;
DROP TRIGGER trigger_attendance_changed ON attendance;
DROP TRIGGER trigger_calculate_hours ON attendance;
DROP TRIGGER trigger_event_changed ON events;
DROP TRIGGER trigger_event_completed_at ON events;
DROP TRIGGER set_timestamp_tasks ON tasks;
DROP TRIGGER set_timestamp_events ON events;
DROP TRIGGER set_timestamp_users ON users;

DROP FUNCTION task_changed_awards();
DROP FUNCTION event_changed();
DROP FUNCTION attendance_changed();
DROP FUNCTION sync_volunteer_awards(UUID, UUID);
DROP FUNCTION sync_badges(UUID, UUID);
DROP FUNCTION sync_master_certificate(UUID);
DROP FUNCTION lock_event_awards(UUID);
DROP FUNCTION lock_volunteer_awards(UUID);
DROP VIEW credited_activities;
DROP FUNCTION task_changed_certificates();
DROP FUNCTION sync_event_certificates(UUID, UUID);
DROP FUNCTION certificate_text(certificate_type, event_category, TEXT, NUMERIC);
DROP FUNCTION html_escape(TEXT);
DROP FUNCTION calculate_attendance_hours();
DROP FUNCTION set_event_completed_at();
DROP FUNCTION update_modified_column();
