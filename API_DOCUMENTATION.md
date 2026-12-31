# Chembur Samithi Seva – Complete Backend API Reference

> Reference manual covering all **60 router API endpoints** grouped by audience (**Public**, **Auth**, **Volunteer**, and **Admin**).
> Generated automatically from `docs/openapi/*.yaml`.

---

## Table of Contents
1. [Global Architectural Conventions](#1-global-architectural-conventions)
2. [Public Endpoints (Guest / Unauthenticated)](#2-public-endpoints-guest--unauthenticated) (8 endpoints)
3. [Authentication & Session Endpoints](#3-authentication--session-endpoints) (9 endpoints)
4. [Volunteer Portal Endpoints (Role: volunteer)](#4-volunteer-portal-endpoints-role-volunteer) (15 endpoints)
5. [Admin Management Endpoints (Role: admin)](#5-admin-management-endpoints-role-admin) (28 endpoints)
6. [Response Codes & Standard Error Matrix](#6-response-codes--standard-error-matrix)

---

## 1. Global Architectural Conventions

### 1.1 Base URLs & Operational Endpoints
- **API Base Path**: `/api`
- **Interactive Swagger UI**: `/api/api-docs` (also mounted at `/api-docs`; `/` and `/api` redirect to `/api/api-docs`)
- **OpenAPI Specification**: `/api/openapi.json`
- **Health / Readiness**: `GET /api/health` (`/health`), `GET /api/ready` (`/ready`)
- **Default JSON body limit**: `100kb` (`3mb` on `POST /api/admin/gallery`)

### 1.2 Authentication (Bearer Token or Session Cookie)
Protected endpoints accept either:
- **Bearer token**: `Authorization: Bearer <JWT_TOKEN>`
- **HttpOnly session cookie**: `sevalog_session` (set by `register`, `login`, and `change-password`). For cookie-authenticated non-GET/HEAD requests, the `Origin` header must match the configured frontend/host.

### 1.3 Uniform Envelope Schema

#### Standard Success Response (`200 OK`, `201 Created`)
```json
{
  "success": true,
  "message": "Action completed successfully.",
  "data": { ... }
}
```
Exceptions: `GET /api/volunteer/events` adds top-level `count`; certificate verification/download add top-level `status: "Valid"`; `GET /api/public/gallery/{id}/image` returns raw image bytes.

#### Standard Error Response (`400`, `401`, `403`, `404`, `409`, `410`, `413`, `415`, `429`, `500`, `503`)
```json
{
  "success": false,
  "code": "MACHINE_READABLE_CODE",
  "message": "Specific error explanation."
}
```
Validation errors also include an `errors` array describing each invalid field.

---

## 2. Public Endpoints (Guest / Unauthenticated)

*Access Requirement: Open to unauthenticated clients. Rate limited per IP.*

### `GET /api/public/latest-event`

**Summary**: Fetch the next upcoming event

**Description**: Retrieves the single most immediate upcoming or ongoing event that is published. Returns null if no upcoming events are scheduled.

- **Authentication**: None (Public)
- **URL / Query Parameters**: None
- **Request Body**: None
- **Expected HTTP Status Codes**:
  - **`200`**: Successfully retrieved the latest event (or null if none scheduled)
  - **`500`**: Server error

---

### `GET /api/public/events`

**Summary**: Fetch all upcoming public events

**Description**: Retrieves a paginated list of all published upcoming and ongoing events.

- **Authentication**: None (Public)
- **URL / Query Parameters**:
  - `period` (In: `query`, Type: `string` *(Optional)* [default: `"upcoming"`, Allowed: `upcoming`, `past`]) — No description
  - `limit` (In: `query`, Type: `integer` *(Optional)*) — No description
  - `offset` (In: `query`, Type: `integer` *(Optional)*) — No description
- **Request Body**: None
- **Expected HTTP Status Codes**:
  - **`200`**: A paginated list of upcoming events
  - **`500`**: Server error

---

### `GET /api/public/events/{id}`

**Summary**: Get full details of a specific event

**Description**: Retrieves complete details for a single published event based on its UUID.

- **Authentication**: None (Public)
- **URL / Query Parameters**:
  - `id` (In: `path`, Type: `string` *(Required)* [format: `uuid`]) — The unique identifier of the event
- **Request Body**: None
- **Expected HTTP Status Codes**:
  - **`200`**: Event details retrieved successfully
  - **`400`**: Invalid event ID format (must be a valid UUID)
  - **`404`**: Event not found or unavailable
  - **`500`**: Server error

---

### `GET /api/public/verify-certificate/{id}`

**Summary**: Verify a certificate

**Description**: Open endpoint for third parties (schools, universities, employers, recruiters) to verify a certificate UUID without requiring authentication. Supports event, task, and 60-hour master certificates. Response includes top-level status "Valid" and hours as a numeric string.

- **Authentication**: None (Public)
- **URL / Query Parameters**:
  - `id` (In: `path`, Type: `string` *(Required)* [format: `uuid`]) — The unique certificate UUID
- **Request Body**: None
- **Expected HTTP Status Codes**:
  - **`200`**: Certificate details (with top-level status "Valid")
  - **`400`**: Validation error
  - **`404`**: Not found (CERTIFICATE_NOT_FOUND)
  - **`410`**: Certificate has been revoked (CERTIFICATE_REVOKED)

---

### `GET /api/public/verify-certificate/{id}/download`

**Summary**: Download public certificate rendering data

**Description**: Unauthenticated endpoint for volunteers, recruiters, employers, and universities to fetch complete certificate data (volunteer name, event title, date, issued timestamp, accredited hours, and description) for rendering on HTML5 canvas or downloading as PDF. Response includes top-level status "Valid" and hours_credited as a numeric string.

- **Authentication**: None (Public)
- **URL / Query Parameters**:
  - `id` (In: `path`, Type: `string` *(Required)* [format: `uuid`]) — The unique certificate UUID
- **Request Body**: None
- **Expected HTTP Status Codes**:
  - **`200`**: Certificate details (with top-level status "Valid")
  - **`400`**: Validation error
  - **`404`**: Not found (CERTIFICATE_NOT_FOUND)
  - **`410`**: Certificate has been revoked (CERTIFICATE_REVOKED)

---

### `GET /api/public/impact-stats`

**Summary**: Retrieve comprehensive public impact metrics

**Description**: Provides public-facing metrics and statistics covering total verified seva hours, volunteer headcount, activity completions, certificate awards, badge milestones, category impact breakdown, and rank tier distributions.

- **Authentication**: None (Public)
- **URL / Query Parameters**: None
- **Request Body**: None
- **Expected HTTP Status Codes**:
  - **`200`**: Successfully retrieved public impact metrics
  - **`500`**: Internal Server Error / Database computation failure
  - **`503`**: Service Unavailable / Database maintenance or connection timeout

---

### `GET /api/public/gallery`

**Summary**: List community gallery posts

- **Authentication**: None (Public)
- **URL / Query Parameters**:
  - `limit` (In: `query`, Type: `integer` *(Optional)* [default: `12`, min: `1`, max: `60`]) — No description
  - `offset` (In: `query`, Type: `integer` *(Optional)* [default: `0`, min: `0`]) — No description
- **Request Body**: None
- **Expected HTTP Status Codes**:
  - **`200`**: Posts, newest first. image_path is relative to the API base URL.

---

### `GET /api/public/gallery/{id}/image`

**Summary**: Get the image of a gallery post

- **Authentication**: None (Public)
- **URL / Query Parameters**:
  - `id` (In: `path`, Type: `string` *(Required)* [format: `uuid`]) — No description
- **Request Body**: None
- **Expected HTTP Status Codes**:
  - **`200`**: The image
  - **`304`**: Not Modified (ETag matched)
  - **`400`**: Invalid gallery post ID format
  - **`404`**: Not found

---

## 3. Authentication & Session Endpoints

*Access Requirement: Onboarding, session management, email verification, and password recovery.*

### `POST /api/auth/register`

**Summary**: Register a new volunteer

**Description**: Creates a volunteer. Either collegeName or profession is required; all other profile fields are optional.

- **Authentication**: None (Public)
- **Content-Type**: `application/json`
- **URL / Query Parameters**: None
- **JSON Request Body Parameters**:
  - `firstName` (`string` *(Required)*)
  - `lastName` (`string` *(Required)*)
  - `dateOfBirth` (`string` *(Optional)* [nullable, format: `date`])
  - `gender` (`string` *(Optional)*)
  - `bloodGroup` (`string` *(Optional)* [Allowed: `A+`, `A-`, `B+`, `B-`, `AB+`, `AB-`, `O+`, `O-`])
  - `residentialAddress` (`string` *(Optional)*)
  - `city` (`string` *(Optional)*)
  - `state` (`string` *(Optional)*)
  - `pincode` (`string` *(Optional)*)
  - `emergencyContactName` (`string` *(Optional)*)
  - `emergencyContactRelation` (`string` *(Optional)*)
  - `emergencyContactNumber` (`string` *(Optional)*)
  - `medicalConditions` (`string` *(Optional)*)
  - `educationLevel` (`string` *(Optional)*)
  - `collegeName` (`string` *(Optional)*)
  - `profession` (`string` *(Optional)*)
  - `skills` (`array<string>` *(Optional)*)
  - `languagesSpoken` (`array<string>` *(Optional)*)
  - `interestedActivities` (`array<string>` *(Optional)*)
  - `email` (`string` *(Required)* [format: `email`])
  - `password` (`string` *(Required)* [minLength: `8`, maxLength: `72`]) — At least 8 characters and at most 72 UTF-8 bytes.
  - `phoneNumber` (`string` *(Optional)* [nullable])
- **Expected HTTP Status Codes**:
  - **`201`**: Account created; sets sevalog_session cookie and returns token and user
  - **`400`**: Validation error
  - **`409`**: Conflict with an existing record
  - **`429`**: Too many attempts

---

### `POST /api/auth/login`

**Summary**: User login

**Description**: Authenticates a user, sets the HttpOnly sevalog_session cookie, and returns a JWT token and user summary.

- **Authentication**: None (Public)
- **Content-Type**: `application/json`
- **URL / Query Parameters**: None
- **JSON Request Body Parameters**:
  - `email` (`string` *(Required)* [minLength: `1`, maxLength: `255`])
  - `password` (`string` *(Required)* [minLength: `1`])
- **Expected HTTP Status Codes**:
  - **`200`**: Returns token and user, and sets sevalog_session cookie
  - **`400`**: Validation error
  - **`401`**: Invalid email or password (INVALID_CREDENTIALS)
  - **`429`**: Too many attempts

---

### `POST /api/auth/logout`

**Summary**: Clear the session cookie

**Description**: Checks Origin when a session cookie is attached without a Bearer header.

- **Authentication**: None (Public)
- **URL / Query Parameters**: None
- **Request Body**: None
- **Expected HTTP Status Codes**:
  - **`200`**: Signed out
  - **`403`**: Origin header rejected on cookie logout (ORIGIN_REJECTED)

---

### `POST /api/auth/verify-email`

**Summary**: Confirm an email address

**Description**: Takes the token from the link that is sent after registration (valid for 3 days).

- **Authentication**: None (Public)
- **Content-Type**: `application/json`
- **URL / Query Parameters**: None
- **JSON Request Body Parameters**:
  - `token` (`string` *(Required)* [minLength: `1`, maxLength: `2000`])
- **Expected HTTP Status Codes**:
  - **`200`**: Address confirmed
  - **`400`**: The link is invalid, expired or for an old address
  - **`429`**: Too many requests

---

### `POST /api/auth/resend-verification`

**Summary**: Send a new confirmation link

- **Authentication**: Bearer token or `sevalog_session` cookie (Authenticated User)
- **URL / Query Parameters**: None
- **Request Body**: None
- **Expected HTTP Status Codes**:
  - **`200`**: Link sent, or the address is already confirmed
  - **`401`**: Unauthorized
  - **`403`**: Origin rejected on cookie auth (ORIGIN_REJECTED)
  - **`404`**: User not found
  - **`429`**: Too many requests

---

### `PUT /api/auth/change-password`

**Summary**: Change user password

**Description**: Signs out all other sessions, refreshes the session cookie, and returns a new token.

- **Authentication**: Bearer token or `sevalog_session` cookie (Authenticated User)
- **Content-Type**: `application/json`
- **URL / Query Parameters**: None
- **JSON Request Body Parameters**:
  - `currentPassword` (`string` *(Required)* [minLength: `1`])
  - `newPassword` (`string` *(Required)* [minLength: `8`, maxLength: `72`]) — At least 8 characters and at most 72 UTF-8 bytes.
- **Expected HTTP Status Codes**:
  - **`200`**: Password changed, returns a new token and refreshes cookie
  - **`400`**: Validation error or incorrect current password
  - **`401`**: Not logged in, or session expired
  - **`403`**: Origin rejected on cookie auth (ORIGIN_REJECTED)
  - **`404`**: User not found

---

### `POST /api/auth/forgot-password`

**Summary**: Request a password reset link

**Description**: Always gives the same answer, whether or not the account exists.

- **Authentication**: None (Public)
- **Content-Type**: `application/json`
- **URL / Query Parameters**: None
- **JSON Request Body Parameters**:
  - `email` (`string` *(Required)* [format: `email`, maxLength: `255`])
- **Expected HTTP Status Codes**:
  - **`200`**: Reset link sent if the account exists
  - **`400`**: Validation error
  - **`429`**: Too many attempts

---

### `POST /api/auth/reset-password/{userId}/{token}`

**Summary**: Submit a new password

**Description**: Resets the user's password using the token received via email, signs out existing sessions, and marks the email address verified. Legacy alias `password` is also accepted for `newPassword`.

- **Authentication**: None (Public)
- **Content-Type**: `application/json`
- **URL / Query Parameters**:
  - `userId` (In: `path`, Type: `string` *(Required)* [format: `uuid`]) — The UUID of the user
  - `token` (In: `path`, Type: `string` *(Required)* [minLength: `1`, maxLength: `2000`]) — The temporary reset token
- **JSON Request Body Parameters**:
  - `newPassword` (`string` *(Required)* [minLength: `8`, maxLength: `72`]) — At least 8 characters and at most 72 UTF-8 bytes.
- **Expected HTTP Status Codes**:
  - **`200`**: Password reset
  - **`400`**: Validation error or invalid/expired reset link
  - **`429`**: Too many attempts

---

### `GET /api/auth/me`

**Summary**: Get current authenticated user session

**Description**: Validates the Bearer token or session cookie and returns the current user's profile, role, admin level, verification status, and account status.

- **Authentication**: Bearer token or `sevalog_session` cookie (Authenticated User)
- **URL / Query Parameters**: None
- **Request Body**: None
- **Expected HTTP Status Codes**:
  - **`200`**: Current user session retrieved successfully
  - **`401`**: Missing, invalid, expired, or revoked session token
  - **`404`**: User account not found or deactivated
  - **`500`**: Server error retrieving user session

---

## 4. Volunteer Portal Endpoints (Role: volunteer)

*Access Requirement: Requires a valid Bearer token or session cookie with role "volunteer".*

### `GET /api/volunteer/profile`

**Summary**: Get volunteer profile

**Description**: Retrieves the personal and biographical profile data of the currently logged-in volunteer.

- **Authentication**: Bearer token or `sevalog_session` cookie (Volunteer)
- **URL / Query Parameters**: None
- **Request Body**: None
- **Expected HTTP Status Codes**:
  - **`200`**: Profile data retrieved successfully
  - **`401`**: Unauthorized
  - **`404`**: Profile not found
  - **`500`**: Server error

---

### `PUT /api/volunteer/profile`

**Summary**: Update volunteer profile

**Description**: Fields that are left out are not changed. Empty fields are cleared.

- **Authentication**: Bearer token or `sevalog_session` cookie (Volunteer)
- **Content-Type**: `application/json`
- **URL / Query Parameters**: None
- **JSON Request Body Parameters**:
  - `firstName` (`string` *(Optional)*)
  - `lastName` (`string` *(Optional)*)
  - `dateOfBirth` (`string` *(Optional)* [nullable, format: `date`])
  - `gender` (`string` *(Optional)*)
  - `bloodGroup` (`string` *(Optional)* [Allowed: `A+`, `A-`, `B+`, `B-`, `AB+`, `AB-`, `O+`, `O-`])
  - `residentialAddress` (`string` *(Optional)*)
  - `city` (`string` *(Optional)*)
  - `state` (`string` *(Optional)*)
  - `pincode` (`string` *(Optional)*)
  - `emergencyContactName` (`string` *(Optional)*)
  - `emergencyContactRelation` (`string` *(Optional)*)
  - `emergencyContactNumber` (`string` *(Optional)*)
  - `medicalConditions` (`string` *(Optional)*)
  - `educationLevel` (`string` *(Optional)*)
  - `collegeName` (`string` *(Optional)*)
  - `profession` (`string` *(Optional)*)
  - `skills` (`array<string>` *(Optional)*)
  - `languagesSpoken` (`array<string>` *(Optional)*)
  - `interestedActivities` (`array<string>` *(Optional)*)
- **Expected HTTP Status Codes**:
  - **`200`**: Profile updated
  - **`400`**: Validation error
  - **`401`**: Not logged in, or session expired

---

### `GET /api/volunteer/dashboard`

**Summary**: Get volunteer dashboard metrics

**Description**: Retrieves impact stats, upcoming event commitments, and recent activity history.

- **Authentication**: Bearer token or `sevalog_session` cookie (Volunteer)
- **URL / Query Parameters**: None
- **Request Body**: None
- **Expected HTTP Status Codes**:
  - **`200`**: Dashboard data retrieved successfully
  - **`401`**: Unauthorized
  - **`500`**: Server error

---

### `GET /api/volunteer/feed`

**Summary**: Get community feed

**Description**: Retrieves the latest activities across the NGO (event completions, badge earnings).

- **Authentication**: Bearer token or `sevalog_session` cookie (Volunteer)
- **URL / Query Parameters**:
  - `limit` (In: `query`, Type: `integer` *(Optional)* [default: `15`, max: `100`]) — No description
- **Request Body**: None
- **Expected HTTP Status Codes**:
  - **`200`**: Feed retrieved successfully
  - **`401`**: Unauthorized
  - **`500`**: Server error

---

### `GET /api/volunteer/leaderboard`

**Summary**: Get community leaderboard

**Description**: Retrieves the top volunteers ranked by their total logged hours. Can be filtered globally, by city, or by college.

- **Authentication**: Bearer token or `sevalog_session` cookie (Volunteer)
- **URL / Query Parameters**:
  - `type` (In: `query`, Type: `string` *(Optional)* [default: `"global"`, Allowed: `global`, `city`, `college`]) — The grouping filter for the leaderboard
  - `limit` (In: `query`, Type: `integer` *(Optional)* [default: `10`]) — Maximum number of volunteers to return
- **Request Body**: None
- **Expected HTTP Status Codes**:
  - **`200`**: Leaderboard retrieved successfully
  - **`400`**: Invalid filter type provided
  - **`401`**: Unauthorized
  - **`500`**: Server error

---

### `GET /api/volunteer/events`

**Summary**: Browse available events for volunteers

**Description**: Fetches non-deleted published, completed, and cancelled events (plus archived events where the volunteer was present) along with the volunteer's registration status and top-level `count` (capped at 200).

- **Authentication**: Bearer token or `sevalog_session` cookie (Volunteer)
- **URL / Query Parameters**: None
- **Request Body**: None
- **Expected HTTP Status Codes**:
  - **`200`**: List of events retrieved successfully
  - **`401`**: Unauthorized
  - **`403`**: Forbidden (Volunteer role required)
  - **`500`**: Server error

---

### `POST /api/volunteer/events/{id}/register`

**Summary**: Register for an event

**Description**: Enrolls the logged-in volunteer into a published event (or waitlists them with status 200 when full), checking deadlines and email verification.

- **Authentication**: Bearer token or `sevalog_session` cookie (Volunteer, verified email required)
- **URL / Query Parameters**:
  - `id` (In: `path`, Type: `string` *(Required)* [format: `uuid`]) — Event UUID
- **Request Body**: None
- **Expected HTTP Status Codes**:
  - **`200`**: Registered, or waitlisted when event is at capacity
  - **`400`**: Deadline passed, event started/unavailable, already registered/waitlisted, or attendance already marked
  - **`401`**: Unauthorized
  - **`403`**: Volunteer role required, or email address not verified (EMAIL_NOT_VERIFIED)
  - **`404`**: Event not found
  - **`500`**: Server error

---

### `POST /api/volunteer/events/{id}/withdraw`

**Summary**: Withdraw registration from an event

**Description**: Cancels the volunteer's registration or waitlist place for a published event (registered cutoff 30 minutes before start; waitlisted cutoff at start).

- **Authentication**: Bearer token or `sevalog_session` cookie (Volunteer)
- **URL / Query Parameters**:
  - `id` (In: `path`, Type: `string` *(Required)* [format: `uuid`]) — Event UUID
- **Request Body**: None
- **Expected HTTP Status Codes**:
  - **`200`**: Successfully withdrawn
  - **`400`**: Not registered, already withdrawn, attendance already marked, non-published event, or past cutoff
  - **`401`**: Unauthorized
  - **`403`**: Forbidden (Volunteer role required)
  - **`404`**: Event not found
  - **`500`**: Server error

---

### `POST /api/volunteer/events/check-in`

**Summary**: Scan check-in QR code

**Description**: Verifies a short-lived dynamic QR token (available from 30 minutes before start until end) and marks the volunteer as present. Legacy body alias `qrToken` is also accepted.

- **Authentication**: Bearer token or `sevalog_session` cookie (Volunteer)
- **Content-Type**: `application/json`
- **URL / Query Parameters**: None
- **JSON Request Body Parameters**:
  - `token` (`string` *(Required)* [minLength: `1`, maxLength: `4000`]) — Content of the scanned QR code
- **Expected HTTP Status Codes**:
  - **`200`**: Success
  - **`400`**: Validation error or invalid/expired QR code
  - **`401`**: Not logged in, or session expired
  - **`403`**: Forbidden (Volunteer role required)
  - **`404`**: Event not found

---

### `POST /api/volunteer/events/check-out`

**Summary**: Scan checkout QR code

**Description**: Verifies a checkout QR token (valid from start until 2 hours after end) and records check-out time, triggering automated hour tracking. Legacy body alias `qrToken` is also accepted.

- **Authentication**: Bearer token or `sevalog_session` cookie (Volunteer)
- **Content-Type**: `application/json`
- **URL / Query Parameters**: None
- **JSON Request Body Parameters**:
  - `token` (`string` *(Required)* [minLength: `1`, maxLength: `4000`]) — Content of the scanned QR code
- **Expected HTTP Status Codes**:
  - **`200`**: Success
  - **`400`**: Validation error or invalid/expired QR code
  - **`401`**: Not logged in, or session expired
  - **`403`**: Forbidden (Volunteer role required)
  - **`404`**: Event not found

---

### `GET /api/volunteer/certificates`

**Summary**: List earned certificates

**Description**: Retrieves non-revoked event, task, and master certificates earned by this volunteer (up to 200).

- **Authentication**: Bearer token or `sevalog_session` cookie (Volunteer)
- **URL / Query Parameters**: None
- **Request Body**: None
- **Expected HTTP Status Codes**:
  - **`200`**: Certificates retrieved successfully
  - **`401`**: Unauthorized
  - **`403`**: Forbidden (Volunteer role required)
  - **`500`**: Server error

---

### `GET /api/volunteer/certificates/{id}/download`

**Summary**: Download certificate data

**Description**: Fetches JSON properties needed to render the certificate on the frontend HTML5 canvas.

- **Authentication**: Bearer token or `sevalog_session` cookie (Volunteer)
- **URL / Query Parameters**:
  - `id` (In: `path`, Type: `string` *(Required)* [format: `uuid`]) — Certificate UUID
- **Request Body**: None
- **Expected HTTP Status Codes**:
  - **`200`**: Certificate data retrieved successfully
  - **`400`**: Invalid certificate ID format
  - **`401`**: Unauthorized
  - **`403`**: Forbidden (Volunteer role required)
  - **`404`**: Certificate not found or access denied
  - **`500`**: Server error

---

### `GET /api/volunteer/tasks`

**Summary**: Get volunteer tasks

**Description**: Retrieves paginated tasks assigned to this volunteer as well as public tasks assigned to others (with private remarks hidden for non-assignees).

- **Authentication**: Bearer token or `sevalog_session` cookie (Volunteer)
- **URL / Query Parameters**:
  - `limit` (In: `query`, Type: `integer` *(Optional)* [default: `50`, min: `1`, max: `500`]) — Maximum number of tasks to return
  - `offset` (In: `query`, Type: `integer` *(Optional)* [default: `0`, min: `0`]) — Number of tasks to skip
- **Request Body**: None
- **Expected HTTP Status Codes**:
  - **`200`**: Tasks retrieved successfully with pagination metadata
  - **`401`**: Unauthorized
  - **`403`**: Forbidden (Volunteer role required)
  - **`500`**: Server error

---

### `PATCH /api/volunteer/tasks/{id}/progress`

**Summary**: Update task progress

**Description**: Allows the assigned volunteer to update progress (move to in_progress or pending_verification) and provide remarks.

- **Authentication**: Bearer token or `sevalog_session` cookie (Volunteer)
- **Content-Type**: `application/json`
- **URL / Query Parameters**:
  - `id` (In: `path`, Type: `string` *(Required)* [format: `uuid`]) — Task UUID
- **JSON Request Body Parameters**:
  - `status` (`string` *(Required)* [Allowed: `in_progress`, `pending_verification`])
  - `volunteer_remarks` (`string` *(Optional)* [nullable, maxLength: `2000`])
- **Expected HTTP Status Codes**:
  - **`200`**: Task updated successfully
  - **`400`**: Invalid status or task is already completed/cancelled
  - **`401`**: Unauthorized
  - **`403`**: Unauthorized (task not assigned to this volunteer)
  - **`404`**: Task not found
  - **`500`**: Server error

---

### `GET /api/volunteer/tasks/{id}`

**Summary**: Get task details

**Description**: Retrieves details and timeline history for a task assigned to this volunteer or marked public (private remarks are nulled for non-assignees).

- **Authentication**: Bearer token or `sevalog_session` cookie (Volunteer)
- **URL / Query Parameters**:
  - `id` (In: `path`, Type: `string` *(Required)* [format: `uuid`]) — Task UUID
- **Request Body**: None
- **Expected HTTP Status Codes**:
  - **`200`**: Task details retrieved successfully
  - **`400`**: Invalid task ID format
  - **`401`**: Unauthorized
  - **`403`**: Forbidden (Volunteer role required)
  - **`404`**: Task not found or private task assigned to another user
  - **`500`**: Server error

---

## 5. Admin Management Endpoints (Role: admin)

*Access Requirement: Requires a valid Bearer token or session cookie with role "admin" (some account routes require full admin).*

### `GET /api/admin/dashboard-stats`

**Summary**: Get admin dashboard data matrix

**Description**: Retrieves high-level global metrics, top volunteer leaderboards, upcoming events, and system timelines.

- **Authentication**: Bearer token or `sevalog_session` cookie (Admin)
- **URL / Query Parameters**: None
- **Request Body**: None
- **Expected HTTP Status Codes**:
  - **`200`**: Dashboard stats retrieved successfully
  - **`401`**: Unauthorized
  - **`403`**: Forbidden (Admin role required)
  - **`500`**: Server error

---

### `POST /api/admin/events`

**Summary**: Create a new system event

**Description**: Creates an event in 'draft' status with strict validation rules.

- **Authentication**: Bearer token or `sevalog_session` cookie (Admin)
- **Content-Type**: `application/json`
- **URL / Query Parameters**: None
- **JSON Request Body Parameters**:
  - `title` (`string` *(Required)* [maxLength: `200`])
  - `description` (`string` *(Optional)*)
  - `category` (`string` *(Optional)* [default: `"Other"`, Allowed: `Teaching & Mentorship`, `Tech & Development`, `Media & Photography`, `Content & Design`, `Wall Painting`, `Core & Planning`, `Other`])
  - `event_date` (`string` *(Required)* [format: `date`])
  - `start_time` (`string` *(Required)*)
  - `end_time` (`string` *(Required)*)
  - `location_name` (`string` *(Required)*)
  - `location_address` (`string` *(Required)*)
  - `google_maps_link` (`string` *(Optional)*)
  - `contact_person_name` (`string` *(Optional)*)
  - `contact_person_phone` (`string` *(Optional)*)
  - `volunteers_needed` (`integer` *(Required)*)
  - `min_volunteers` (`integer` *(Optional)*)
  - `max_volunteers` (`integer` *(Optional)* [nullable]) — Empty means no limit. Extra volunteers go to the waitlist.
  - `registration_deadline` (`string` *(Optional)* [nullable, format: `date-time`])
- **Expected HTTP Status Codes**:
  - **`201`**: Event created successfully
  - **`400`**: Validation error or missing fields
  - **`401`**: Unauthorized
  - **`403`**: Forbidden (Admin role required)
  - **`500`**: Server error

---

### `GET /api/admin/events`

**Summary**: List all admin events

**Description**: Retrieves a filtered, sorted, and paginated list of all events.

- **Authentication**: Bearer token or `sevalog_session` cookie (Admin)
- **URL / Query Parameters**:
  - `search` (In: `query`, Type: `string` *(Optional)*) — No description
  - `location` (In: `query`, Type: `string` *(Optional)*) — No description
  - `category` (In: `query`, Type: `string` *(Optional)* [Allowed: `Teaching & Mentorship`, `Tech & Development`, `Media & Photography`, `Content & Design`, `Wall Painting`, `Core & Planning`, `Other`]) — No description
  - `status` (In: `query`, Type: `string` *(Optional)* [Allowed: `draft`, `published`, `completed`, `cancelled`, `archived`, `upcoming`, `ongoing`]) — No description
  - `sortBy` (In: `query`, Type: `string` *(Optional)* [Allowed: `created`, `date`, `volunteers`, `status`]) — No description
  - `sortOrder` (In: `query`, Type: `string` *(Optional)* [Allowed: `ASC`, `DESC`]) — No description
  - `limit` (In: `query`, Type: `integer` *(Optional)*) — No description
  - `offset` (In: `query`, Type: `integer` *(Optional)*) — No description
- **Request Body**: None
- **Expected HTTP Status Codes**:
  - **`200`**: Events retrieved successfully
  - **`401`**: Unauthorized
  - **`403`**: Forbidden (Admin role required)
  - **`500`**: Server error

---

### `POST /api/admin/events/{id}/publish`

**Summary**: Publish a draft event

**Description**: Transitions a draft event to published status so volunteers can view and register.

- **Authentication**: Bearer token or `sevalog_session` cookie (Admin)
- **URL / Query Parameters**:
  - `id` (In: `path`, Type: `string` *(Required)* [format: `uuid`]) — Event UUID
- **Request Body**: None
- **Expected HTTP Status Codes**:
  - **`200`**: Event published successfully
  - **`400`**: Invalid status transition
  - **`401`**: Unauthorized
  - **`403`**: Forbidden (Admin role required)
  - **`404`**: Event not found
  - **`500`**: Server error

---

### `PUT /api/admin/events/{id}`

**Summary**: Update event details

**Description**: Only the fields that are sent are changed.

- **Authentication**: Bearer token or `sevalog_session` cookie (Admin)
- **Content-Type**: `application/json`
- **URL / Query Parameters**:
  - `id` (In: `path`, Type: `string` *(Required)* [format: `uuid`]) — Event UUID
- **JSON Request Body Parameters**:
  - `title` (`string` *(Optional)* [maxLength: `200`])
  - `description` (`string` *(Optional)*)
  - `category` (`string` *(Optional)* [Allowed: `Teaching & Mentorship`, `Tech & Development`, `Media & Photography`, `Content & Design`, `Wall Painting`, `Core & Planning`, `Other`])
  - `event_date` (`string` *(Optional)* [format: `date`])
  - `start_time` (`string` *(Optional)*)
  - `end_time` (`string` *(Optional)*)
  - `location_name` (`string` *(Optional)*)
  - `location_address` (`string` *(Optional)*)
  - `google_maps_link` (`string` *(Optional)* [nullable])
  - `contact_person_name` (`string` *(Optional)* [nullable])
  - `contact_person_phone` (`string` *(Optional)* [nullable])
  - `volunteers_needed` (`integer` *(Optional)* [min: `1`, max: `100000`])
  - `min_volunteers` (`integer` *(Optional)* [min: `1`, max: `100000`])
  - `max_volunteers` (`integer` *(Optional)* [nullable, min: `1`, max: `100000`]) — Empty string or null means no limit. Extra volunteers go to the waitlist.
  - `registration_deadline` (`string` *(Optional)* [nullable, format: `date-time`])
- **Expected HTTP Status Codes**:
  - **`200`**: Event updated successfully
  - **`400`**: Invalid status, past schedule/deadline, or invalid fields
  - **`401`**: Unauthorized
  - **`403`**: Forbidden (Admin role required)
  - **`404`**: Event not found
  - **`500`**: Server error

---

### `DELETE /api/admin/events/{id}`

**Summary**: Soft-delete an event

**Description**: Flags an event as deleted, withdraws active volunteers, and checks out any currently checked-in volunteers.

- **Authentication**: Bearer token or `sevalog_session` cookie (Admin)
- **URL / Query Parameters**:
  - `id` (In: `path`, Type: `string` *(Required)* [format: `uuid`]) — No description
- **Request Body**: None
- **Expected HTTP Status Codes**:
  - **`200`**: Event successfully removed
  - **`400`**: Invalid event ID format
  - **`401`**: Unauthorized
  - **`403`**: Forbidden (Admin role required)
  - **`404`**: Event not found
  - **`500`**: Server error

---

### `GET /api/admin/events/{id}`

**Summary**: Get single event detailed summary

**Description**: Pulls comprehensive event data including full roster and timeline audit logs (up to 200 entries).

- **Authentication**: Bearer token or `sevalog_session` cookie (Admin)
- **URL / Query Parameters**:
  - `id` (In: `path`, Type: `string` *(Required)* [format: `uuid`]) — No description
- **Request Body**: None
- **Expected HTTP Status Codes**:
  - **`200`**: Event details retrieved successfully
  - **`400`**: Invalid event ID format
  - **`401`**: Unauthorized
  - **`403`**: Forbidden (Admin role required)
  - **`404`**: Event not found
  - **`500`**: Server error

---

### `POST /api/admin/events/{id}/complete`

**Summary**: Complete an event

**Description**: Marks a published event as completed after its end time, flags registered volunteers as absent, withdraws waitlisted volunteers, and checks out remaining present volunteers at the scheduled end time.

- **Authentication**: Bearer token or `sevalog_session` cookie (Admin)
- **URL / Query Parameters**:
  - `id` (In: `path`, Type: `string` *(Required)* [format: `uuid`]) — No description
- **Request Body**: None
- **Expected HTTP Status Codes**:
  - **`200`**: Event completed successfully
  - **`400`**: Event not finished yet or invalid status
  - **`401`**: Unauthorized
  - **`403`**: Forbidden (Admin role required)
  - **`404`**: Event not found
  - **`500`**: Server error

---

### `POST /api/admin/events/{id}/cancel`

**Summary**: Cancel an event

**Description**: Cancels a draft or published event, withdraws registered/waitlisted/absent volunteers, and checks out remaining present volunteers.

- **Authentication**: Bearer token or `sevalog_session` cookie (Admin)
- **URL / Query Parameters**:
  - `id` (In: `path`, Type: `string` *(Required)* [format: `uuid`]) — No description
- **Request Body**: None
- **Expected HTTP Status Codes**:
  - **`200`**: Event cancelled successfully
  - **`400`**: Invalid status
  - **`401`**: Unauthorized
  - **`403`**: Forbidden (Admin role required)
  - **`404`**: Event not found
  - **`500`**: Server error

---

### `POST /api/admin/events/{id}/archive`

**Summary**: Archive an event

**Description**: Archives a completed or cancelled event.

- **Authentication**: Bearer token or `sevalog_session` cookie (Admin)
- **URL / Query Parameters**:
  - `id` (In: `path`, Type: `string` *(Required)* [format: `uuid`]) — No description
- **Request Body**: None
- **Expected HTTP Status Codes**:
  - **`200`**: Event archived successfully
  - **`400`**: Invalid status
  - **`401`**: Unauthorized
  - **`403`**: Forbidden (Admin role required)
  - **`404`**: Event not found
  - **`500`**: Server error

---

### `PATCH /api/admin/events/{id}/attendance/{registrationId}`

**Summary**: Update attendance by event ID and registration ID

**Description**: Only the fields that are sent are changed; a null time is cleared.

- **Authentication**: Bearer token or `sevalog_session` cookie (Admin)
- **Content-Type**: `application/json`
- **URL / Query Parameters**:
  - `id` (In: `path`, Type: `string` *(Required)* [format: `uuid`]) — No description
  - `registrationId` (In: `path`, Type: `string` *(Required)* [format: `uuid`]) — No description
- **JSON Request Body Parameters**:
  - `status` (`string` *(Optional)* [Allowed: `registered`, `withdrawn`, `present`, `absent`, `waitlisted`])
  - `check_in_time` (`string` *(Optional)* [nullable, format: `date-time`])
  - `check_out_time` (`string` *(Optional)* [nullable, format: `date-time`])
  - `hours_logged` (`number` *(Optional)* [min: `0`, max: `24`]) — Overrides the hours calculated from the times.
  - `admin_remarks` (`string` *(Optional)* [nullable, maxLength: `1000`])
- **Expected HTTP Status Codes**:
  - **`200`**: Attendance record updated successfully
  - **`400`**: Invalid UUID format, invalid status enum, or no update fields provided
  - **`401`**: Unauthorized
  - **`403`**: Forbidden (Admin privileges required)
  - **`404`**: Registration record not found for this event
  - **`500`**: Server error

---

### `PUT /api/admin/events/{id}/attendance`

**Summary**: Manual attendance override

**Description**: Allows admins to manually modify attendance statuses, override hours, or add remarks. Returns the updated attendance row in `data`.

- **Authentication**: Bearer token or `sevalog_session` cookie (Admin)
- **Content-Type**: `application/json`
- **URL / Query Parameters**:
  - `id` (In: `path`, Type: `string` *(Required)* [format: `uuid`]) — Event UUID
- **JSON Request Body Parameters**:
  - `volunteer_id` (`string` *(Required)* [format: `uuid`])
  - `status` (`string` *(Optional)* [Allowed: `registered`, `withdrawn`, `present`, `absent`, `waitlisted`])
  - `check_in_time` (`string` *(Optional)* [nullable, format: `date-time`])
  - `check_out_time` (`string` *(Optional)* [nullable, format: `date-time`])
  - `hours_logged` (`number` *(Optional)* [min: `0`, max: `24`]) — Overrides the hours calculated from the times.
  - `admin_remarks` (`string` *(Optional)* [nullable, maxLength: `1000`])
- **Expected HTTP Status Codes**:
  - **`200`**: Attendance updated successfully (returns updated record in `data`)
  - **`400`**: Invalid attendance parameters
  - **`401`**: Unauthorized
  - **`403`**: Forbidden (Admin privileges required)
  - **`404`**: Attendance record not found
  - **`500`**: Server error

---

### `GET /api/admin/volunteers`

**Summary**: List all registered volunteers

**Description**: Retrieves a paginated list of all volunteers with search, sorting, and filtering capabilities.

- **Authentication**: Bearer token or `sevalog_session` cookie (Admin)
- **URL / Query Parameters**:
  - `search` (In: `query`, Type: `string` *(Optional)* [maxLength: `200`]) — No description
  - `status` (In: `query`, Type: `string` *(Optional)* [Allowed: `active`, `inactive`]) — No description
  - `sortBy` (In: `query`, Type: `string` *(Optional)* [default: `"created"`, Allowed: `created`, `name`, `hours`]) — No description
  - `sortOrder` (In: `query`, Type: `string` *(Optional)* [default: `"DESC"`, Allowed: `ASC`, `DESC`]) — No description
  - `limit` (In: `query`, Type: `integer` *(Optional)* [default: `50`, min: `1`, max: `1000`]) — No description
  - `offset` (In: `query`, Type: `integer` *(Optional)* [default: `0`, min: `0`]) — No description
- **Request Body**: None
- **Expected HTTP Status Codes**:
  - **`200`**: Volunteers retrieved successfully
  - **`400`**: Invalid filter value
  - **`401`**: Unauthorized
  - **`403`**: Forbidden (Admin role required)
  - **`500`**: Server error

---

### `GET /api/admin/volunteers/{id}`

**Summary**: Get single volunteer profile & history

**Description**: Retrieves a specific volunteer's full biographical information and past event attendance history. Coordinators get null for health, birth, gender, address, pincode, and emergency fields, and `is_restricted` is true.

- **Authentication**: Bearer token or `sevalog_session` cookie (Admin)
- **URL / Query Parameters**:
  - `id` (In: `path`, Type: `string` *(Required)* [format: `uuid`]) — No description
- **Request Body**: None
- **Expected HTTP Status Codes**:
  - **`200`**: Volunteer profile retrieved successfully
  - **`400`**: Invalid UUID format
  - **`401`**: Unauthorized
  - **`403`**: Forbidden (Admin role required)
  - **`404`**: Volunteer not found
  - **`500`**: Server error

---

### `DELETE /api/admin/volunteers/{id}`

**Summary**: Deactivate a volunteer account

**Description**: Soft-deletes a volunteer account and automatically withdraws them from future commitments. Requires a full admin.

- **Authentication**: Bearer token or `sevalog_session` cookie (Full Admin required)
- **URL / Query Parameters**:
  - `id` (In: `path`, Type: `string` *(Required)* [format: `uuid`]) — No description
- **Request Body**: None
- **Expected HTTP Status Codes**:
  - **`200`**: Volunteer successfully deactivated
  - **`400`**: Invalid UUID format
  - **`401`**: Unauthorized
  - **`403`**: Forbidden (FULL_ADMIN_REQUIRED)
  - **`404`**: Volunteer not found
  - **`500`**: Server error

---

### `PATCH /api/admin/volunteers/{id}`

**Summary**: Correct name and contact details of a volunteer

**Description**: Requires a full admin. Changing the email address clears verification and sends a new confirmation link for active accounts.

- **Authentication**: Bearer token or `sevalog_session` cookie (Full Admin required)
- **Content-Type**: `application/json`
- **URL / Query Parameters**:
  - `id` (In: `path`, Type: `string` *(Required)* [format: `uuid`]) — No description
- **JSON Request Body Parameters**:
  - `firstName` (`string` *(Optional)* [minLength: `1`, maxLength: `50`])
  - `lastName` (`string` *(Optional)* [minLength: `1`, maxLength: `50`])
  - `email` (`string` *(Optional)* [format: `email`, maxLength: `255`])
  - `phoneNumber` (`string` *(Optional)* [nullable])
- **Expected HTTP Status Codes**:
  - **`200`**: Volunteer updated
  - **`400`**: Validation error
  - **`401`**: Not logged in, or session expired
  - **`403`**: Forbidden (FULL_ADMIN_REQUIRED)
  - **`404`**: Not found
  - **`409`**: Conflict with an existing record

---

### `POST /api/admin/tasks`

**Summary**: Create a new task

**Description**: Assigns a new task to a specific volunteer, optionally linking it to an event, deadline, and hours awarded.

- **Authentication**: Bearer token or `sevalog_session` cookie (Admin)
- **Content-Type**: `application/json`
- **URL / Query Parameters**: None
- **JSON Request Body Parameters**:
  - `title` (`string` *(Required)*)
  - `description` (`string` *(Optional)*)
  - `assigned_to` (`string` *(Required)* [format: `uuid`])
  - `event_id` (`string` *(Optional)* [nullable, format: `uuid`])
  - `deadline` (`string` *(Optional)* [nullable, format: `date-time`])
  - `is_public` (`boolean` *(Optional)*)
  - `hours_awarded` (`number` *(Optional)*)
- **Expected HTTP Status Codes**:
  - **`201`**: Task created successfully
  - **`400`**: Missing title/assignee, invalid deadline, or negative hours
  - **`401`**: Unauthorized
  - **`403`**: Forbidden (Admin role required)
  - **`500`**: Server error

---

### `GET /api/admin/tasks`

**Summary**: List all tasks

**Description**: Retrieves tasks with filtering by event, assignee, status, and pagination.

- **Authentication**: Bearer token or `sevalog_session` cookie (Admin)
- **URL / Query Parameters**:
  - `event_id` (In: `query`, Type: `string` *(Optional)* [format: `uuid`]) — Filter tasks by event UUID
  - `assigned_to` (In: `query`, Type: `string` *(Optional)* [format: `uuid`]) — Filter tasks by assigned volunteer UUID
  - `status` (In: `query`, Type: `string` *(Optional)* [Allowed: `assigned`, `in_progress`, `pending_verification`, `completed`, `cancelled`]) — Filter tasks by current status
  - `limit` (In: `query`, Type: `integer` *(Optional)* [default: `50`]) — Maximum number of tasks to return
  - `offset` (In: `query`, Type: `integer` *(Optional)* [default: `0`]) — Number of tasks to skip
- **Request Body**: None
- **Expected HTTP Status Codes**:
  - **`200`**: Tasks listed successfully
  - **`401`**: Unauthorized
  - **`403`**: Forbidden (Admin role required)
  - **`500`**: Server error

---

### `GET /api/admin/tasks/{id}`

**Summary**: Get task details and timeline

**Description**: Retrieves details of a specific task along with its full timeline history.

- **Authentication**: Bearer token or `sevalog_session` cookie (Admin)
- **URL / Query Parameters**:
  - `id` (In: `path`, Type: `string` *(Required)* [format: `uuid`]) — Task UUID
- **Request Body**: None
- **Expected HTTP Status Codes**:
  - **`200`**: Task details retrieved successfully
  - **`401`**: Unauthorized
  - **`403`**: Forbidden (Admin role required)
  - **`404`**: Task not found
  - **`500`**: Server error

---

### `PUT /api/admin/tasks/{id}`

**Summary**: Update task details

**Description**: Modifies details of a task (only allowed for task creator, before completion).

- **Authentication**: Bearer token or `sevalog_session` cookie (Admin)
- **Content-Type**: `application/json`
- **URL / Query Parameters**:
  - `id` (In: `path`, Type: `string` *(Required)* [format: `uuid`]) — Task UUID
- **JSON Request Body Parameters**:
  - `title` (`string` *(Optional)*)
  - `description` (`string` *(Optional)*)
  - `assigned_to` (`string` *(Optional)* [format: `uuid`])
  - `event_id` (`string` *(Optional)* [nullable, format: `uuid`])
  - `deadline` (`string` *(Optional)* [nullable, format: `date-time`])
  - `is_public` (`boolean` *(Optional)*)
  - `hours_awarded` (`number` *(Optional)*)
- **Expected HTTP Status Codes**:
  - **`200`**: Task updated successfully
  - **`400`**: Invalid status or reassignment not allowed
  - **`401`**: Unauthorized
  - **`403`**: Forbidden / Unauthorized (only task creator can modify)
  - **`404`**: Task not found
  - **`500`**: Server error

---

### `DELETE /api/admin/tasks/{id}`

**Summary**: Soft-delete a task

**Description**: Marks a task as deleted (only allowed for task creator).

- **Authentication**: Bearer token or `sevalog_session` cookie (Admin)
- **URL / Query Parameters**:
  - `id` (In: `path`, Type: `string` *(Required)* [format: `uuid`]) — Task UUID
- **Request Body**: None
- **Expected HTTP Status Codes**:
  - **`200`**: Task deleted successfully
  - **`401`**: Unauthorized
  - **`403`**: Forbidden / Unauthorized (only task creator can delete)
  - **`404`**: Task not found
  - **`500`**: Server error

---

### `PATCH /api/admin/tasks/{id}/status`

**Summary**: Update task status and award hours

**Description**: Allows the admin who created the task to update its status (assigned, in_progress, pending_verification, completed, cancelled), provide remarks, and award volunteer hours.

- **Authentication**: Bearer token or `sevalog_session` cookie (Admin)
- **Content-Type**: `application/json`
- **URL / Query Parameters**:
  - `id` (In: `path`, Type: `string` *(Required)* [format: `uuid`]) — Task UUID
- **JSON Request Body Parameters**:
  - `status` (`string` *(Required)* [Allowed: `assigned`, `in_progress`, `pending_verification`, `completed`, `cancelled`])
  - `admin_remarks` (`string` *(Optional)*)
  - `hours_awarded` (`number` *(Optional)*) — Only used when completing. Defaults to the hours set on the task.
- **Expected HTTP Status Codes**:
  - **`200`**: Task status updated successfully
  - **`400`**: Invalid status or invalid hours
  - **`401`**: Unauthorized
  - **`403`**: Forbidden / Unauthorized (only task creator can change status)
  - **`404`**: Task not found
  - **`500`**: Server error

---

### `PATCH /api/admin/tasks/{id}/progress`

**Summary**: Update assigned task progress (Admin assignee)

**Description**: Allows the assigned admin to mark a task as in_progress or pending_verification.

- **Authentication**: Bearer token or `sevalog_session` cookie (Admin)
- **Content-Type**: `application/json`
- **URL / Query Parameters**:
  - `id` (In: `path`, Type: `string` *(Required)* [format: `uuid`]) — Task UUID
- **JSON Request Body Parameters**:
  - `status` (`string` *(Required)* [Allowed: `in_progress`, `pending_verification`])
  - `volunteer_remarks` (`string` *(Optional)*)
- **Expected HTTP Status Codes**:
  - **`200`**: Progress updated successfully
  - **`400`**: Invalid status
  - **`401`**: Unauthorized
  - **`403`**: Forbidden / Unauthorized (only assigned user can update progress)
  - **`404`**: Task not found
  - **`500`**: Server error

---

### `GET /api/admin/events/{id}/qr-token`

**Summary**: Generate dynamic QR token

**Description**: Generates a short-lived JWT for check-in or check-out scanning.

- **Authentication**: Bearer token or `sevalog_session` cookie (Admin)
- **URL / Query Parameters**:
  - `id` (In: `path`, Type: `string` *(Required)* [format: `uuid`]) — No description
  - `type` (In: `query`, Type: `string` *(Optional)* [default: `"checkin"`, Allowed: `checkin`, `checkout`]) — No description
- **Request Body**: None
- **Expected HTTP Status Codes**:
  - **`200`**: QR token generated successfully (TTL 30s, refresh every 25s)
  - **`400`**: Invalid time window or status
  - **`401`**: Unauthorized
  - **`403`**: Forbidden (Admin role required)
  - **`404`**: Event not found
  - **`500`**: Server error

---

### `POST /api/admin/volunteers/{id}/reactivate`

**Summary**: Restore a deactivated volunteer account

**Description**: Requires a full admin.

- **Authentication**: Bearer token or `sevalog_session` cookie (Full Admin required)
- **URL / Query Parameters**:
  - `id` (In: `path`, Type: `string` *(Required)* [format: `uuid`]) — No description
- **Request Body**: None
- **Expected HTTP Status Codes**:
  - **`200`**: Account restored
  - **`400`**: Invalid volunteer ID format
  - **`401`**: Not logged in, or session expired
  - **`403`**: Forbidden (FULL_ADMIN_REQUIRED)
  - **`404`**: Not found

---

### `GET /api/admin/admins`

**Summary**: List active admins a task can be assigned to

- **Authentication**: Bearer token or `sevalog_session` cookie (Admin)
- **URL / Query Parameters**: None
- **Request Body**: None
- **Expected HTTP Status Codes**:
  - **`200`**: Admins
  - **`401`**: Not logged in, or session expired
  - **`403`**: Not allowed for this role

---

### `POST /api/admin/gallery`

**Summary**: Publish a gallery post

- **Authentication**: Bearer token or `sevalog_session` cookie (Admin)
- **Content-Type**: `application/json`
- **URL / Query Parameters**: None
- **JSON Request Body Parameters**:
  - `title` (`string` *(Required)* [minLength: `1`, maxLength: `150`])
  - `category` (`string` *(Required)* [minLength: `1`, maxLength: `60`])
  - `description` (`string` *(Optional)* [nullable, maxLength: `1000`])
  - `people_reached` (`integer` *(Optional)* [nullable, default: `0`, min: `0`, max: `10000000`])
  - `image` (`string` *(Required)*) — Data URL of a JPEG, PNG or WebP image up to 2 MB
- **Expected HTTP Status Codes**:
  - **`201`**: Published
  - **`400`**: Validation error
  - **`401`**: Not logged in, or session expired
  - **`403`**: Not allowed for this role
  - **`413`**: Request exceeds 3 MB limit (PAYLOAD_TOO_LARGE)

---

### `DELETE /api/admin/gallery/{id}`

**Summary**: Delete a gallery post

- **Authentication**: Bearer token or `sevalog_session` cookie (Admin)
- **URL / Query Parameters**:
  - `id` (In: `path`, Type: `string` *(Required)* [format: `uuid`]) — No description
- **Request Body**: None
- **Expected HTTP Status Codes**:
  - **`200`**: Deleted
  - **`400`**: Invalid gallery post ID format
  - **`401`**: Not logged in, or session expired
  - **`403`**: Not allowed for this role
  - **`404`**: Not found

---

## 6. Response Codes & Standard Error Matrix

| HTTP Status Code | Meaning | Typical Trigger | Recommended Frontend Behavior |
| :--- | :--- | :--- | :--- |
| **`200 OK`** | Success | Request succeeded and returned requested data (including event registration/waitlisting). | Render components or update state with `data`. |
| **`201 Created`** | Created | New account, event, task, or gallery post created. | Save returned record/session and navigate to the target screen. |
| **`400 Bad Request`** | Validation / Rule Failure | Missing/invalid fields, invalid UUID, deadline passed, invalid status transition, bad/expired QR code. | Display validation message from `response.data.message` (and `errors` if present). |
| **`401 Unauthorized`** | Authentication Error | Missing/invalid/expired/revoked session token or invalid login credentials. | Sign out (clear cookie via `POST /api/auth/logout` and drop any Bearer token) and redirect to `/login`. |
| **`403 Forbidden`** | Authorization / CSRF Error | Role mismatch, `FULL_ADMIN_REQUIRED`, `EMAIL_NOT_VERIFIED`, `ORIGIN_REJECTED`, or managing a task created by another active admin. | Show access denied / verification / origin error notice. |
| **`404 Not Found`** | Resource Missing | Event, volunteer, task, certificate, or private task unavailable. | Render 404 empty state. |
| **`409 Conflict`** | Conflict / Duplicate | Email address or phone number is already registered (active or deactivated). | Prompt user to log in, restore account, or use another contact value. |
| **`410 Gone`** | Revoked | Certificate existed previously but has been revoked (`CERTIFICATE_REVOKED`). | Show revoked certificate warning. |
| **`413 Payload Too Large`** | Body Too Large | Request body exceeds `100kb` (or `3mb` for gallery upload). | Ask user to send a smaller payload/image. |
| **`415 Unsupported Media Type`** | Unsupported Encoding | Request Content-Encoding is unsupported. | Send standard uncompressed or supported encoding. |
| **`429 Too Many Requests`** | Rate Limited | Too many login, signup, reset, verification, or public requests (`RATE_LIMITED`). | Ask user to wait before retrying. |
| **`500 Internal Error`** | Server Exception | Uncaught server or database error. | Show generic retry error message. |
| **`503 Unavailable`** | Maintenance / Timeout | Database unavailable, overloaded, timed out, or transaction conflict. | Prompt user to retry shortly. |
