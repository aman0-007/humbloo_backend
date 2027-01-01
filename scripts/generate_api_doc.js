#!/usr/bin/env node
/** Writes API_DOCUMENTATION.md from docs/openapi/*.yaml. */
const fs = require('fs');
const path = require('path');
const { loadOpenApi } = require('../src/config/openapi');

const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'head', 'options']);
const AUTH_REQUIRED_AUTH_ROUTES = new Set(['/api/auth/me', '/api/auth/change-password', '/api/auth/resend-verification']);
const FULL_ADMIN_ROUTES = new Set([
    'PATCH /api/admin/volunteers/{id}',
    'DELETE /api/admin/volunteers/{id}',
    'POST /api/admin/volunteers/{id}/reactivate',
]);
const VERIFIED_EMAIL_ROUTES = new Set(['POST /api/volunteer/events/{id}/register']);

const swaggerSpec = loadOpenApi();
const endpoints = [];

for (const [routePath, methods] of Object.entries(swaggerSpec.paths || {})) {
    for (const [method, def] of Object.entries(methods || {})) {
        if (!HTTP_METHODS.has(method.toLowerCase()) || !def || typeof def !== 'object') continue;
        const responses = [];
        if (def.responses) {
            for (const [code, r] of Object.entries(def.responses)) {
                responses.push({ code, desc: r.description || '', schema: r.content?.['application/json']?.schema });
            }
        }
        endpoints.push({
            method: method.toUpperCase(),
            path: routePath,
            summary: def.summary || '',
            description: def.description || '',
            parameters: def.parameters || [],
            requestBody: def.requestBody || null,
            security: def.security,
            responses,
        });
    }
}

function formatMeta(schema) {
    const bits = [];
    if (schema.nullable) bits.push('nullable');
    if (schema.format) bits.push(`format: \`${schema.format}\``);
    if (schema.default !== undefined) bits.push(`default: \`${JSON.stringify(schema.default)}\``);
    if (schema.minimum !== undefined) bits.push(`min: \`${schema.minimum}\``);
    if (schema.maximum !== undefined) bits.push(`max: \`${schema.maximum}\``);
    if (schema.minLength !== undefined) bits.push(`minLength: \`${schema.minLength}\``);
    if (schema.maxLength !== undefined) bits.push(`maxLength: \`${schema.maxLength}\``);
    if (schema.minItems !== undefined) bits.push(`minItems: \`${schema.minItems}\``);
    if (schema.maxItems !== undefined) bits.push(`maxItems: \`${schema.maxItems}\``);
    if (schema.enum) bits.push(`Allowed: \`${schema.enum.join('`, `')}\``);
    return bits.length ? ` [${bits.join(', ')}]` : '';
}

/** "one Event" or "list of Event", linked to section 7. */
function returnedData(schema) {
    const data = schema?.properties?.data;
    if (!data) return '';
    const name = formatType(data.items || data.allOf?.[0] || data);
    return `${data.type === 'array' ? 'list of ' : ''}[${name}](#${name.toLowerCase()})${data.nullable ? ' or `null`' : ''}`;
}

function formatType(schema) {
    if (!schema) return 'any';
    if (schema.type === 'array') return `array<${formatType(schema.items)}>`;
    if (schema.type) return schema.type;
    if (schema.$ref) return schema.$ref.split('/').pop();
    return 'any';
}

function formatSchema(schema, indent = '  ') {
    if (!schema) return 'None';
    if (schema.type === 'object') {
        const props = schema.properties || {};
        const req = schema.required || [];
        const lines = Object.entries(props).flatMap(([k, v]) => {
            const isReq = req.includes(k) ? ' *(Required)*' : ' *(Optional)*';
            const descStr = v.description ? ` — ${v.description}` : '';
            const line = `${indent}- \`${k}\` (\`${formatType(v)}\`${isReq}${formatMeta(v)})${descStr}`;
            if (v.type === 'object' && v.properties) return [line, formatSchema(v, `${indent}  `)];
            if (v.type === 'array' && v.items?.type === 'object' && v.items.properties) {
                return [line, formatSchema(v.items, `${indent}  `)];
            }
            return [line];
        });
        return lines.length > 0 ? lines.join('\n') : `${indent}Empty object \`{}\``;
    }
    return `${indent}\`${JSON.stringify(schema)}\``;
}

const publicCount = endpoints.filter((e) => e.path.startsWith('/api/public')).length;
const authCount = endpoints.filter((e) => e.path.startsWith('/api/auth')).length;
const volunteerCount = endpoints.filter((e) => e.path.startsWith('/api/volunteer')).length;
const adminCount = endpoints.filter((e) => e.path.startsWith('/api/admin')).length;

let md = `# Chembur Samithi Seva – Complete Backend API Reference

> Reference manual covering all **${endpoints.length} router API endpoints** grouped by audience (**Public**, **Auth**, **Volunteer**, and **Admin**).
> Generated automatically from \`docs/openapi/*.yaml\`.

---

## Table of Contents
1. [Global Architectural Conventions](#1-global-architectural-conventions)
2. [Public Endpoints (Guest / Unauthenticated)](#2-public-endpoints-guest--unauthenticated) (${publicCount} endpoints)
3. [Authentication & Session Endpoints](#3-authentication--session-endpoints) (${authCount} endpoints)
4. [Volunteer Portal Endpoints (Role: volunteer)](#4-volunteer-portal-endpoints-role-volunteer) (${volunteerCount} endpoints)
5. [Admin Management Endpoints (Role: admin)](#5-admin-management-endpoints-role-admin) (${adminCount} endpoints)
6. [Response Codes & Standard Error Matrix](#6-response-codes--standard-error-matrix)
7. [Returned Objects](#7-returned-objects)

---

## 1. Global Architectural Conventions

### 1.1 Base URLs & Operational Endpoints
- **API Base Path**: \`/api\`
- **Interactive Swagger UI**: \`/api/api-docs\` (also mounted at \`/api-docs\`; \`/\` and \`/api\` redirect to \`/api/api-docs\`)
- **OpenAPI Specification**: \`/api/openapi.json\`
- **Health / Readiness**: \`GET /api/health\` (\`/health\`), \`GET /api/ready\` (\`/ready\`)
- **Default JSON body limit**: \`100kb\`

### 1.2 Authentication (Bearer Token or Session Cookie)
Protected endpoints accept either:
- **Bearer token**: \`Authorization: Bearer <JWT_TOKEN>\`
- **HttpOnly session cookie**: \`sevalog_session\` (set by \`register\`, \`login\`, and \`change-password\`). For cookie-authenticated non-GET/HEAD requests, the \`Origin\` header must match the configured frontend/host.

### 1.3 Uniform Envelope Schema

#### Standard Success Response (\`200 OK\`, \`201 Created\`)
\`\`\`json
{
  "success": true,
  "message": "Action completed successfully.",
  "data": { ... }
}
\`\`\`
Exceptions: \`GET /api/volunteer/events\` adds top-level \`count\`; certificate verification/download add top-level \`status: "Valid"\`.

#### Standard Error Response (\`400\`, \`401\`, \`403\`, \`404\`, \`409\`, \`410\`, \`413\`, \`415\`, \`429\`, \`500\`, \`503\`)
\`\`\`json
{
  "success": false,
  "code": "MACHINE_READABLE_CODE",
  "message": "Specific error explanation."
}
\`\`\`
Validation errors also include an \`errors\` array describing each invalid field.

---

`;

const sections = [
    {
        title: '2. Public Endpoints (Guest / Unauthenticated)',
        filter: (e) => e.path.startsWith('/api/public'),
        accessNote: 'Open to unauthenticated clients. Rate limited per IP.',
    },
    {
        title: '3. Authentication & Session Endpoints',
        filter: (e) => e.path.startsWith('/api/auth'),
        accessNote: 'Onboarding, session management, email verification, and password recovery.',
    },
    {
        title: '4. Volunteer Portal Endpoints (Role: volunteer)',
        filter: (e) => e.path.startsWith('/api/volunteer'),
        accessNote: 'Requires a valid Bearer token or session cookie with role "volunteer".',
    },
    {
        title: '5. Admin Management Endpoints (Role: admin)',
        filter: (e) => e.path.startsWith('/api/admin'),
        accessNote: 'Requires a valid Bearer token or session cookie with role "admin" (some account routes require full admin).',
    },
];

sections.forEach((sec) => {
    md += `## ${sec.title}\n\n`;
    md += `*Access Requirement: ${sec.accessNote}*\n\n`;

    for (const e of endpoints.filter(sec.filter)) {
        const key = `${e.method} ${e.path}`;
        md += `### \`${key}\`\n\n`;
        md += `**Summary**: ${e.summary}\n\n`;
        if (e.description) md += `**Description**: ${e.description}\n\n`;

        let authText = 'None (Public)';
        if (e.path.startsWith('/api/volunteer')) {
            authText = VERIFIED_EMAIL_ROUTES.has(key)
                ? 'Bearer token or `sevalog_session` cookie (Volunteer, verified email required)'
                : 'Bearer token or `sevalog_session` cookie (Volunteer)';
        } else if (e.path.startsWith('/api/admin')) {
            authText = FULL_ADMIN_ROUTES.has(key)
                ? 'Bearer token or `sevalog_session` cookie (Full Admin required)'
                : 'Bearer token or `sevalog_session` cookie (Admin)';
        } else if (AUTH_REQUIRED_AUTH_ROUTES.has(e.path)) {
            authText = 'Bearer token or `sevalog_session` cookie (Authenticated User)';
        }

        const hasJsonBody = Boolean(e.requestBody?.content?.['application/json']);
        md += `- **Authentication**: ${authText}\n`;
        if (hasJsonBody) md += `- **Content-Type**: \`application/json\`\n`;

        if (e.parameters.length > 0) {
            md += `- **URL / Query Parameters**:\n`;
            for (const p of e.parameters) {
                const req = p.required ? ' *(Required)*' : ' *(Optional)*';
                const schema = p.schema || {};
                md += `  - \`${p.name}\` (In: \`${p.in}\`, Type: \`${formatType(schema)}\`${req}${formatMeta(schema)}) — ${p.description || 'No description'}\n`;
            }
        } else {
            md += `- **URL / Query Parameters**: None\n`;
        }

        if (hasJsonBody) {
            md += `- **JSON Request Body Parameters**:\n${formatSchema(e.requestBody.content['application/json'].schema)}\n`;
        } else {
            md += `- **Request Body**: None\n`;
        }

        md += `- **Expected HTTP Status Codes**:\n`;
        for (const r of e.responses) {
            const data = Number(r.code) < 300 ? returnedData(r.schema) : '';
            md += `  - **\`${r.code}\`**: ${r.desc}${data && ` — \`data\`: ${data}`}\n`;
        }
        md += `\n---\n\n`;
    }
});

md += `## 6. Response Codes & Standard Error Matrix

| HTTP Status Code | Meaning | Typical Trigger | Recommended Frontend Behavior |
| :--- | :--- | :--- | :--- |
| **\`200 OK\`** | Success | Request succeeded and returned requested data (including event registration/waitlisting). | Render components or update state with \`data\`. |
| **\`201 Created\`** | Created | New account, event or task created. | Save returned record/session and navigate to the target screen. |
| **\`400 Bad Request\`** | Validation / Rule Failure | Missing/invalid fields, invalid UUID, deadline passed, invalid status transition, bad/expired QR code. | Display validation message from \`response.data.message\` (and \`errors\` if present). |
| **\`401 Unauthorized\`** | Authentication Error | Missing/invalid/expired/revoked session token or invalid login credentials. | Sign out (clear cookie via \`POST /api/auth/logout\` and drop any Bearer token) and redirect to \`/login\`. |
| **\`403 Forbidden\`** | Authorization / CSRF Error | Role mismatch, \`FULL_ADMIN_REQUIRED\`, \`EMAIL_NOT_VERIFIED\`, \`ORIGIN_REJECTED\`, or managing a task created by another active admin. | Show access denied / verification / origin error notice. |
| **\`404 Not Found\`** | Resource Missing | Event, volunteer, task, certificate, or private task unavailable. | Render 404 empty state. |
| **\`409 Conflict\`** | Conflict / Duplicate | Email address or phone number is already registered (active or deactivated). | Prompt user to log in, restore account, or use another contact value. |
| **\`410 Gone\`** | Revoked | Certificate existed previously but has been revoked (\`CERTIFICATE_REVOKED\`). | Show revoked certificate warning. |
| **\`413 Payload Too Large\`** | Body Too Large | Request body exceeds \`100kb\`. | Ask user to send a smaller payload. |
| **\`415 Unsupported Media Type\`** | Unsupported Encoding | Request Content-Encoding is unsupported. | Send standard uncompressed or supported encoding. |
| **\`429 Too Many Requests\`** | Rate Limited | Too many login, signup, reset, verification, or public requests (\`RATE_LIMITED\`). | Ask user to wait before retrying. |
| **\`500 Internal Error\`** | Server Exception | Uncaught server or database error. | Show generic retry error message. |
| **\`503 Unavailable\`** | Maintenance / Timeout | Database unavailable, overloaded, timed out, or transaction conflict. | Prompt user to retry shortly. |
`;

md += `
---

## 7. Returned Objects

Fields of the objects in \`data\`. "Nullable" fields are always present but can be \`null\`.

`;
for (const [name, schema] of Object.entries(swaggerSpec.components.schemas)) {
    md += `### ${name}\n\n${formatSchema(schema, '')}\n\n`;
}

fs.writeFileSync(path.join(__dirname, '../API_DOCUMENTATION.md'), md, 'utf8');
console.log('API_DOCUMENTATION.md created successfully. Total characters:', md.length);
