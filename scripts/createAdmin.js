#!/usr/bin/env node
/**
 * Create an admin, or reset the password of an existing one.
 *   ADMIN_EMAIL=... ADMIN_PASSWORD=... [ADMIN_FIRST_NAME=...] [ADMIN_LAST_NAME=...] [ADMIN_LEVEL=full|coordinator] npm run admin:create
 * Coordinators run events, tasks and the gallery, but see no health or personal details
 * and cannot change accounts. New admins are full admins unless ADMIN_LEVEL says otherwise.
 */
const { Client } = require('pg');
const { z } = require('zod');
const { loadDatabaseConfig, optional } = require('../src/config/databaseConfig');
const s = require('../src/common/schemas');
const { hashPassword } = require('../src/modules/auth/passwords');

const input = z.object({
    ADMIN_EMAIL: s.email,
    ADMIN_PASSWORD: s.newPassword,
    ADMIN_FIRST_NAME: optional(z.string().trim().min(1).max(50).optional()),
    ADMIN_LAST_NAME: optional(z.string().trim().min(1).max(50).optional()),
    ADMIN_LEVEL: optional(z.enum(['full', 'coordinator']).optional()),
});

async function main() {
    const parsed = input.safeParse(process.env);
    if (!parsed.success) throw new Error(parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('\n'));
    const v = parsed.data;
    const hash = await hashPassword(v.ADMIN_PASSWORD);

    const client = new Client(loadDatabaseConfig());
    client.on('error', (err) => console.error('[database] client error:', err.message));
    await client.connect();
    try {
        await client.query('BEGIN');
        await client.query(`SELECT pg_advisory_xact_lock(hashtextextended('create_admin:' || $1, 0))`, [v.ADMIN_EMAIL]);
        const { rows } = await client.query('SELECT user_id, role FROM users WHERE LOWER(email) = LOWER($1)', [v.ADMIN_EMAIL]);
        if (rows[0]?.role === 'volunteer') throw new Error('This email belongs to a volunteer account. Use a different email for the admin.');
        if (rows[0]) {
            await client.query(
                `UPDATE users
                 SET password_hash = $1,
                     is_active = TRUE,
                     token_version = token_version + 1,
                     first_name = COALESCE($3, first_name),
                     last_name = COALESCE($4, last_name),
                     admin_level = COALESCE($5, admin_level),
                     email_verified_at = COALESCE(email_verified_at, CURRENT_TIMESTAMP)
                 WHERE user_id = $2`,
                [hash, rows[0].user_id, v.ADMIN_FIRST_NAME || null, v.ADMIN_LAST_NAME || null, v.ADMIN_LEVEL || null]
            );
            await client.query('COMMIT');
            console.log('Admin password updated. Existing sessions were signed out.');
            return;
        }
        await client.query(
            `INSERT INTO users (role, first_name, last_name, email, password_hash, profession, admin_level, email_verified_at)
             VALUES ('admin', $1, $2, $3, $4, 'System Administrator', $5, CURRENT_TIMESTAMP)`,
            [v.ADMIN_FIRST_NAME || 'System', v.ADMIN_LAST_NAME || 'Admin', v.ADMIN_EMAIL, hash, v.ADMIN_LEVEL || 'full']
        );
        await client.query('COMMIT');
        console.log('Admin account created.');
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
    } finally {
        await client.end().catch(() => {});
    }
}

main().catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
});
