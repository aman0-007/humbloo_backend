# Chembur Samithi Seva - Database Schema Documentation

This document outlines the PostgreSQL database architecture for the Chembur Samithi Seva Management System, split across four SQL migration files:
- `migrations/0001_schema_and_indexes.up.sql` — extension, ENUM types, tables, constraints, and indexes
- `migrations/0002_functions_triggers_and_views.up.sql` — PL/pgSQL functions, triggers, and views
- `migrations/0003_seed_data.up.sql` — certificate templates, ranks, and badges
- `migrations/0004_rank_names.up.sql` — the names of the ranks
- `migrations/0005_remove_old_program_name.up.sql` — badge and certificate texts without the old program name

Docker runs all of them automatically in order before starting the API.

## 1. Custom ENUM Types

| ENUM Name | Values |
| :--- | :--- |
| **`user_role`** | `admin`, `volunteer` |
| **`attendance_status`** | `registered`, `withdrawn`, `present`, `absent`, `waitlisted` |
| **`event_lifecycle_status`** | `draft`, `published`, `completed`, `cancelled`, `archived` |
| **`task_status`** | `assigned`, `in_progress`, `pending_verification`, `completed`, `cancelled` |
| **`badge_metric`** | `hours`, `events_count` |
| **`certificate_type`** | `event`, `master`, `task` |
| **`blood_group_type`** | `A+`, `A-`, `B+`, `B-`, `AB+`, `AB-`, `O+`, `O-` |
| **`event_category`** | `Teaching & Mentorship`, `Tech & Development`, `Media & Photography`, `Content & Design`, `Wall Painting`, `Core & Planning`, `Other` |

---

## 2. Core Entity Tables

### `users`
Stores all admins and volunteers.
* **Primary Key:** `user_id` (UUID)
* **Account Fields:** `role`, `admin_level` (`'full'` | `'coordinator'`, `chk_admin_level`), `token_version`, `email_verified_at`, `first_name`, `last_name`, `email` (unique regardless of case, `idx_users_email_lower_unique`), `password_hash`, `phone_number` (unique by its digits, `idx_users_phone_digits_unique`)
* **Demographics & Contact:** `date_of_birth`, `gender`, `blood_group`, `residential_address`, `city` (default `'Mumbai'`), `state` (default `'Maharashtra'`), `pincode`, `emergency_contact_name`, `emergency_contact_relation`, `emergency_contact_number`, `medical_conditions`
* **Details:** `education_level`, `college_name`, `profession` (`chk_college_or_profession` requires at least one)
* **Arrays:** `skills`, `languages_spoken`, `interested_activities`
* **Lifecycle:** `is_active`, `created_at`, `updated_at`, `deleted_at`, `deleted_by` (`-> users`)

### `events`
Stores physical and virtual events/activities.
* **Primary Key:** `event_id` (UUID)
* **Foreign Keys:** `created_by` (`-> users`, `ON DELETE SET NULL`), `deleted_by` (`-> users`)
* **Key Fields:** `title`, `description`, `category`, `status`, `event_date`, `start_time`, `end_time`, `registration_deadline`, `registration_open` (legacy flag; API computes availability dynamically), `completed_at` (preserved across archiving)
* **Logistics:** `location_name`, `location_address` (`NOT NULL`), `google_maps_link`, `contact_person_name`, `contact_person_phone`, `volunteers_needed` (`> 0`), `min_volunteers` (default `1`), `max_volunteers`
* **Constraints:** `chk_volunteer_limits`, `chk_time_order`, `chk_registration_deadline` (compared in `Asia/Kolkata`)
* **Lifecycle:** `is_deleted`, `deleted_at`, `deleted_by`, `created_at`, `updated_at`

### `attendance`
Links volunteers to events.
* **Primary Key:** `attendance_id` (UUID)
* **Foreign Keys:** `event_id` (`ON DELETE CASCADE`), `volunteer_id` (`-> users`, `ON DELETE CASCADE`), `marked_by` (`-> users`, `ON DELETE SET NULL`)
* **Key Fields:** `status`, `check_in_time`, `check_out_time`, `hours_logged` (`NUMERIC(5,2)`, `>= 0`), `feedback` (unused), `admin_remarks`, `created_at`
* **Constraints:** `unique_volunteer_per_event`, `chk_checkout_after_checkin`, `hours_logged >= 0`

### `event_timeline`
Audit log for event actions and badge awards.
* **Primary Key:** `log_id` (UUID)
* **Fields:** `event_id` (nullable for badges earned on standalone tasks), `user_id` (`ON DELETE SET NULL`), `action`, `timestamp`

### `schema_migrations`
Created and managed by the migration runner (`src/config/migrations.js`), not by a migration file: `version` (PK), `name`, `checksum`, `applied_at`.

---

## 3. Task Management System

### `tasks`
Tracks operational and remote work assigned to a user (volunteer or admin).
* **Primary Key:** `task_id` (UUID)
* **Foreign Keys:** `event_id` (optional, `ON DELETE CASCADE`), `created_by` (`ON DELETE SET NULL`), `assigned_to` (`NOT NULL`, `ON DELETE CASCADE`), `deleted_by` (`-> users`)
* **Key Fields:** `title`, `description`, `deadline`, `status`, `is_public` (default `TRUE`), `volunteer_remarks`, `admin_remarks`, `hours_awarded` (`NUMERIC(5,2)`, `>= 0`)
* **Lifecycle:** `is_deleted`, `deleted_at`, `deleted_by`, `created_at`, `updated_at`

### `task_timeline`
Audit log for task updates: `log_id` (UUID PK), `task_id` (`ON DELETE CASCADE`), `user_id` (`ON DELETE SET NULL`), `action`, `timestamp`.

---

## 4. Gamification & Certificates

### `certificate_templates`
Stores HTML description templates with `{{title}}` / `{{hours}}` placeholders: `template_id` (UUID PK), `cert_type`, `event_category` (nullable for `task`/`master`), `template_text`. Uniqueness is enforced by `idx_certificate_templates_category_unique` (non-null category) and `idx_certificate_templates_default_unique` (null category).

### `certificates`
Verifiable credentials for event completion, task completion, and the 60-hour master milestone.
* **Primary Key:** `certificate_id` (UUID)
* **Foreign Keys:** `user_id` (`ON DELETE CASCADE`), `event_id` (optional, `ON DELETE CASCADE`), `task_id` (optional, `ON DELETE CASCADE`)
* **Key Fields:** `type`, `hours_credited` (`NUMERIC(7,2)`, `>= 0`), `description` (HTML-escaped), `issued_at`, `revoked_at`
* **Constraints / Unique Indexes:** `unique_event_certificate`, `unique_task_certificate`, `chk_certificate_target` (enforces `master`/`event`/`task` target columns), `idx_certificates_master_unique`

### `ranks`
Seniority tiers based on total hours: `rank_id`, `name` (unique), `min_hours` (unique via `idx_ranks_min_hours_unique`), `icon_name`, `color_hex`, `created_at`.  
Ranks: `New Friend` (0), `Helping Hand` (15), `Steady Light` (30), `Warm Heart` (45), `Torchbearer` (60), `Community Pillar` (80), `Living Example` (100). The app knows them by their hours.

### `badges`
Achievement rules: `badge_id`, `name` (unique), `description`, `icon_name`, `target_category` (nullable), `criteria_metric` (`hours` | `events_count`), `criteria_value`, `is_active`, `created_at`.  
Seeded badges include `The First Brick`, `Halfway There!`, `The Finisher`, `SME Buddy`, `Digital Builder`, `Code Ninja`, `Century Club`, etc.

### `user_badges`
Composite PK `(user_id, badge_id)` with `awarded_at`.

---

## 5. Views

1. **`credited_activities`**: the single definition of what counts towards hours, ranks, badges and the master certificate. One row per attendance (`present`, `hours_logged > 0`, event not deleted or already completed) and per completed task that was not deleted: `user_id`, `source` (`event` | `task`), `event_id`, `category`, `hours`.
2. **`volunteer_totals`**: sums `credited_activities` per volunteer. Computes `total_activities_attended`, `total_hours_logged`, `current_rank`, `current_rank_icon`, `current_rank_color`, and `next_rank_hours` using `LATERAL` joins against `ranks` (no badge JSON aggregation). Used by leaderboards, volunteer lists/details, rank distribution, and top volunteers.
3. **`volunteer_dashboard_stats`**: builds on `volunteer_totals` and adds aggregated `earned_badges` JSON for the volunteer dashboard.

---

## 6. Functions & Triggers

Helper functions: `html_escape(TEXT)`, `certificate_text(...)`, `sync_event_certificates(event_id, user_id)`, `sync_master_certificate(user_id)`, `sync_badges(user_id, event_id)`, `sync_volunteer_awards(user_id, event_id)` (master certificate and badges, one transaction at a time per volunteer), `lock_event_awards(event_id)` (locks all volunteers of an event in a fixed order; call it before changing many attendance rows). All three certificate types preserve `issued_at` while active and refresh `issued_at` only when re-issuing after revocation.

| Event / Change | Trigger | Effect |
| :--- | :--- | :--- |
| `users` / `events` / `tasks` update | `set_timestamp_users`, `set_timestamp_events`, `set_timestamp_tasks` | Updates `updated_at` |
| `attendance` insert or time update | `trigger_calculate_hours` (`BEFORE`) | Calculates `hours_logged` rounded to 0.5h (skipped when `sevalog.manual_hours = 'on'`) |
| `events` status insert/update | `trigger_event_completed_at` (`BEFORE`) | Sets `completed_at` once when transitioning to `completed` |
| `events` update of `status`, `is_deleted` or `category` | `trigger_event_changed` | On completion issues event certificates for present volunteers with `hours_logged > 0`; on deletion or a new category recalculates master certificates and badges |
| `attendance` insert/update/delete | `trigger_attendance_changed` | Keeps the event certificate in sync after completion, and the master certificate (60 hours) and badges at any time. Badges that are no longer reached are taken back |
| `tasks` insert/update (`status`, `hours_awarded`, `is_deleted`, `assigned_to`, `title`) | `trigger_task_certificates` | Issues, updates, reassigns, or revokes task certificate (`status = 'completed'`, not deleted, `hours_awarded > 0`) |
| `tasks` insert/update/delete | `trigger_task_awards` | Recalculates the master certificate and badges of the old and new assignee |

---

## 7. Key Indexes

- **Users:** `idx_users_email_lower_unique`, `idx_users_phone_digits_unique` (partial `phone_number IS NOT NULL`), `idx_users_role_active_created`, `idx_users_city_norm`, `idx_users_college_norm`
- **Events:** `idx_events_status`, `idx_events_date_start` (partial `is_deleted = FALSE`)
- **Attendance:** `unique_volunteer_per_event`, `idx_attendance_event_status`, `idx_attendance_volunteer_status`, `idx_attendance_event_waitlist` (partial `status = 'waitlisted'`)
- **Tasks:** `idx_tasks_event`, `idx_tasks_status`, `idx_tasks_created`, `idx_tasks_assignee_status`, `idx_tasks_public`
- **Certificates / Ranks / Templates:** `idx_certificates_user` (`user_id, issued_at DESC, certificate_id DESC`), `idx_certificates_event`, `idx_certificates_task`, `idx_certificates_active_type`, `idx_certificates_master_unique`, `idx_certificate_templates_category_unique`, `idx_certificate_templates_default_unique`, `idx_ranks_min_hours_unique`
- **Timelines:** `idx_event_timeline_event`, `idx_event_timeline_recent`, `idx_event_timeline_hourly`, `idx_event_timeline_feed`, `idx_task_timeline_task`
