/**
 * Together with databaseConfig.js the only place that reads process.env. Values are validated once at startup,
 * so a misconfigured deployment stops immediately with a readable message.
 */
const jwt = require('jsonwebtoken');
const { z } = require('zod');
const { loadDatabaseConfig, optional, parseEnv } = require('./databaseConfig');

const LEAKED_SECRETS = new Set(['sevalog_jwt_secret_dev_key_2026', 'your_jwt_secret']);
const MAX_RATE_LIMIT_WINDOW_MINUTES = 7 * 24 * 60; // keep setTimeout windowMs well below 32-bit int max

function parseTrustProxy(value) {
    if (value === 'true') return true;
    if (value === 'false') return false;
    if (/^\d+$/.test(value)) return Number(value);
    return value;
}

function deepFreeze(obj) {
    if (obj && typeof obj === 'object') {
        Object.freeze(obj);
        for (const value of Object.values(obj)) deepFreeze(value);
    }
    return obj;
}

const schema = z
    .object({
        NODE_ENV: optional(z.enum(['development', 'test', 'production']).default('development')),
        PORT: optional(z.coerce.number().int().min(0).max(65535).default(5000)),
        TRUST_PROXY: optional(z.string().default('loopback, linklocal, uniquelocal')),

        JWT_SECRET: optional(
            z
                .string({ error: 'is required' })
                .min(32, 'must be at least 32 characters (generate one with: openssl rand -hex 32)')
                .refine((v) => !LEAKED_SECRETS.has(v), 'is a publicly known value, generate a new one')
        ),
        JWT_EXPIRES_IN: optional(
            z
                .string()
                .default('1d')
                .refine((v) => {
                    try {
                        jwt.sign({}, 'x'.repeat(32), { expiresIn: v });
                        return true;
                    } catch {
                        return false;
                    }
                }, 'must be a valid duration such as "1d" or "12h"')
        ),

        // 'none' only when the website runs on a completely different domain than the API
        COOKIE_SAME_SITE: optional(z.enum(['lax', 'none']).default('lax')),

        FRONTEND_URL: optional(z.url().optional()),
        CORS_ORIGINS: optional(z.string().default('')),

        EMAIL_USER: optional(z.string().optional()),
        EMAIL_PASSWORD: optional(z.string().optional()),
        EMAIL_HOST: optional(z.string().default('smtp.gmail.com')),
        EMAIL_PORT: optional(z.coerce.number().int().min(1).max(65535).default(465)),
        EMAIL_FROM: optional(z.string().optional()),

        LOGIN_MAX_FAILURES: optional(z.coerce.number().int().positive().default(10)),
        RATE_LIMIT_WINDOW_MINUTES: optional(z.coerce.number().positive().max(MAX_RATE_LIMIT_WINDOW_MINUTES).default(15)),
    })
    .superRefine((v, ctx) => {
        if (v.NODE_ENV === 'production' && !v.FRONTEND_URL) {
            ctx.addIssue({ code: 'custom', path: ['FRONTEND_URL'], message: 'is required in production (used in links in emails)' });
        }
        const frontendProtocol = v.FRONTEND_URL ? new URL(v.FRONTEND_URL).protocol : null;
        if (v.NODE_ENV === 'production' && v.FRONTEND_URL && frontendProtocol !== 'https:') {
            ctx.addIssue({ code: 'custom', path: ['FRONTEND_URL'], message: 'must use https in production' });
        }
        if (v.COOKIE_SAME_SITE === 'none' && frontendProtocol !== 'https:') {
            ctx.addIssue({ code: 'custom', path: ['COOKIE_SAME_SITE'], message: 'can only be "none" when FRONTEND_URL uses https' });
        }
        for (const raw of v.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean)) {
            if (raw === '*' || !URL.canParse(raw) || !/^https?:$/.test(new URL(raw).protocol)) {
                ctx.addIssue({ code: 'custom', path: ['CORS_ORIGINS'], message: `contains invalid origin "${raw}"` });
            }
        }
    });

function loadEnv(source = process.env) {
    const e = parseEnv(schema, source);
    const frontendUrl = (e.FRONTEND_URL || 'http://localhost:3000').replace(/\/+$/, '');
    const extraOrigins = e.CORS_ORIGINS.split(',')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((s) => new URL(s).origin);

    if (e.NODE_ENV === 'production' && (!e.EMAIL_USER || !e.EMAIL_PASSWORD)) {
        console.warn('[env] EMAIL_USER/EMAIL_PASSWORD are not set in production; outgoing emails will fail.');
    }

    return deepFreeze({
        nodeEnv: e.NODE_ENV,
        isProduction: e.NODE_ENV === 'production',
        port: e.PORT,
        trustProxy: parseTrustProxy(e.TRUST_PROXY.trim()),
        db: loadDatabaseConfig(source),
        jwt: { secret: e.JWT_SECRET, expiresIn: e.JWT_EXPIRES_IN },
        frontendUrl,
        cookie: { secure: frontendUrl.startsWith('https://'), sameSite: e.COOKIE_SAME_SITE },
        corsOrigins: [...new Set([new URL(frontendUrl).origin, ...extraOrigins])],
        email: { user: e.EMAIL_USER, password: e.EMAIL_PASSWORD, host: e.EMAIL_HOST, port: e.EMAIL_PORT, from: e.EMAIL_FROM },
        rateLimit: { loginMaxFailures: e.LOGIN_MAX_FAILURES, windowMs: e.RATE_LIMIT_WINDOW_MINUTES * 60_000 },
    });
}

module.exports = { loadEnv, env: loadEnv() };
